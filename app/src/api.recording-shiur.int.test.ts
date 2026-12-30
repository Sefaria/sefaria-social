// Acceptance tests for spec 079 AC-001 and AC-002: finishing a recording makes its shiur once, from the recorder's finish
// and from the stale finaliser (L2, real Postgres, through the route tree; LiveKit's RoomService faked by its HTTP surface).
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { getRouter } from "~/router";

process.env.ASSET_STORE_DIR = mkdtempSync(path.join(tmpdir(), "social-recording-shiur-"));

const FINISH = "/api/v1/recordings/$recordingId/finish";
const SHIURIM = "/api/v1/shiurim";

function served(method: string, p: string): unknown {
  const [, , route] = getRouter().getMatchedRoutes(p);
  const r = route as { fullPath?: string; options?: { server?: { handlers?: Record<string, unknown> } } } | undefined;
  if (r?.fullPath?.replace(/\/$/, "") !== p) return undefined;
  return r.options?.server?.handlers?.[method];
}

type Shiur = { id: string; title: string; visibility: string; owner: { name: string }; recordings: { id: string }[] };
const RACHEL = 979001;
const DANA = 979002;
const MIME = "video/webm;codecs=vp8,opus";

const LivekitBody = z.object({ room: z.string().optional(), metadata: z.string().optional() });

