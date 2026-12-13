// Acceptance tests for spec 076 (invitations with an answer, and room kinds), L2: real Postgres through the route tree. Each
// test first asserts what is new (a route served, a field answered), so on a base without the feature it fails there.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getRouter } from "~/router";

const ACCEPT = "/api/v1/invitations/$invitationId/accept";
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
type Invitation = { id: string; status: string } | null;
type Notification = { kind: string; room: { id: string; title: string; kind?: string } | null; invitation?: Invitation };
type Listed = { invitee: { name: string; handle: string }; status: string; respondedAt: string | null };
const code = (r: { status: number; json: unknown }) => `${r.status} ${(r.json as ErrorJson | null)?.error?.code ?? ""}`.trim();

let nextUser = 961_000 + Math.floor(Math.random() * 1000) * 50;
const fresh = () => `t${randomBytes(4).toString("hex")}`;

async function person(h: H, name: string, handle: string) {
  const id = nextUser++;
  const token = await h.token(id, { name });
  const res = await h.call("PATCH", "/api/v1/profiles/me", { token, body: { handle } });
  expect(res.status, `handle ${handle}`).toBe(200);
  return { id, token, handle };
}

async function room(h: H, token: string, title: string, kind?: string): Promise<string> {
  const res = await h.call("POST", "/api/v1/rooms", { token, body: kind ? { title, kind } : { title } });
  expect(res.status, `create ${title}`).toBe(201);
  return (res.json as { id: string }).id;
}

const invite = async (h: H, token: string, roomId: string, handle: string) => {
  const res = await h.call("POST", `/api/v1/rooms/${roomId}/invites`, { token, body: { to: [`@${handle}`] } });
  expect(res.status).toBe(200);
  return (res.json as { results: { status: string }[] }).results[0]!.status;
};

/** The invitee's room_invite notification for the room, as Activity reads it. */
async function invitationIn(h: H, token: string, roomId: string): Promise<Notification | undefined> {
  const res = await h.call("GET", "/api/v1/notifications", { token });
  return (res.json as { notifications: Notification[] }).notifications.find(
    (n) => n.kind === "room_invite" && n.room?.id === roomId,
  );
}

const listed = async (h: H, token: string, roomId: string) =>
  ((await h.call("GET", `/api/v1/rooms/${roomId}/invitations`, { token })).json as { invitations: Listed[] }).invitations;

const people = async (h: H) => {
  const w = fresh();
  return {
    rachel: await person(h, "Rachel", `rachel_${w}`),
    ben: await person(h, "Ben", `ben_${w}`),
    dina: await person(h, "Dina", `dina_${w}`),
  };
};

