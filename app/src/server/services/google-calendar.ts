// Google Calendar for a room's owner (spec 077 AC-005, AC-006), off unless the server is configured for it.
//
// Connecting is Google's OAuth 2.0 web-server flow with the narrowest scope that can write events (calendar.events) and offline
// access, so the server can keep the owner's events in step later. The `state` names the user, expires in 10 minutes and is
// signed (HMAC-SHA256 under a key derived from GOOGLE_CALENDAR_TOKEN_KEY). The refresh token is sealed with AES-256-GCM under
// the same configured key before it is stored; it is never logged or answered. Access tokens are fetched per sync and kept
// nowhere.
//
// Syncing runs after the schedule change has been answered: nothing here can delay or fail the owner's change. Each event gets
// an id derived from the room, so a retried insert finds the event it made before instead of making a second one.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Identity } from "../auth/identity";
import { getConfig } from "../config";
import { getDb, type Db } from "../db/client";
import { googleCalendarEvents, googleCalendarLinks, rooms } from "../db/schema";
import { ApiError } from "../http/errors";
import { log } from "../log/logger";

export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const STATE_TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;

type Google = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  key: Buffer;
  authUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  apiUrl: string;
};

/** The configuration, or null when any of the four settings is missing (the default: off). */
export function googleConfig(): Google | null {
  const c = getConfig();
  if (
    !c.GOOGLE_CALENDAR_CLIENT_ID ||
    !c.GOOGLE_CALENDAR_CLIENT_SECRET ||
    !c.GOOGLE_CALENDAR_REDIRECT_URI ||
    !c.GOOGLE_CALENDAR_TOKEN_KEY
  )
    return null;
  return {
    clientId: c.GOOGLE_CALENDAR_CLIENT_ID,
    clientSecret: c.GOOGLE_CALENDAR_CLIENT_SECRET,
    redirectUri: c.GOOGLE_CALENDAR_REDIRECT_URI,
    key: Buffer.from(c.GOOGLE_CALENDAR_TOKEN_KEY, "base64"),
    authUrl: c.GOOGLE_OAUTH_AUTH_URL,
    tokenUrl: c.GOOGLE_OAUTH_TOKEN_URL,
    revokeUrl: c.GOOGLE_OAUTH_REVOKE_URL,
    apiUrl: c.GOOGLE_CALENDAR_API_URL.replace(/\/$/, ""),
  };
}

function required(): Google {
  const g = googleConfig();
  if (!g) throw new ApiError(503, "calendar.unavailable");
  return g;
}

/** Separate keys for sealing and for signing, both derived from the one configured secret. */
const subkey = (g: Google, label: string) => Buffer.from(hkdfSync("sha256", g.key, Buffer.alloc(0), label, 32));

