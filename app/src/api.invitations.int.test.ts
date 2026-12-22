// Acceptance tests for spec 100 (invitations with an answer), L2: real Postgres through the route tree. Each test first
// asserts a route it needs is served, or reads the invitation from Activity, so on a base without invitations it fails on an
// assertion there.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getRouter } from "~/router";

const ACCEPT = "/api/v1/invitations/$invitationId/accept";
const DECLINE = "/api/v1/invitations/$invitationId/decline";
const LIST = "/api/v1/rooms/$roomId/invitations";

function served(method: string, p: string): unknown {
  const [, , route] = getRouter().getMatchedRoutes(p);
  const r = route as { fullPath?: string; options?: { server?: { handlers?: Record<string, unknown> } } } | undefined;
  if (r?.fullPath?.replace(/\/$/, "") !== p) return undefined;
  return r.options?.server?.handlers?.[method];
}

const load = async () => (await import("../../test/integration/harness")).harness(getRouter());
type H = Awaited<ReturnType<typeof load>>;
type ErrorJson = { error: { code: string } };
type Results = { results: { to: string; status: string }[] };
type Invitation = { id: string; status: string };
type Notification = { kind: string; room: { id: string } | null; invitation?: Invitation | null };
const code = (r: { status: number; json: unknown }) => `${r.status} ${(r.json as ErrorJson | null)?.error?.code ?? ""}`.trim();

let nextUser = 961_000 + Math.floor(Math.random() * 1000) * 50;
const fresh = () => `t${randomBytes(4).toString("hex")}`;
const UNKNOWN = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";

/** A person with a known handle. */
async function person(h: H, name: string, handle: string) {
  const id = nextUser++;
  const token = await h.token(id, { name });
  const res = await h.call("PATCH", "/api/v1/profiles/me", { token, body: { handle } });
  expect(res.status, `handle ${handle}`).toBe(200);
  return { id, token, handle };
}

/** Rachel owns "Bava Metzia 21", Dov is a member of it, Miriam and Noa have accounts and are not members. */
async function background(h: H) {
  const w = fresh();
  const rachel = await person(h, "Rachel", `rachel_${w}`);
  const dov = await person(h, "Dov", `dov_${w}`);
  const miriam = await person(h, "Miriam", `miriam_${w}`);
  const noa = await person(h, "Noa", `noa_${w}`);
  const roomId = (
    (await h.call("POST", "/api/v1/rooms", { token: rachel.token, body: { title: "Bava Metzia 21" } })).json as {
      id: string;
    }
  ).id;
  expect((await h.call("POST", `/api/v1/rooms/${roomId}/members`, { token: dov.token })).status).toBe(200);
  return { w, rachel, dov, miriam, noa, roomId };
}

const invite = async (h: H, token: string, roomId: string, to: string[]) =>
  (await h.call("POST", `/api/v1/rooms/${roomId}/invites`, { token, body: { to } })).json as Results;

/** The invitee's room_invite notifications to the room, as Activity reads them. */
const invitesIn = async (h: H, token: string, roomId: string) =>
  ((await h.call("GET", "/api/v1/notifications", { token })).json as { notifications: Notification[] }).notifications.filter(
    (n) => n.kind === "room_invite" && n.room?.id === roomId,
  );

/** The invitation Activity shows the invitee for the room (the newest notification's). */
async function invitationOf(h: H, token: string, roomId: string): Promise<Invitation> {
  const [newest] = await invitesIn(h, token, roomId);
  expect(newest?.invitation, "the notification carries its invitation").toEqual({ id: expect.any(String), status: "pending" });
  return newest!.invitation!;
}

const rows = (h: H, roomId: string) =>
  h.sql<{ invitee: string; inviter: string; status: string; via: string; answered: boolean }>(
    `select invitee_user_id::text as invitee, inviter_user_id::text as inviter, status, via, responded_at is not null as answered
     from room_invitations where room_id = $1 order by invitee_user_id`,
    [roomId],
  );