describe("spec 076: invitations with an answer", () => {
  // @feature ROOM-057 Invite people to a session, a chavruta or a shiur, and see who accepted or declined
  // @ac 076/AC-001
  it("keeps a room's kind: chosen at creation, session by default, changed by the owner only, named in the invitation", async () => {
    const h = await load();
    const { rachel, ben, dina } = await people(h);
    const created = await h.call("POST", "/api/v1/rooms", {
      token: rachel.token,
      body: { title: "Bava Metzia 21", kind: "chavruta" },
    });
    expect(created.status).toBe(201);
    const roomId = (created.json as { id: string; kind: string }).id;
    expect((created.json as { kind: string }).kind).toBe("chavruta");
    const plain = await room(h, rachel.token, "Daf Yomi");
    expect(((await h.call("GET", `/api/v1/rooms/${plain}`, { token: rachel.token })).json as { kind: string }).kind).toBe(
      "session",
    );
    expect(code(await h.call("POST", "/api/v1/rooms", { token: rachel.token, body: { title: "x", kind: "party" } }))).toBe(
      "400 request.invalid",
    );

    await h.call("POST", `/api/v1/rooms/${roomId}/members`, { token: dina.token });
    expect(code(await h.call("PATCH", `/api/v1/rooms/${roomId}`, { token: dina.token, body: { kind: "shiur" } }))).toBe(
      "403 room.forbidden",
    );
    const changed = await h.call("PATCH", `/api/v1/rooms/${roomId}`, { token: rachel.token, body: { kind: "shiur" } });
    expect(changed.status).toBe(200);
    expect(changed.json).toMatchObject({ title: "Bava Metzia 21", kind: "shiur" });

    expect(await invite(h, rachel.token, roomId, ben.handle)).toBe("invited");
    expect((await invitationIn(h, ben.token, roomId))?.room).toEqual({ id: roomId, title: "Bava Metzia 21", kind: "shiur" });
  });

  // @feature API-081 Invite people to a session, a chavruta or a shiur, and see who accepted or declined
  // @ac 076/AC-002
  it("keeps the invitation pending until answered, and a declined one is pending again when the person is invited again", async () => {
    expect(served("POST", ACCEPT), `POST ${ACCEPT} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, ben, dina } = await people(h);
    const roomId = await room(h, rachel.token, "Daf Yomi", "session");
    expect(await invite(h, rachel.token, roomId, ben.handle)).toBe("invited");
    const first = (await invitationIn(h, ben.token, roomId))?.invitation;
    expect(first?.status).toBe("pending");

    expect((await h.call("POST", `/api/v1/invitations/${first!.id}/decline`, { token: ben.token })).status).toBe(204);
    expect((await invitationIn(h, ben.token, roomId))?.invitation).toEqual({ id: first!.id, status: "declined" });

    // Dina, a member, invites him again: the same invitation, pending again
    await h.call("POST", `/api/v1/rooms/${roomId}/members`, { token: dina.token });
    expect(await invite(h, dina.token, roomId, ben.handle)).toBe("invited");
    expect((await invitationIn(h, ben.token, roomId))?.invitation).toEqual({ id: first!.id, status: "pending" });
    expect(await h.sql("select count(*)::int as n from room_invitations where room_id = $1", [roomId])).toEqual([{ n: 1 }]);
    // a member gets no invitation
    expect(await invite(h, rachel.token, roomId, dina.handle)).toBe("member");
  });

  // @ac 076/AC-003
  it("accepting joins the room and answers it; declining does not join", async () => {
    expect(served("POST", ACCEPT), `POST ${ACCEPT} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, ben, dina } = await people(h);
    const roomId = await room(h, rachel.token, "Bava Metzia 21", "chavruta");
    await invite(h, rachel.token, roomId, ben.handle);
    await invite(h, rachel.token, roomId, dina.handle);
    const benInv = (await invitationIn(h, ben.token, roomId))!.invitation!;
    const dinaInv = (await invitationIn(h, dina.token, roomId))!.invitation!;

    const accepted = await h.call("POST", `/api/v1/invitations/${benInv.id}/accept`, { token: ben.token });
    expect(accepted.status).toBe(200);
    expect(accepted.json).toMatchObject({ id: roomId, role: "member", kind: "chavruta" });
    expect((await invitationIn(h, ben.token, roomId))?.invitation?.status).toBe("accepted");
    // idempotent
    expect((await h.call("POST", `/api/v1/invitations/${benInv.id}/accept`, { token: ben.token })).status).toBe(200);

    expect((await h.call("POST", `/api/v1/invitations/${dinaInv.id}/decline`, { token: dina.token })).status).toBe(204);
    expect((await h.call("POST", `/api/v1/invitations/${dinaInv.id}/decline`, { token: dina.token })).status).toBe(204);
    expect(code(await h.call("GET", `/api/v1/rooms/${roomId}`, { token: dina.token }))).toBe("404 room.not_found");
    // a declined invitation can still be accepted; an accepted one cannot be declined
    expect((await h.call("POST", `/api/v1/invitations/${dinaInv.id}/accept`, { token: dina.token })).status).toBe(200);
    expect(code(await h.call("POST", `/api/v1/invitations/${benInv.id}/decline`, { token: ben.token }))).toBe(
      "409 invitation.already_accepted",
    );
  });

  // @ac 076/AC-004
  it("joining the room by its link accepts a pending invitation", async () => {
    const h = await load();
    const { rachel, ben } = await people(h);
    const roomId = await room(h, rachel.token, "Daf Yomi");
    await invite(h, rachel.token, roomId, ben.handle);
    expect((await invitationIn(h, ben.token, roomId))?.invitation?.status).toBe("pending");
    expect((await h.call("POST", `/api/v1/rooms/${roomId}/members`, { token: ben.token })).status).toBe(200);
    expect((await invitationIn(h, ben.token, roomId))?.invitation?.status).toBe("accepted");
  });

  // @ac 076/AC-005
  it("lists invitations with their answers: all for the owner, only their own for another member", async () => {
    expect(served("GET", LIST), `GET ${LIST} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, ben, dina } = await people(h);
    const w = fresh();
    const eli = await person(h, "Eli", `eli_${w}`);
    const roomId = await room(h, rachel.token, "Daf Yomi");
    await invite(h, rachel.token, roomId, ben.handle);
    await invite(h, rachel.token, roomId, dina.handle);
    await h.call("POST", `/api/v1/invitations/${(await invitationIn(h, ben.token, roomId))!.invitation!.id}/accept`, {
      token: ben.token,
    });
    await invite(h, ben.token, roomId, eli.handle);

    const all = await listed(h, rachel.token, roomId);
    expect(all.map((i) => `${i.invitee.name} @${i.invitee.handle} ${i.status}`).sort()).toEqual([
      `Ben @${ben.handle} accepted`,
      `Dina @${dina.handle} pending`,
      `Eli @${eli.handle} pending`,
    ]);
    expect(all.find((i) => i.status === "accepted")?.respondedAt).toMatch(/^\d{4}-/);
    expect((await listed(h, ben.token, roomId)).map((i) => i.invitee.handle)).toEqual([eli.handle]);
    expect(code(await h.call("GET", `/api/v1/rooms/${roomId}/invitations`, { token: dina.token }))).toBe("404 room.not_found");
  });

  // @ac 076/AC-006
  it("lets only the invitee answer, and the room's deletion removes its invitations", async () => {
    expect(served("POST", ACCEPT), `POST ${ACCEPT} is served`).toBeTypeOf("function");
    const h = await load();
    const { rachel, ben, dina } = await people(h);
    const roomId = await room(h, rachel.token, "Daf Yomi");
    await invite(h, rachel.token, roomId, ben.handle);
    const inv = (await invitationIn(h, ben.token, roomId))!.invitation!;

    expect(code(await h.call("POST", `/api/v1/invitations/${inv.id}/accept`, { token: dina.token }))).toBe(
      "404 invitation.not_found",
    );
    expect(code(await h.call("POST", `/api/v1/invitations/${inv.id}/decline`, { token: rachel.token }))).toBe(
      "404 invitation.not_found",
    );
    expect(
      code(await h.call("POST", "/api/v1/invitations/6f1c2d3e-4b5a-4c6d-8e7f-001122334455/accept", { token: ben.token })),
    ).toBe("404 invitation.not_found");
    expect((await invitationIn(h, ben.token, roomId))?.invitation?.status).toBe("pending");
    expect(code(await h.call("GET", `/api/v1/rooms/${roomId}`, { token: dina.token }))).toBe("404 room.not_found");

    expect((await h.call("DELETE", `/api/v1/rooms/${roomId}`, { token: rachel.token })).status).toBe(204);
    expect(await h.sql("select count(*)::int as n from room_invitations where id = $1", [inv.id])).toEqual([{ n: 0 }]);
  });
});