// ── Sealing (AES-256-GCM: a fresh 96-bit nonce per seal, the tag checked on open) ──────────────────────────────────────────
export function seal(g: Google, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", subkey(g, "social/google-calendar/seal"), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")}`;
}

export function unseal(g: Google, sealed: string): string {
  const raw = Buffer.from(sealed.replace(/^v1\./, ""), "base64url");
  const decipher = createDecipheriv("aes-256-gcm", subkey(g, "social/google-calendar/seal"), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString("utf8");
}

// ── State (who asked, until when; signed) ──────────────────────────────────────────────────────────────────────────────────
const StatePayload = z.object({ u: z.int(), e: z.int(), n: z.string() });

function sign(g: Google, payload: string): string {
  return createHmac("sha256", subkey(g, "social/google-calendar/state")).update(payload).digest("base64url");
}

function makeState(g: Google, userId: number): string {
  const payload = Buffer.from(
    JSON.stringify({ u: userId, e: Date.now() + STATE_TTL_MS, n: randomBytes(9).toString("base64url") }),
  ).toString("base64url");
  return `${payload}.${sign(g, payload)}`;
}

/** The user a state was made for, or null when it is forged, altered or expired. */
export function readState(g: Google, state: string): number | null {
  const [payload, mac] = state.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(g, payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  let parsed: z.infer<typeof StatePayload>;
  try {
    parsed = StatePayload.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  } catch {
    return null;
  }
  return parsed.e > Date.now() ? parsed.u : null;
}

// ── Calls to Google (each with a 10-second limit) ──────────────────────────────────────────────────────────────────────────
class GoogleFailure extends Error {
  constructor(
    readonly kind: string,
    readonly status = 0,
  ) {
    super(kind);
  }
}

async function call(kind: string, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new GoogleFailure(e instanceof Error && e.name === "TimeoutError" ? `${kind}_timeout` : `${kind}_network`);
  }
}

const TokenAnswer = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});

async function tokenRequest(g: Google, form: Record<string, string>): Promise<z.infer<typeof TokenAnswer>> {
  const res = await call("token", g.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: g.clientId, client_secret: g.clientSecret, ...form }),
  });
  if (!res.ok) throw new GoogleFailure("token_refused", res.status);
  const parsed = TokenAnswer.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new GoogleFailure("token_malformed");
  return parsed.data;
}

// ── The person's connection ───────────────────────────────────────────────────────────────────────────────────────────────
export async function googleStatus(
  identity: Identity,
  db: Db = getDb(),
): Promise<{ connected: boolean; connectedAt: string | null }> {
  required();
  const [row] = await db
    .select({ createdAt: googleCalendarLinks.createdAt })
    .from(googleCalendarLinks)
    .where(eq(googleCalendarLinks.userId, identity.userId));
  return { connected: !!row, connectedAt: row ? row.createdAt.toISOString() : null };
}

/** Google's consent address for this person: calendar.events only, offline, consent shown so a refresh token comes back. */
export function connectUrl(identity: Identity): { url: string } {
  const g = required();
  const url = new URL(g.authUrl);
  url.search = new URLSearchParams({
    client_id: g.clientId,
    redirect_uri: g.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state: makeState(g, identity.userId),
  }).toString();
  return { url: url.toString() };
}

export type CallbackOutcome = "connected" | "declined" | "failed";

/** Google's redirect back: check the state, trade the code for a refresh token, seal and keep it. */
export async function completeConnection(
  query: { state?: string; code?: string; error?: string },
  db: Db = getDb(),
): Promise<CallbackOutcome> {
  const g = required();
  const userId = query.state ? readState(g, query.state) : null;
  if (userId === null) throw new ApiError(400, "request.invalid");
  if (query.error || !query.code) return "declined";
  try {
    const answer = await tokenRequest(g, {
      code: query.code,
      redirect_uri: g.redirectUri,
      grant_type: "authorization_code",
    });
    if (!answer.refresh_token) throw new GoogleFailure("token_no_refresh");
    if (!(answer.scope ?? "").split(" ").includes(GOOGLE_SCOPE)) throw new GoogleFailure("token_scope_missing");
    const sealed = seal(g, answer.refresh_token);
    await db
      .insert(googleCalendarLinks)
      .values({ userId, refreshTokenSealed: sealed })
      .onConflictDoUpdate({ target: googleCalendarLinks.userId, set: { refreshTokenSealed: sealed, createdAt: new Date() } });
    return "connected";
  } catch (e) {
    log.warn("calendar.google_connect_failed", { kind: e instanceof GoogleFailure ? e.kind : "internal" });
    return "failed";
  }
}

/** Disconnect: revoke the token at Google (best effort), then forget it and the events it made. */
export async function disconnect(identity: Identity, db: Db = getDb()): Promise<void> {
  const g = required();
  const [row] = await db.select().from(googleCalendarLinks).where(eq(googleCalendarLinks.userId, identity.userId));
  if (!row) return;
  try {
    const res = await call("revoke", g.revokeUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: unseal(g, row.refreshTokenSealed) }),
    });
    if (!res.ok) throw new GoogleFailure("revoke_refused", res.status);
  } catch (e) {
    log.warn("calendar.google_revoke_failed", { kind: e instanceof GoogleFailure ? e.kind : "internal" });
  }
  await db.transaction(async (tx) => {
    await tx.delete(googleCalendarEvents).where(eq(googleCalendarEvents.userId, identity.userId));
    await tx.delete(googleCalendarLinks).where(eq(googleCalendarLinks.userId, identity.userId));
  });
}

// ── Keeping the owner's event in step ────────────────────────────────────────────────────────────────────────────────────
/** Google event ids are base32hex (a–v, 0–9); a room's UUID in hex fits, so each room has one stable event id. */
export const eventIdFor = (roomId: string) => `sefaria${roomId.replace(/-/g, "").toLowerCase()}`;

/**
 * Bring the owner's Google event for a room in line with the room's time. Never throws: a failure is logged by kind only and
 * the next change tries again. Call it without awaiting, after the change has been answered.
 */
export async function syncRoomEvent(roomId: string, ownerUserId: number, link: string, db: Db = getDb()): Promise<void> {
  const g = googleConfig();
  if (!g) return;
  try {
    const [owned] = await db.select().from(googleCalendarLinks).where(eq(googleCalendarLinks.userId, ownerUserId));
    if (!owned) return;
    const [room] = await db.select().from(rooms).where(eq(rooms.id, roomId));
    if (!room?.startsAt || !room.durationMinutes) return;
    const [existing] = await db.select().from(googleCalendarEvents).where(eq(googleCalendarEvents.roomId, roomId));
    const { access_token } = await tokenRequest(g, {
      refresh_token: unseal(g, owned.refreshTokenSealed),
      grant_type: "refresh_token",
    });
    const auth = { authorization: `Bearer ${access_token}`, "content-type": "application/json" };
    const events = `${g.apiUrl}/calendars/primary/events`;

    if (room.scheduleCancelledAt) {
      if (!existing) return;
      const res = await call("delete", `${events}/${encodeURIComponent(existing.eventId)}`, { method: "DELETE", headers: auth });
      if (!res.ok && res.status !== 404 && res.status !== 410) throw new GoogleFailure("delete_refused", res.status);
      await db.delete(googleCalendarEvents).where(eq(googleCalendarEvents.roomId, roomId));
      return;
    }

    const body = {
      summary: room.title,
      description: `Join: ${link}`,
      location: link,
      start: { dateTime: room.startsAt.toISOString() },
      end: { dateTime: new Date(room.startsAt.getTime() + room.durationMinutes * 60_000).toISOString() },
      source: { title: "Sefaria", url: link },
      status: "confirmed",
    };
    const id = existing?.eventId ?? eventIdFor(roomId);
    const patch = () =>
      call("patch", `${events}/${encodeURIComponent(id)}`, { method: "PATCH", headers: auth, body: JSON.stringify(body) });
    let res: Response;
    if (existing) {
      res = await patch();
      if (res.status === 404 || res.status === 410)
        res = await call("insert", events, { method: "POST", headers: auth, body: JSON.stringify({ ...body, id }) });
    } else {
      res = await call("insert", events, { method: "POST", headers: auth, body: JSON.stringify({ ...body, id }) });
      // the event exists already (an earlier insert whose answer was lost, or a cancelled one): bring it back in line
      if (res.status === 409) res = await patch();
    }
    if (!res.ok) throw new GoogleFailure(existing ? "patch_refused" : "insert_refused", res.status);
    await db
      .insert(googleCalendarEvents)
      .values({ roomId, userId: ownerUserId, eventId: id })
      .onConflictDoUpdate({ target: googleCalendarEvents.roomId, set: { userId: ownerUserId, eventId: id } });
  } catch (e) {
    log.warn("calendar.google_sync_failed", {
      kind: e instanceof GoogleFailure ? e.kind : "internal",
      status: e instanceof GoogleFailure ? e.status : 0,
    });
  }
}

/** The small page Google's redirect lands on: it sends the person back to Social's settings. Static text, no script. */
export function callbackPage(outcome: CallbackOutcome, settingsUrl: string): Uint8Array {
  const words = {
    connected: ["Google Calendar is connected.", "יומן Google חובר."],
    declined: ["Google Calendar was not connected.", "יומן Google לא חובר."],
    failed: ["Google Calendar could not be connected. Please try again.", "לא הצלחנו לחבר את יומן Google. אפשר לנסות שוב."],
  }[outcome];
  const href = settingsUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="refresh" content="2;url=${href}"><title>Sefaria Social</title></head>
<body><p data-google-calendar="${outcome}">${words[0]}</p><p lang="he" dir="rtl">${words[1]}</p>
<p><a href="${href}">Back to Social settings</a></p></body></html>
`;
  return new TextEncoder().encode(html);
}
