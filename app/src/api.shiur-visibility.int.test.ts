// Acceptance tests for spec 079 AC-003 to AC-005 (the owner changes a shiur's title and visibility; a person's public
// shiurim), L2: real Postgres through the route tree.
// @feature API-054 Change a shiur's title and visibility, and read a profile's public shiurim
import { describe, expect, it } from "vitest";
import { getRouter } from "~/router";

const OWNER = 979101;
const OTHER = 979102;
const MISSING = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";

type Shiur = { id: string; title: string; visibility: string; updatedAt: string };
type Listed = { shiurim: { id: string; title: string; createdAt: string; recordings: Record<string, unknown>[] }[] };

async function load() {
  const h = await (await import("../../test/integration/harness")).harness(getRouter());
  const owner = await h.token(OWNER, { name: "Rachel" });
  const other = await h.token(OTHER, { name: "Ben" });
  const make = async (title: string, visibility?: string) =>
    (await h.call("POST", "/api/v1/shiurim", { token: owner, body: { title, visibility } })).json as Shiur;
  const profileId = async () =>
    (await h.sql<{ id: string }>("select id from profiles where user_id = $1 and kind = 'person'", [OWNER]))[0]!.id;
  return { h, owner, other, make, profileId };
}

const row = async (h: Awaited<ReturnType<typeof load>>["h"], id: string) =>
  (await h.sql<{ title: string; visibility: string }>("select title, visibility from shiurim where id = $1", [id]))[0]!;

describe("spec 079: changing a shiur and listing a profile's public shiurim", () => {
  // @ac 079/AC-003
  it("the owner changes the title, the visibility, or both; a bad body is 400 and changes nothing", async () => {
    const { h, owner, make } = await load();
    const s = await make("Week 1");
    const url = `/api/v1/shiurim/${s.id}`;
    const a = await h.call("PATCH", url, { token: owner, body: { title: "  Week one  " } });
    expect([a.status, (a.json as Shiur).title, (a.json as Shiur).visibility]).toEqual([200, "Week one", "unlisted"]);
    const b = await h.call("PATCH", url, { token: owner, body: { visibility: "public" } });
    expect([b.status, (b.json as Shiur).title, (b.json as Shiur).visibility]).toEqual([200, "Week one", "public"]);
    const c = await h.call("PATCH", url, { token: owner, body: { title: "Final", visibility: "private" } });
    expect([c.status, (c.json as Shiur).title, (c.json as Shiur).visibility]).toEqual([200, "Final", "private"]);
    for (const body of [
      {},
      { visibility: "everyone" },
      { title: "" },
      { title: "   " },
      { title: "x".repeat(201) },
      { title: 5 },
    ]) {
      const r = await h.call("PATCH", url, { token: owner, body });
      expect([JSON.stringify(body).slice(0, 30), r.status]).toEqual([JSON.stringify(body).slice(0, 30), 400]);
    }
    expect(await row(h, s.id)).toEqual({ title: "Final", visibility: "private" });
  });

  // @ac 079/AC-004
  it("a non-owner, a signed-out caller and an unknown id all get the same 404 and nothing changes", async () => {
    const { h, owner, other, make } = await load();
    const s = await make("Private one", "private");
    const body = { title: "Taken", visibility: "public" };
    const asOther = await h.call("PATCH", `/api/v1/shiurim/${s.id}`, { token: other, body });
    const signedOut = await h.call("PATCH", `/api/v1/shiurim/${s.id}`, { body });
    const unknown = await h.call("PATCH", `/api/v1/shiurim/${MISSING}`, { token: other, body });
    const unknownOut = await h.call("PATCH", `/api/v1/shiurim/${MISSING}`, { body });
    const junk = await h.call("PATCH", `/api/v1/shiurim/${s.id}`, { token: "not.a.token", body });
    expect([asOther.status, signedOut.status, unknown.status, unknownOut.status, junk.status]).toEqual([404, 404, 404, 404, 404]);
    for (const r of [signedOut, unknown, unknownOut, junk]) expect(r.json).toEqual(asOther.json);
    expect(asOther.json).toEqual({ error: { code: "shiur.not_found", message: expect.any(String) } });
    expect(await row(h, s.id)).toEqual({ title: "Private one", visibility: "private" });
    void owner;
  });

  // @ac 079/AC-005
  it("a profile's public shiurim only, newest first, with ready recordings; also for its owner", async () => {
    const { h, owner, other, make, profileId } = await load();
    const room = (await h.call("POST", "/api/v1/rooms", { token: owner, body: { title: "R room" } })).json as { id: string };
    const older = await make("Older public", "public");
    await make("Hidden unlisted", "unlisted");
    await make("Hidden private", "private");
    const newer = await make("Newer public", "public");
    await h.sql("update shiurim set created_at = now() - interval '1 day' where id = $1", [older.id]);
    await h.sql(
      "insert into session_recordings (room_id, owner_user_id, title, status, shiur_id, duration_ms) values ($1, $2, 'Part 1', 'ready', $3, 65000), ($1, $2, 'Live', 'recording', $3, null)",
      [room.id, OWNER, newer.id],
    );
    const pid = await profileId();
    const url = `/api/v1/profiles/${pid}/shiurim`;
    const anon = await h.call("GET", url);
    const self = await h.call("GET", url, { token: owner });
    const outsider = await h.call("GET", url, { token: other });
    expect(anon.status).toBe(200);
    const list = anon.json as Listed;
    expect(list.shiurim.map((x) => x.title)).toEqual(["Newer public", "Older public"]);
    expect(Object.keys(list.shiurim[0]!).sort()).toEqual(["createdAt", "id", "recordings", "title"]);
    expect(list.shiurim[0]!.recordings).toEqual([
      { id: expect.any(String), title: "Part 1", startedAt: expect.any(String), durationMs: 65000 },
    ]);
    expect(list.shiurim[1]!.recordings).toEqual([]);
    expect(self.json).toEqual(anon.json);
    expect(outsider.json).toEqual(anon.json);
    const unknown = await h.call("GET", `/api/v1/profiles/${MISSING}/shiurim`);
    expect([unknown.status, (unknown.json as { error: { code: string } }).error.code]).toEqual([404, "profile.not_found"]);
  });
});
