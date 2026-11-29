// Calls from Social's server to Sefaria's /api/social/internal/* (Sefaria-Project social/README.md): JSON bodies signed with
// SEFARIA_INTERNAL_SECRET in the same HMAC scheme as Sefaria's webhooks (X-Sefaria-Signature over the raw body), 10-second
// limit. Nothing here is logged with what it sends.
import { getConfig } from "../config";
import { SIGNATURE_HEADER, sign } from "../webhooks/signature";

export const INTERNAL_TIMEOUT_MS = 10_000;

/** Are calls to Sefaria configured? Without them inviting by email is unavailable. */
export function sefariaInternalConfigured(): boolean {
  return Boolean(getConfig().SEFARIA_INTERNAL_SECRET);
}

export type RoomInviteAnswer = { kind: "account"; userId: number } | { kind: "emailed" };

/**
 * Spec 059: invite an email address to a room through Sefaria. An active account's id comes back (Social tells them in
 * Social); otherwise Sefaria emails the address itself, through its own email system, at most once a day. Throws when Sefaria
 * cannot be asked or refuses.
 */
export async function inviteEmailAtSefaria(input: {
  email: string;
  roomId: string;
  roomTitle: string;
  inviterName: string;
  lang: "en" | "he";
}): Promise<RoomInviteAnswer> {
  const { SEFARIA_INTERNAL_URL: base, SEFARIA_INTERNAL_SECRET: secret } = getConfig();
  if (!secret) throw new Error("sefaria internal calls are not configured");
  const body = JSON.stringify({
    email: input.email,
    room_id: input.roomId,
    room_title: input.roomTitle.slice(0, 120),
    inviter_name: input.inviterName.slice(0, 80),
    lang: input.lang,
  });
  const res = await fetch(`${base.replace(/\/+$/, "")}/room-invites`, {
    method: "POST",
    headers: { "content-type": "application/json", [SIGNATURE_HEADER]: sign(secret, body) },
    body,
    signal: AbortSignal.timeout(INTERNAL_TIMEOUT_MS),
  });
  if (res.status === 202) return { kind: "emailed" };
  if (res.status !== 200) throw new Error(`sefaria room-invites answered ${res.status}`);
  const json = (await res.json().catch(() => null)) as { user_id?: unknown } | null;
  const id = json?.user_id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw new Error("sefaria room-invites gave no user id");
  return { kind: "account", userId: id };
}
