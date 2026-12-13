// Acceptance tests for spec 077 T-002 (Google Calendar, behind configuration), L2: real Postgres through the route tree, and a
// fake Google served over HTTP on a local port (below, in this file, so the tests load on a base without the feature).
// Never the real Google.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getRouter } from "~/router";
import { resetConfig } from "~/server/config";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

// ── The fake Google ────────────────────────────────────────────────────────────────────────────────────────────
// A fake of the parts of Google that spec 077 uses, served over real HTTP on a local port: the OAuth token and revoke endpoints
// and Calendar v3 events (insert, patch, delete) on the primary calendar. It answers as Google does for the cases the server
// handles (409 for an event id that exists, 404 for one that does not, 400 invalid_grant for an unknown refresh token), so a
// change in what the server sends fails the tests. Nothing here talks to Google.

const SCOPE = "https://www.googleapis.com/auth/calendar.events";

interface Seen {
  method: string;
  path: string;
  form?: Record<string, string>;
  json?: Record<string, unknown>;
  auth?: string;
}

interface FakeGoogle {
  origin: string;
  seen: Seen[];
  /** Events by id, as Google keeps them (a deleted event stays, cancelled). */
  events: Map<string, Record<string, unknown> & { status: string }>;
  /** Codes the token endpoint accepts, and what each grants. */
  codes: Map<string, { refresh?: string; scope: string }>;
  /** When set, every Calendar call answers this status. */
  failCalendarWith: number | null;
  /** Milliseconds every Calendar call waits before answering. */
  calendarDelayMs: number;
  close(): Promise<void>;
}