describe("spec 100: invitations with an answer", () => {
  // @feature API-055 Invitation answers and a room's invitations
  // @ac 100/AC-007
  it("answers the owner every invitation to the room and another member only the ones they sent, with the invitee and times", async () => {
    expect(served("GET", LIST), `GET ${LIST} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, dov, miriam, noa, roomId } = await background(h);
    await invite(h, rachel.token, roomId, [`@${miriam.handle}`]);
    await h.sql("update room_invitations set created_at = now() - interval '1 minute' where room_id = $1", [roomId]);
    await invite(h, dov.token, roomId, [`@${noa.handle}`]);
    const miriams = await invitationOf(h, miriam.token, roomId);
    expect((await h.call("POST", `/api/v1/invitations/${miriams.id}/decline`, { token: miriam.token })).status).toBe(204);
    const profileOf = async (p: { token: string }) =>
      (await h.call("GET", "/api/v1/profiles/me", { token: p.token })).json as { id: string; handle: string; name: string };
    const [miriamProfile, noaProfile] = [await profileOf(miriam), await profileOf(noa)];
    const noas = await invitationOf(h, noa.token, roomId);

    const asDov = await h.call("GET", `/api/v1/rooms/${roomId}/invitations`, { token: dov.token });
    expect(asDov.status).toBe(200);
    expect(asDov.json).toEqual({
      invitations: [
        {
          id: noas.id,
          invitee: { id: noaProfile.id, handle: noa.handle, name: "Noa" },
          status: "pending",
          sentAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
          answeredAt: null,
        },
      ],
    });
    // The owner: both, newest first; Miriam's answered, with when.
    const asRachel = (await h.call("GET", `/api/v1/rooms/${roomId}/invitations`, { token: rachel.token })).json as {
      invitations: { id: string; invitee: { id: string }; status: string; answeredAt: string | null }[];
    };
    expect(asRachel.invitations.map((i) => [i.id, i.invitee.id, i.status])).toEqual([
      [noas.id, noaProfile.id, "pending"],
      [miriams.id, miriamProfile.id, "declined"],
    ]);
    expect(asRachel.invitations[1]!.answeredAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(miriamProfile.handle).toBe(miriam.handle);
    // A member who sent none: an empty list.
    const avi = await person(h, "Avi", `avi_${fresh()}`);
    expect((await h.call("POST", `/api/v1/rooms/${roomId}/members`, { token: avi.token })).status).toBe(200);
    expect((await h.call("GET", `/api/v1/rooms/${roomId}/invitations`, { token: avi.token })).json).toEqual({
      invitations: [],
    });
  });

  // @feature API-055 Invitation answers and a room's invitations
  // @ac 100/AC-007
  it("answers room.not_found to a person who is not a member, even an invitee, and for an unknown room", async () => {
    expect(served("GET", LIST), `GET ${LIST} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, miriam, roomId } = await background(h);
    await invite(h, rachel.token, roomId, [`@${miriam.handle}`]);
    expect(code(await h.call("GET", `/api/v1/rooms/${roomId}/invitations`, { token: miriam.token }))).toBe("404 room.not_found");
    expect(code(await h.call("GET", `/api/v1/rooms/${UNKNOWN}/invitations`, { token: rachel.token }))).toBe("404 room.not_found");
    expect(code(await h.call("GET", `/api/v1/rooms/not-a-uuid/invitations`, { token: rachel.token }))).toBe(
      "400 request.invalid",
    );
    expect((await h.call("GET", `/api/v1/rooms/${roomId}/invitations`)).status).toBe(401);
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-001
  it("keeps one pending invitation per person and room, past the two-day ledger, without a second notification", async () => {
    const h = await load();
    const { rachel, dov, miriam, roomId } = await background(h);
    expect((await invite(h, rachel.token, roomId, [`@${miriam.handle}`])).results).toEqual([
      { to: `@${miriam.handle}`, status: "invited" },
    ]);
    const invitation = await invitationOf(h, miriam.token, roomId);
    // Again within the day, by the owner and by another member: one notification and one invitation, from Rachel.
    await invite(h, rachel.token, roomId, [`@${miriam.handle}`]);
    await invite(h, dov.token, roomId, [`@${miriam.handle}`]);
    expect((await invitesIn(h, miriam.token, roomId)).map((n) => n.invitation)).toEqual([invitation]);
    expect(await rows(h, roomId)).toEqual([
      { invitee: String(miriam.id), inviter: String(rachel.id), status: "pending", via: "handle", answered: false },
    ]);
    // Three days later the ledger's rows are gone (any later invitation sweeps them); the invitation is still there.
    await h.sql("update room_invites set created_at = now() - interval '3 days' where room_id = $1", [roomId]);
    await h.sql("update room_invitations set created_at = now() - interval '3 days' where room_id = $1", [roomId]);
    const other = await person(h, "Avi", `avi_${fresh()}`);
    await invite(h, rachel.token, roomId, [`@${other.handle}`]);
    expect(await h.sql("select 1 from room_invites where room_id = $1 and invitee_user_id = $2", [roomId, miriam.id])).toEqual(
      [],
    );
    expect((await rows(h, roomId)).filter((r) => r.invitee === String(miriam.id))).toEqual([
      { invitee: String(miriam.id), inviter: String(rachel.id), status: "pending", via: "handle", answered: false },
    ]);
    expect((await invitesIn(h, miriam.token, roomId)).map((n) => n.invitation)).toEqual([invitation]);
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-001
  it("makes a declined invitation pending again with the new inviter, and gives a member none", async () => {
    expect(served("POST", DECLINE), `POST ${DECLINE} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, dov, miriam, roomId } = await background(h);
    await invite(h, dov.token, roomId, [`@${miriam.handle}`]);
    const invitation = await invitationOf(h, miriam.token, roomId);
    expect((await h.call("POST", `/api/v1/invitations/${invitation.id}/decline`, { token: miriam.token })).status).toBe(204);
    expect((await rows(h, roomId)).map((r) => [r.inviter, r.status])).toEqual([[String(dov.id), "declined"]]);
    await invite(h, rachel.token, roomId, [`@${miriam.handle}`]);
    expect(await rows(h, roomId)).toEqual([
      { invitee: String(miriam.id), inviter: String(rachel.id), status: "pending", via: "handle", answered: false },
    ]);
    // The once-a-day rule still holds: Rachel's invitation the same day adds no notification.
    expect((await invitesIn(h, miriam.token, roomId)).map((n) => n.invitation)).toEqual([
      { id: invitation.id, status: "pending" },
    ]);
    // A member is answered "member" and gets no invitation.
    expect((await invite(h, rachel.token, roomId, [`@${dov.handle}`])).results).toEqual([
      { to: `@${dov.handle}`, status: "member" },
    ]);
    expect((await rows(h, roomId)).map((r) => r.invitee)).toEqual([String(miriam.id)]);
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-003
  it("accepts a pending or a declined invitation when the person joins by the room's link", async () => {
    expect(served("POST", DECLINE), `POST ${DECLINE} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, miriam, noa, roomId } = await background(h);
    await invite(h, rachel.token, roomId, [`@${miriam.handle}`, `@${noa.handle}`]);
    const noas = await invitationOf(h, noa.token, roomId);
    expect((await h.call("POST", `/api/v1/invitations/${noas.id}/decline`, { token: noa.token })).status).toBe(204);
    for (const p of [miriam, noa])
      expect((await h.call("POST", `/api/v1/rooms/${roomId}/members`, { token: p.token })).status).toBe(200);
    // Rows come in invitee order; Miriam's account was made before Noa's.
    expect((await rows(h, roomId)).map((r) => [r.invitee, r.status, r.answered])).toEqual([
      [String(miriam.id), "accepted", true],
      [String(noa.id), "accepted", true],
    ]);
    expect((await invitesIn(h, miriam.token, roomId)).map((n) => n.invitation?.status)).toEqual(["accepted"]);
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-001
  it("invites the same people from two members at once, in opposite orders, without a deadlock", async () => {
    expect(served("POST", ACCEPT), `POST ${ACCEPT} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, dov, miriam, noa, roomId } = await background(h);
    const { getPool } = await import("./server/db/client");
    const { invitationLockKey } = await import("./server/services/invitations");
    const holder = await getPool().connect();
    try {
      // Both people's locks are held, so both requests reach them and wait; then they are let go at the same moment.
      await holder.query("begin");
      for (const p of [miriam, noa])
        await holder.query("select pg_advisory_xact_lock(hashtext($1))", [invitationLockKey(roomId, p.id)]);
      const sending = Promise.all([
        h.call("POST", `/api/v1/rooms/${roomId}/invites`, {
          token: rachel.token,
          body: { to: [`@${miriam.handle}`, `@${noa.handle}`] },
        }),
        h.call("POST", `/api/v1/rooms/${roomId}/invites`, {
          token: dov.token,
          body: { to: [`@${noa.handle}`, `@${miriam.handle}`] },
        }),
      ]);
      const waiting = async () =>
        (await h.sql<{ n: number }>("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted"))[0]!.n;
      await expect.poll(waiting, { timeout: 5000 }).toBe(2);
      await holder.query("commit");
      expect((await sending).map((r) => r.status)).toEqual([200, 200]);
    } finally {
      holder.release();
    }
    expect((await rows(h, roomId)).map((r) => [r.invitee, r.status])).toEqual([
      [String(miriam.id), "pending"],
      [String(noa.id), "pending"],
    ]);
  });

  // @feature ROOM-057 Answering an invitation, and the inviter's list
  // @ac 100/AC-003
  it("leaves no pending invitation for a person whose join commits while they are being invited", async () => {
    expect(served("POST", ACCEPT), `POST ${ACCEPT} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, miriam, roomId } = await background(h);
    const { getPool } = await import("./server/db/client");
    const joining = await getPool().connect();
    try {
      // Miriam's join, as joinRoom makes it, is in flight: holding its lock, member row written, not yet committed.
      await joining.query("begin");
      const { invitationLockKey } = await import("./server/services/invitations");
      await joining.query("select pg_advisory_xact_lock(hashtext($1))", [invitationLockKey(roomId, miriam.id)]);
      await joining.query("insert into room_members (room_id, user_id, role) values ($1, $2, 'member')", [roomId, miriam.id]);
      let settled = false;
      const sending = invite(h, rachel.token, roomId, [`@${miriam.handle}`]).finally(() => (settled = true));
      // Wait until the invitation is either done or waiting on the join's lock, then let the join commit.
      const waiting = async () =>
        (await h.sql<{ n: number }>("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted"))[0]!.n;
      await expect.poll(async () => settled || (await waiting()) > 0, { timeout: 5000 }).toBe(true);
      await joining.query("commit");
      await sending;
    } finally {
      joining.release();
    }
    expect(await rows(h, roomId)).toEqual([]);
    expect((await h.call("GET", `/api/v1/rooms/${roomId}`, { token: miriam.token })).status).toBe(200);
  });

  // @feature API-055 Invitation answers and a room's invitations
  // @ac 100/AC-006
  it("lets only the invitee answer; anyone else and an unknown id are invitation.not_found", async () => {
    expect(served("POST", ACCEPT), `POST ${ACCEPT} is served`).toBeTypeOf("function");
    expect(served("POST", DECLINE), `POST ${DECLINE} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, dov, miriam, roomId } = await background(h);
    await invite(h, rachel.token, roomId, [`@${miriam.handle}`]);
    const { id } = await invitationOf(h, miriam.token, roomId);
    for (const [who, action] of [
      [dov, "accept"],
      [dov, "decline"],
      [rachel, "accept"],
      [rachel, "decline"],
    ] as const)
      expect(code(await h.call("POST", `/api/v1/invitations/${id}/${action}`, { token: who.token })), `${action}`).toBe(
        "404 invitation.not_found",
      );
    for (const action of ["accept", "decline"])
      expect(code(await h.call("POST", `/api/v1/invitations/${UNKNOWN}/${action}`, { token: miriam.token }))).toBe(
        "404 invitation.not_found",
      );
    expect((await h.call("POST", `/api/v1/invitations/${id}/accept`)).status).toBe(401);
    // Nothing the others sent changed it.
    expect((await rows(h, roomId)).map((r) => r.status)).toEqual(["pending"]);
    expect(code(await h.call("GET", `/api/v1/rooms/${roomId}`, { token: miriam.token }))).toBe("404 room.not_found");
  });

  // @feature API-055 Invitation answers and a room's invitations
  // @ac 100/AC-006
  it("answers idempotently; a decline can be reversed by accepting, an accept cannot be declined", async () => {
    expect(served("POST", ACCEPT), `POST ${ACCEPT} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, miriam, roomId } = await background(h);
    await invite(h, rachel.token, roomId, [`@${miriam.handle}`]);
    const { id } = await invitationOf(h, miriam.token, roomId);
    const answer = (action: string) => h.call("POST", `/api/v1/invitations/${id}/${action}`, { token: miriam.token });

    const declines = [await answer("decline"), await answer("decline")];
    expect(declines.map((r) => [r.status, r.json])).toEqual([
      [204, null],
      [204, null],
    ]);
    expect((await rows(h, roomId)).map((r) => [r.status, r.answered])).toEqual([["declined", true]]);
    expect(code(await h.call("GET", `/api/v1/rooms/${roomId}`, { token: miriam.token }))).toBe("404 room.not_found");

    const accepts = [await answer("accept"), await answer("accept")];
    for (const r of accepts) {
      expect(r.status).toBe(200);
      expect(r.json).toEqual(expect.objectContaining({ id: roomId, title: "Bava Metzia 21", role: "member" }));
    }
    expect((await rows(h, roomId)).map((r) => r.status)).toEqual(["accepted"]);
    expect((await h.call("GET", `/api/v1/rooms/${roomId}`, { token: miriam.token })).status).toBe(200);

    expect(code(await answer("decline"))).toBe("409 invitation.already_accepted");
    expect((await rows(h, roomId)).map((r) => r.status)).toEqual(["accepted"]);
    expect((await invitesIn(h, miriam.token, roomId)).map((n) => n.invitation)).toEqual([{ id, status: "accepted" }]);
  });

  // @feature API-055 Invitation answers and a room's invitations
  // @ac 100/AC-008
  it("deletes a room's invitations with the room", async () => {
    const h = await load();
    const { rachel, miriam, roomId } = await background(h);
    await invite(h, rachel.token, roomId, [`@${miriam.handle}`]);
    const { id } = await invitationOf(h, miriam.token, roomId);
    expect((await h.call("DELETE", `/api/v1/rooms/${roomId}`, { token: rachel.token })).status).toBe(204);
    expect(await h.sql("select id from room_invitations where room_id = $1 or id = $2", [roomId, id])).toEqual([]);
    expect(code(await h.call("POST", `/api/v1/invitations/${id}/accept`, { token: miriam.token }))).toBe(
      "404 invitation.not_found",
    );
  });
});
