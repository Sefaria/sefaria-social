// Acceptance tests for spec 078 on the server (L2, real Postgres, through the route tree): a finished recording makes its shiur,
// the owner renames it or changes who sees it, and a profile answers its public shiurim. A local server plays LiveKit's
// RoomService for the room metadata, as in the recordings tests. Each test first asserts the behaviour that is new, so on a base
// without the feature it fails on an assertion.
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getRouter } from "~/router";

const ONE = "/api/v1/shiurim/$shiurId";
const PROFILE_SHIURIM = "/api/v1/profiles/$profileId/shiurim";
const MIME = "video/webm;codecs=vp8,opus";
const MISSING = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const OWNER = 978001;
const DANA = 978002;

type Shiur = {
  id: string;
  title: string;
  visibility: string;
  owner: { name: string; profileId: string | null };
  recordings: { id: string; title: string | null; durationMs: number | null }[];
};
type ErrorJson = { error: { code: string } };
const code = (r: { status: number; json: unknown }) => `${r.status} ${(r.json as ErrorJson | null)?.error?.code ?? ""}`.trim();

function served(method: string, p: string): unknown {
  const [, , route] = getRouter().getMatchedRoutes(p);
  const r = route as { fullPath?: string; options?: { server?: { handlers?: Record<string, unknown> } } } | undefined;
  if (r?.fullPath?.replace(/\/$/, "") !== p) return undefined;
  return r.options?.server?.handlers?.[method];
}