async function read(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function startFakeGoogle(): Promise<FakeGoogle> {
  const refreshTokens = new Set<string>();
  const accessTokens = new Set<string>();
  let issued = 0;
  const fake: Omit<FakeGoogle, "origin" | "close"> = {
    seen: [],
    events: new Map(),
    codes: new Map(),
    failCalendarWith: null,
    calendarDelayMs: 0,
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://fake");
      const raw = await read(req);
      const type = req.headers["content-type"] ?? "";
      const form = type.startsWith("application/x-www-form-urlencoded")
        ? Object.fromEntries(new URLSearchParams(raw))
        : undefined;
      const json = type.startsWith("application/json") && raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
      fake.seen.push({ method: req.method ?? "", path: url.pathname, form, json, auth: req.headers.authorization });
      const send = (status: number, body?: unknown) => {
        res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" });
        res.end(body === undefined ? undefined : JSON.stringify(body));
      };

      if (req.method === "POST" && url.pathname === "/token") {
        if (form?.grant_type === "authorization_code") {
          const granted = form.code ? fake.codes.get(form.code) : undefined;
          if (!granted) return send(400, { error: "invalid_grant" });
          fake.codes.delete(form.code!);
          if (granted.refresh) refreshTokens.add(granted.refresh);
          const access = `access-${++issued}`;
          accessTokens.add(access);
          return send(200, { access_token: access, refresh_token: granted.refresh, scope: granted.scope, expires_in: 3599 });
        }
        if (form?.grant_type === "refresh_token" && form.refresh_token && refreshTokens.has(form.refresh_token)) {
          const access = `access-${++issued}`;
          accessTokens.add(access);
          return send(200, { access_token: access, scope: SCOPE, expires_in: 3599 });
        }
        return send(400, { error: "invalid_grant" });
      }
      if (req.method === "POST" && url.pathname === "/revoke") {
        if (form?.token) refreshTokens.delete(form.token);
        return send(200, {});
      }

      const m = /^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/.exec(url.pathname);
      if (m) {
        if (fake.calendarDelayMs) await new Promise((r) => setTimeout(r, fake.calendarDelayMs));
        const bearer = req.headers.authorization?.replace(/^Bearer /, "");
        if (!bearer || !accessTokens.has(bearer)) return send(401, { error: { code: 401 } });
        if (fake.failCalendarWith) return send(fake.failCalendarWith, { error: { code: fake.failCalendarWith } });
        const id = m[1] ? decodeURIComponent(m[1]) : undefined;
        if (req.method === "POST" && !id) {
          const newId = String(json?.id ?? `gen${fake.events.size}`);
          if (fake.events.has(newId))
            return send(409, { error: { code: 409, message: "The requested identifier already exists." } });
          const event = { ...json, id: newId, status: "confirmed" };
          fake.events.set(newId, event);
          return send(200, event);
        }
        const event = id ? fake.events.get(id) : undefined;
        if (!event) return send(404, { error: { code: 404 } });
        if (req.method === "PATCH") {
          Object.assign(event, json);
          return send(200, event);
        }
        if (req.method === "DELETE") {
          if (event.status === "cancelled") return send(410, { error: { code: 410 } });
          event.status = "cancelled";
          return send(204);
        }
      }
      send(404, { error: "not found" });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return Object.assign(fake, {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

// ── The tests ────────────────────────────────────────────────────────────────────────────────────────────
const CALLBACK = "/api/v1/calendar/google/callback";
const CONNECT = "/api/v1/calendar/google/connect";
const KEYS = [
  "GOOGLE_CALENDAR_CLIENT_ID",
  "GOOGLE_CALENDAR_CLIENT_SECRET",
  "GOOGLE_CALENDAR_REDIRECT_URI",
  "GOOGLE_CALENDAR_TOKEN_KEY",
  "GOOGLE_OAUTH_AUTH_URL",
  "GOOGLE_OAUTH_TOKEN_URL",
  "GOOGLE_OAUTH_REVOKE_URL",
  "GOOGLE_CALENDAR_API_URL",
] as const;

function served(method: string, p: string): unknown {
  const [, , route] = getRouter().getMatchedRoutes(p);
  const r = route as { fullPath?: string; options?: { server?: { handlers?: Record<string, unknown> } } } | undefined;
  if (r?.fullPath?.replace(/\/$/, "") !== p) return undefined;
  return r.options?.server?.handlers?.[method];
}

const load = async () => (await import("../../test/integration/harness")).harness(getRouter());
type H = Awaited<ReturnType<typeof load>>;
type ErrorJson = { error: { code: string } };
const code = (r: { status: number; json: unknown }) => `${r.status} ${(r.json as ErrorJson | null)?.error?.code ?? ""}`.trim();

let google: FakeGoogle;
let nextUser = 971_000 + Math.floor(Math.random() * 1000) * 50;

function configure(on: boolean) {
  for (const k of KEYS) delete process.env[k];
  if (on) {
    Object.assign(process.env, {
      GOOGLE_CALENDAR_CLIENT_ID: "client-123.apps.example",
      GOOGLE_CALENDAR_CLIENT_SECRET: "client-secret-xyz",
      GOOGLE_CALENDAR_REDIRECT_URI: "https://social.example/api/v1/calendar/google/callback",
      GOOGLE_CALENDAR_TOKEN_KEY: randomBytes(32).toString("base64"),
      GOOGLE_OAUTH_AUTH_URL: `${google.origin}/auth`,
      GOOGLE_OAUTH_TOKEN_URL: `${google.origin}/token`,
      GOOGLE_OAUTH_REVOKE_URL: `${google.origin}/revoke`,
      GOOGLE_CALENDAR_API_URL: `${google.origin}/calendar/v3`,
    });
  }
  resetConfig();
}

beforeAll(async () => {
  google = await startFakeGoogle();
});
afterAll(async () => {
  configure(false);
  await google.close();
});

/** Connect a person as Google would: our consent address, then Google's redirect with a code it accepts. */
async function connect(h: H, token: string, refresh: string, scope = SCOPE) {
  const { url } = (await h.call("POST", "/api/v1/calendar/google/connect", { token })).json as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  const codeValue = `code-${randomBytes(4).toString("hex")}`;
  google.codes.set(codeValue, { refresh, scope });
  return h.call("GET", `${CALLBACK}?code=${codeValue}&state=${encodeURIComponent(state)}&scope=${encodeURIComponent(scope)}`);
}

const html = (r: { bytes: Uint8Array }) => new TextDecoder().decode(r.bytes);

describe("spec 077: Google Calendar for a room's owner", () => {
  // @feature API-083 Schedule a room, add it to a calendar, and keep the owner's Google Calendar in step
  // @ac 077/AC-005
  it("is off by default: every Google endpoint answers 503 calendar.unavailable", async () => {
    expect(served("GET", CALLBACK), `GET ${CALLBACK} is served`).toBeTypeOf("function");
    configure(false);
    const h = await load();
    const token = await h.token(nextUser++);
    expect(code(await h.call("GET", "/api/v1/calendar/google", { token }))).toBe("503 calendar.unavailable");
    expect(code(await h.call("POST", "/api/v1/calendar/google/connect", { token }))).toBe("503 calendar.unavailable");
    expect(code(await h.call("DELETE", "/api/v1/calendar/google", { token }))).toBe("503 calendar.unavailable");
    expect(code(await h.call("GET", `${CALLBACK}?code=x&state=y`))).toBe("503 calendar.unavailable");
  });

  // @ac 077/AC-005
  it("asks only for calendar.events, offline, with a signed state; keeps the refresh token sealed; disconnect revokes it", async () => {
    expect(served("GET", CALLBACK), `GET ${CALLBACK} is served`).toBeTypeOf("function");
    configure(true);
    const h = await load();
    const userId = nextUser++;
    const token = await h.token(userId);
    expect((await h.call("GET", "/api/v1/calendar/google", { token })).json).toEqual({ connected: false, connectedAt: null });

    const { url } = (await h.call("POST", "/api/v1/calendar/google/connect", { token })).json as { url: string };
    const consent = new URL(url);
    expect(consent.origin + consent.pathname).toBe(`${google.origin}/auth`);
    expect(Object.fromEntries([...consent.searchParams].filter(([k]) => k !== "state"))).toEqual({
      client_id: "client-123.apps.example",
      redirect_uri: "https://social.example/api/v1/calendar/google/callback",
      response_type: "code",
      scope: SCOPE,
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "false",
    });
    const state = consent.searchParams.get("state")!;

    // a state that was altered, or that never came from us, is refused before anything is stored
    const altered = `${state.slice(0, -2)}${state.endsWith("AA") ? "BB" : "AA"}`;
    expect(code(await h.call("GET", `${CALLBACK}?code=c&state=${encodeURIComponent(altered)}`))).toBe("400 request.invalid");
    // a person who says no at Google is not connected
    const declined = await h.call("GET", `${CALLBACK}?error=access_denied&state=${encodeURIComponent(state)}`);
    expect(html(declined)).toContain('data-google-calendar="declined"');

    const done = await connect(h, token, "refresh-secret-ONE");
    expect(done.status).toBe(200);
    expect(done.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(done.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(done.headers.get("referrer-policy")).toBe("no-referrer");
    expect(html(done)).toContain('data-google-calendar="connected"');
    expect(html(done)).toContain("https://www.sefaria.org/social/settings?tab=calendar");
    const exchange = google.seen.find((s) => s.path === "/token" && s.form?.grant_type === "authorization_code")!;
    expect(exchange.form).toMatchObject({
      client_id: "client-123.apps.example",
      client_secret: "client-secret-xyz",
      redirect_uri: "https://social.example/api/v1/calendar/google/callback",
    });

    const status = (await h.call("GET", "/api/v1/calendar/google", { token })).json as { connected: boolean };
    expect(status.connected).toBe(true);
    expect(JSON.stringify(status)).not.toContain("refresh-secret");
    const [row] = await h.sql<{ refresh_token_sealed: string }>(
      "select refresh_token_sealed from google_calendar_links where user_id = $1",
      [userId],
    );
    expect(row!.refresh_token_sealed).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(row!.refresh_token_sealed).not.toContain("refresh-secret");
    expect(h.logs.join("\n")).not.toContain("refresh-secret");

    expect((await h.call("DELETE", "/api/v1/calendar/google", { token })).status).toBe(204);
    expect(google.seen.filter((s) => s.path === "/revoke").map((s) => s.form)).toEqual([{ token: "refresh-secret-ONE" }]);
    expect((await h.call("GET", "/api/v1/calendar/google", { token })).json).toEqual({ connected: false, connectedAt: null });
  });

  // @ac 077/AC-005
  it("refuses an expired state and a grant without the calendar.events scope", async () => {
    expect(served("POST", CONNECT), `POST ${CONNECT} is served`).toBeTypeOf("function");
    configure(true);
    const h = await load();
    const userId = nextUser++;
    const token = await h.token(userId);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now - 11 * 60_000);
    const { url } = (await h.call("POST", "/api/v1/calendar/google/connect", { token })).json as { url: string };
    clock.mockRestore();
    const stale = new URL(url).searchParams.get("state")!;
    expect(code(await h.call("GET", `${CALLBACK}?code=c&state=${encodeURIComponent(stale)}`))).toBe("400 request.invalid");

    const narrow = await connect(h, token, "refresh-secret-TWO", "openid");
    expect(html(narrow)).toContain('data-google-calendar="failed"');
    expect((await h.call("GET", "/api/v1/calendar/google", { token })).json).toMatchObject({ connected: false });
    expect(h.logs.some((l) => l.includes("calendar.google_connect_failed") && l.includes("token_scope_missing"))).toBe(true);
  });

  // @ac 077/AC-006
  it("creates, moves and deletes the owner's event after answering; a failing Google never fails the change", async () => {
    expect(served("POST", CONNECT), `POST ${CONNECT} is served`).toBeTypeOf("function");
    configure(true);
    const h = await load();
    const owner = { id: nextUser++, token: "" };
    owner.token = await h.token(owner.id, { name: "Rachel" });
    await connect(h, owner.token, "refresh-secret-THREE");
    const roomId = (
      (await h.call("POST", "/api/v1/rooms", { token: owner.token, body: { title: "Bava Metzia 21" } })).json as {
        id: string;
      }
    ).id;
    const eventId = `sefaria${roomId.replace(/-/g, "")}`;
    const calendarCalls = () => google.seen.filter((s) => s.path.startsWith("/calendar/v3/") && s.json?.summary !== undefined);

    // Google is slow: the change is answered first anyway
    google.calendarDelayMs = 1500;
    const started = Date.now();
    const set = await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
      token: owner.token,
      body: { startsAt: "2026-12-15T18:00:00Z", durationMinutes: 60 },
    });
    expect(set.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1000);
    await vi.waitFor(() => expect(google.events.get(eventId)?.status).toBe("confirmed"), { timeout: 5000 });
    google.calendarDelayMs = 0;
    expect(google.events.get(eventId)).toMatchObject({
      summary: "Bava Metzia 21",
      start: { dateTime: "2026-12-15T18:00:00.000Z" },
      end: { dateTime: "2026-12-15T19:00:00.000Z" },
      description: `Join: https://www.sefaria.org/social/r/${roomId}`,
    });
    expect(calendarCalls().at(-1)!.auth).toMatch(/^Bearer access-\d+$/);

    await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
      token: owner.token,
      body: { startsAt: "2026-12-16T18:30:00Z", durationMinutes: 90 },
    });
    await vi.waitFor(() => expect(google.events.get(eventId)?.start).toEqual({ dateTime: "2026-12-16T18:30:00.000Z" }), {
      timeout: 5000,
    });
    expect(calendarCalls().at(-1)!.method).toBe("PATCH");

    await h.call("DELETE", `/api/v1/rooms/${roomId}/schedule`, { token: owner.token });
    await vi.waitFor(() => expect(google.events.get(eventId)?.status).toBe("cancelled"), { timeout: 5000 });

    // Google fails: the owner's change still succeeds, the failure is logged by kind, and the next change puts it right
    google.failCalendarWith = 503;
    const failed = await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
      token: owner.token,
      body: { startsAt: "2026-12-17T18:00:00Z", durationMinutes: 60 },
    });
    expect(failed.status).toBe(200);
    await vi.waitFor(() => expect(h.logs.some((l) => l.includes("calendar.google_sync_failed"))).toBe(true), {
      timeout: 5000,
    });
    const line = JSON.parse(h.logs.find((l) => l.includes("calendar.google_sync_failed"))!) as Record<string, unknown>;
    expect(line).toMatchObject({ level: "warn", kind: "insert_refused", status: 503 });
    expect(h.logs.join("\n")).not.toMatch(/refresh-secret|access-\d/);

    google.failCalendarWith = null;
    await h.call("PUT", `/api/v1/rooms/${roomId}/schedule`, {
      token: owner.token,
      body: { startsAt: "2026-12-17T18:00:00Z", durationMinutes: 45 },
    });
    // the cancelled event comes back (insert answers 409; the server patches it to confirmed)
    await vi.waitFor(() => expect(google.events.get(eventId)?.status).toBe("confirmed"), { timeout: 5000 });
    expect(google.events.get(eventId)?.end).toEqual({ dateTime: "2026-12-17T18:45:00.000Z" });
  });
});