async function fakeLivekit() {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = LivekitBody.parse(JSON.parse(raw || "{}"));
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ name: body.room, metadata: body.metadata }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `ws://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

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
  cleanup = async () => {
    resetConfig();
    await lk.close();
  };
  const rachel = await h.token(RACHEL, { name: "Rachel" });
  const room = (await h.call("POST", "/api/v1/rooms", { token: rachel, body: { title: "Bava Metzia 21" } })).json as {
    id: string;
  };
  const start = async () =>
    (await h.call("POST", `/api/v1/rooms/${room.id}/recordings`, { token: rachel, body: { mime: MIME } })).json as { id: string };
  const finish = (id: string) => h.call("POST", `/api/v1/recordings/${id}/finish`, { token: rachel, body: { durationMs: 5000 } });
  const mine = async () => ((await h.call("GET", SHIURIM, { token: rachel })).json as { shiurim: Shiur[] }).shiurim;
  return { h, rachel, room, start, finish, mine };
}

describe("spec 079: finishing a recording makes its shiur", () => {
  // @ac 079/AC-001
  it("makes one unlisted shiur owned by the recorder, holding the recording, when the recorder finishes", async () => {
    expect(served("POST", FINISH), `POST ${FINISH} is served`).toBeTypeOf("function");
    const { h, start, finish, mine } = await setup();
    const rec = await start();
    expect((await finish(rec.id)).status).toBe(200);
    const list = await mine();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Bava Metzia 21", visibility: "unlisted", recordings: [{ id: rec.id }] });
    expect(await h.sql("select teacher_user_id from shiurim")).toEqual([{ teacher_user_id: String(RACHEL) }]);
    expect(await h.sql("select count(*)::int as n from profiles where user_id = $1", [RACHEL])).toEqual([{ n: 1 }]);
  });

  // @ac 079/AC-001
  // @ac 108/AC-004
  it("makes the shiur when the stale finaliser ends an abandoned recording, owned by the recorder", async () => {
    const { h, rachel, room, start, mine } = await setup();
    const rec = await start();
    await h.sql(
      "update session_recordings set last_upload_at = now() - interval '11 minutes', state_messages = 1 where id = $1",
      [rec.id],
    );
    expect((await h.call("GET", `/api/v1/rooms/${room.id}/recordings`, { token: rachel })).status).toBe(200);
    expect(await mine(), "silent for 11 minutes is not yet finished").toHaveLength(0);
    expect(await h.sql("select status from session_recordings where id = $1", [rec.id])).toEqual([{ status: "recording" }]);
    await h.sql(
      "update session_recordings set last_upload_at = now() - interval '13 minutes', state_messages = 1 where id = $1",
      [rec.id],
    );
    const read = await h.call("GET", `/api/v1/rooms/${room.id}/recordings`, { token: rachel });
    expect(read.status).toBe(200);
    const list = await mine();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Bava Metzia 21", visibility: "unlisted", recordings: [{ id: rec.id }] });
    expect(await h.sql("select teacher_user_id from shiurim")).toEqual([{ teacher_user_id: String(RACHEL) }]);
  });

  // @ac 079/AC-002
  // @ac 108/AC-004
  it("makes no second shiur when the finish is sent again while the stale finaliser runs", async () => {
    const { h, start, finish, mine } = await setup();
    const rec = await start();
    const { finaliseStale: early } = await import("~/server/services/recordings");
    await h.sql("update session_recordings set last_upload_at = now() - interval '11 minutes' where id = $1", [rec.id]);
    await early({ recordingId: rec.id });
    expect(await h.sql("select status from session_recordings where id = $1", [rec.id])).toEqual([{ status: "recording" }]);
    expect(await mine(), "silent for 11 minutes is not yet finished").toHaveLength(0);
    expect((await finish(rec.id)).status).toBe(200);
    await h.sql("update session_recordings set last_upload_at = now() - interval '13 minutes' where id = $1", [rec.id]);
    const { finaliseStale } = await import("~/server/services/recordings");
    const [again] = await Promise.all([
      finish(rec.id),
      finaliseStale({ recordingId: rec.id }),
      finaliseStale({ recordingId: rec.id }),
    ]);
    expect(again.status).toBe(409);
    const list = await mine();
    expect(list).toHaveLength(1);
    expect(list[0]!.recordings.map((r) => r.id)).toEqual([rec.id]);
  });

  // @ac 079/AC-002
  // @ac 108/AC-004
  it("makes exactly one shiur when the finish races the stale finaliser on a still-running recording", async () => {
    const { h, start, finish, mine } = await setup();
    const rec = await start();
    const { finaliseStale } = await import("~/server/services/recordings");
    await h.sql(
      "update session_recordings set last_upload_at = now() - interval '11 minutes', state_messages = 1 where id = $1",
      [rec.id],
    );
    await finaliseStale({ recordingId: rec.id });
    expect(await h.sql("select status from session_recordings where id = $1", [rec.id])).toEqual([{ status: "recording" }]);
    expect(await mine(), "silent for 11 minutes is not yet finished").toHaveLength(0);
    await h.sql("update session_recordings set last_upload_at = now() - interval '13 minutes' where id = $1", [rec.id]);
    const [done] = await Promise.all([
      finish(rec.id),
      finaliseStale({ recordingId: rec.id }),
      finaliseStale({ recordingId: rec.id }),
    ]);
    expect([200, 409]).toContain(done.status);
    const list = await mine();
    expect(list).toHaveLength(1);
    expect(list[0]!.recordings.map((r) => r.id)).toEqual([rec.id]);
    expect(await h.sql("select count(*)::int as n from shiurim")).toEqual([{ n: 1 }]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("finishes the caller's own silent recording when they list their shiurim, and nobody else's", async () => {
    const { h, start, mine } = await setup();
    const rec = await start();
    const status = () => h.sql("select status from session_recordings where id = $1", [rec.id]);
    const silent = (time: string) =>
      h.sql("update session_recordings set last_upload_at = now() - $2::interval, state_messages = 1 where id = $1", [
        rec.id,
        time,
      ]);
    await silent("11 minutes");
    expect(await mine(), "silent for 11 minutes is not yet finished").toHaveLength(0);
    expect(await status()).toEqual([{ status: "recording" }]);

    await silent("13 minutes");
    const dana = await h.token(DANA, { name: "Dana" });
    const hers = await h.call("GET", SHIURIM, { token: dana });
    expect([hers.status, hers.json]).toEqual([200, { shiurim: [] }]);
    expect(await status(), "another person's list finishes nothing of Rachel's").toEqual([{ status: "recording" }]);

    const list = await mine();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Bava Metzia 21", visibility: "unlisted", recordings: [{ id: rec.id }] });
    expect(await status()).toEqual([{ status: "ready" }]);
    expect(await mine(), "listing again makes no other").toHaveLength(1);
  });

  // @ac 079/AC-002
  it("keeps a recording that is already in a shiur there, and makes no other", async () => {
    const { h, rachel, start, finish, mine } = await setup();
    const rec = await start();
    const made = await h.call("POST", SHIURIM, { token: rachel, body: { title: "Hashavat Aveida", recordingId: rec.id } });
    expect(made.status).toBe(201);
    expect((await finish(rec.id)).status).toBe(200);
    const list = await mine();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Hashavat Aveida", recordings: [{ id: rec.id }] });
    // The same room's next recording, in no shiur, does get its own (the rule is per recording, not per room).
    const next = await start();
    expect((await finish(next.id)).status).toBe(200);
    const after = await mine();
    expect(after.map((x) => x.title).sort()).toEqual(["Bava Metzia 21", "Hashavat Aveida"]);
    expect(after.find((x) => x.title === "Hashavat Aveida")!.recordings.map((r) => r.id)).toEqual([rec.id]);
  });
});