/** LiveKit's RoomService: UpdateRoomMetadata succeeds (starting and finishing a recording set the room's flag). */
async function fakeLivekit() {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}") as Record<string, unknown>;
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ name: body.room }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `ws://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

process.env.ASSET_STORE_DIR = mkdtempSync(path.join(tmpdir(), "social-shiur-from-rec-"));

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function setup() {
  const h = await (await import("../../test/integration/harness")).harness(getRouter());
  const lk = await fakeLivekit();
  process.env.LIVEKIT_URL = lk.url;
  const { resetConfig } = await import("~/server/config");
  resetConfig();
  cleanup = () => lk.close();
  const owner = await h.token(OWNER, { name: "Rav Avi" });
  const dana = await h.token(DANA, { name: "Dana" });
  const room = (await h.call("POST", "/api/v1/rooms", { token: owner, body: { title: "Bava Metzia 21" } })).json as {
    id: string;
  };
  await h.call("POST", `/api/v1/rooms/${room.id}/members`, { token: dana });
  /** Start a recording, upload one chunk, and (unless told not to) finish it. */
  const record = async (finish = true) => {
    const rec = (await h.call("POST", `/api/v1/rooms/${room.id}/recordings`, { token: owner, body: { mime: MIME } })).json as {
      id: string;
    };
    await h.call("PUT", `/api/v1/recordings/${rec.id}/media/0`, { token: owner, bytes: new Uint8Array([1, 2, 3]) });
    if (finish)
      expect(
        (await h.call("POST", `/api/v1/recordings/${rec.id}/finish`, { token: owner, body: { durationMs: 4000 } })).status,
      ).toBe(200);
    return rec.id;
  };
  const mine = async (token = owner) =>
    ((await h.call("GET", "/api/v1/shiurim", { token })).json as { shiurim: Shiur[] }).shiurim;
  return { h, owner, dana, room, record, mine };
}

describe("spec 078: a recorded session becomes a shiur", () => {
  // @feature SHIUR-014 A recorded session becomes a shiur that its recorder finds on their profile, shares by link, and anyone replays
  // @ac 078/AC-001
  it("makes one unlisted shiur for a finished recording, titled with the room, and never a second", async () => {
    const { h, owner, record, mine } = await setup();
    const first = await record();
    const after = await mine();
    expect(after.map((s) => ({ title: s.title, visibility: s.visibility, recordings: s.recordings.map((r) => r.id) }))).toEqual([
      { title: "Bava Metzia 21", visibility: "unlisted", recordings: [first] },
    ]);
    expect(after[0]!.recordings[0]!.durationMs).toBe(4000);

    // finishing again changes nothing
    await h.call("POST", `/api/v1/recordings/${first}/finish`, { token: owner, body: { durationMs: 4000 } });
    expect((await mine()).length).toBe(1);

    // a recording already in a shiur stays there: no new shiur when it finishes
    const second = await record(false);
    const made = (await h.call("POST", "/api/v1/shiurim", { token: owner, body: { title: "Week 2", recordingId: second } }))
      .json as Shiur;
    await h.call("POST", `/api/v1/recordings/${second}/finish`, { token: owner, body: { durationMs: 4000 } });
    const now = await mine();
    expect(now.length).toBe(2);
    expect(now.find((s) => s.id === made.id)!.recordings.map((r) => r.id)).toEqual([second]);
    expect(await h.sql("select count(*)::int as n from shiurim")).toEqual([{ n: 2 }]);
  });

  // @feature API-084 A recorded session becomes a shiur that its recorder finds on their profile, shares by link, and anyone replays
  // @ac 078/AC-002
  it("lets the owner rename it and change who sees it; anyone else gets 404 and nothing changes", async () => {
    expect(served("PATCH", ONE), `PATCH ${ONE} is served`).toBeTypeOf("function");
    const { h, owner, dana, record, mine } = await setup();
    await record();
    const [shiur] = await mine();
    const changed = await h.call("PATCH", `/api/v1/shiurim/${shiur!.id}`, {
      token: owner,
      body: { title: "Bava Metzia 21, week 1", visibility: "public" },
    });
    expect(changed.status).toBe(200);
    expect(changed.json).toMatchObject({ id: shiur!.id, title: "Bava Metzia 21, week 1", visibility: "public" });
    expect(code(await h.call("PATCH", `/api/v1/shiurim/${shiur!.id}`, { token: dana, body: { visibility: "private" } }))).toBe(
      "404 shiur.not_found",
    );
    expect(code(await h.call("PATCH", `/api/v1/shiurim/${MISSING}`, { token: owner, body: { visibility: "private" } }))).toBe(
      "404 shiur.not_found",
    );
    expect(code(await h.call("PATCH", `/api/v1/shiurim/${shiur!.id}`, { token: owner, body: { title: "" } }))).toBe(
      "400 request.invalid",
    );
    expect(code(await h.call("PATCH", `/api/v1/shiurim/${shiur!.id}`, { token: owner, body: { visibility: "secret" } }))).toBe(
      "400 request.invalid",
    );
    expect((await mine())[0]).toMatchObject({ title: "Bava Metzia 21, week 1", visibility: "public" });
  });

  // @ac 078/AC-003
  it("answers anyone a profile's public shiurim with their recordings, never unlisted or private ones", async () => {
    expect(served("GET", PROFILE_SHIURIM), `GET ${PROFILE_SHIURIM} is served`).toBeTypeOf("function");
    const { h, owner, record, mine } = await setup();
    const a = await record();
    const b = await record();
    const c = await record();
    const byRecording = new Map((await mine()).map((s) => [s.recordings[0]!.id, s.id]));
    await h.call("PATCH", `/api/v1/shiurim/${byRecording.get(a)}`, { token: owner, body: { visibility: "public" } });
    await h.call("PATCH", `/api/v1/shiurim/${byRecording.get(b)}`, { token: owner, body: { visibility: "private" } });
    await h.call("PATCH", `/api/v1/shiurim/${byRecording.get(c)}`, { token: owner, body: { visibility: "public" } });
    const profileId = ((await h.call("GET", "/api/v1/profiles/me", { token: owner })).json as { id: string }).id;

    const listed = await h.call("GET", `/api/v1/profiles/${profileId}/shiurim`);
    expect(listed.status).toBe(200);
    const shiurim = (listed.json as { shiurim: Shiur[] }).shiurim;
    expect(shiurim.map((s) => s.id)).toEqual([byRecording.get(c), byRecording.get(a)]);
    expect(shiurim.map((s) => s.recordings.map((r) => r.id))).toEqual([[c], [a]]);
    expect(shiurim.every((s) => s.visibility === "public")).toBe(true);
    expect(code(await h.call("GET", `/api/v1/profiles/${MISSING}/shiurim`))).toBe("404 profile.not_found");
  });
});
