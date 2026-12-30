// Acceptance tests for spec 114 T-002 (a shiur's pins while Sefaria stores the assets), L2: real Postgres through the route tree,
// Sefaria's asset route faked by its HTTP surface.
// @feature SHIUR-017 A shiur pins assets that Sefaria stores
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import { getRouter } from "~/router";
import {
  assetHtml,
  fakeAsset,
  startFakeSefaria,
  type FakeAsset,
  type FakeAssetFailure,
  type FakeSefaria,
} from "../../test/integration/fake-sefaria";

type ShiurAsset = {
  assetId: string;
  versionId: string;
  n: number;
  title: string;
  description: string;
  refs: string[];
  firstRef: string;
  position: number;
  contentUrl: string;
  shiurUrl: string | null;
  outsideContent?: boolean;
};
type Unavailable = { assetId: string; versionId: string; position: number; reason: string; title: string | null };
type Shiur = { id: string; assets: ShiurAsset[]; unavailableAssets?: Unavailable[] };
type Saved = { asset: { id: string }; version: { id: string } };
type Answer = { status: number; json: unknown };

const U = 966001;
const V = 966002;
const uuid = (n: number) => `1c7f6a2e-3c1d-4e5f-8a9b-${n.toString(16).padStart(12, "0")}`;
const A = uuid(1);
const [A1, A2, A3] = [uuid(11), uuid(12), uuid(13)];
const B = uuid(2);
const B1 = uuid(21);
const P = uuid(3);
const P1 = uuid(31);
const GRANT_SECRET = "integration-test-grant-secret-shared-with-sefaria";
const SOCIAL_SECRET = "integration-test-asset-content-secret";
const ENV = ["ASSETS_SOURCE", "SEFARIA_ASSETS_GRANT_SECRET", "ASSET_CONTENT_SECRET", "ASSET_CONTENT_ORIGIN"] as const;

const code = (r: Answer) => `${r.status} ${(r.json as { error?: { code: string } } | null)?.error?.code ?? ""}`.trim();
const shiurOf = (r: Answer) => r.json as Shiur;
const ERROR_STATUS: FakeAssetFailure = { kind: "reply", status: 500, body: "boom" };

let sefaria: FakeSefaria;
beforeAll(async () => {
  sefaria = await startFakeSefaria();
});
afterAll(async () => {
  await sefaria.close();
  for (const k of ENV) delete process.env[k];
});

/** Sefaria with A (versions 1 and 2, unlisted, another person's) and the private P; U's shiur S. `source` as ASSETS_SOURCE. */
async function load(env: Partial<Record<(typeof ENV)[number], string>> = {}) {
  process.env.ASSET_STORE_DIR = mkdtempSync(path.join(tmpdir(), "social-sefaria-pins-"));
  process.env.SEFARIA_API_ORIGIN = sefaria.origin;
  Object.assign(process.env, {
    ASSETS_SOURCE: "sefaria",
    SEFARIA_ASSETS_GRANT_SECRET: GRANT_SECRET,
    ASSET_CONTENT_SECRET: SOCIAL_SECRET,
    ASSET_CONTENT_ORIGIN: "http://social.test",
    ...env,
  });
  const h = await (await import("../../test/integration/harness")).harness(getRouter());
  const { resetConfig } = await import("~/server/config");
  const { resetSefariaAssets } = await import("~/server/services/sefaria-assets");
  sefaria.failAssets(null);
  for (const id of [A, B, P]) sefaria.removeAsset(id);
  sefaria.setAsset(fakeAsset(A, [A1, A2]));
  sefaria.setAsset(fakeAsset(P, [P1], { visibility: "private" }));
  resetSefariaAssets();
  sefaria.assetRequests.length = 0;
  const u = await h.token(U, { name: "Rav U" });
  const v = await h.token(V, { name: "Rav V" });
  const create = async (token = u, title = "S") =>
    shiurOf(await h.call("POST", "/api/v1/shiurim", { token, body: { title } })).id;
  const S = await create();
  const pin = (body: Record<string, unknown>, shiurId = S, token = u) =>
    h.call("POST", `/api/v1/shiurim/${shiurId}/assets`, { token, body });
  const unpin = (assetId: string, shiurId = S, token = u) =>
    h.call("DELETE", `/api/v1/shiurim/${shiurId}/assets/${assetId}`, { token });
  /** S as anyone reads it, Sefaria asked again. */
  const read = async (shiurId = S) => {
    resetSefariaAssets();
    return h.call("GET", `/api/v1/shiurim/${shiurId}`);
  };
  const source = (value: "social" | "sefaria") => {
    process.env.ASSETS_SOURCE = value;
    resetConfig();
  };
  const pins = () =>
    h.sql("select shiur_id, asset_id, version_id, title, description, refs from shiur_assets order by asset_id, shiur_id");
  return { h, u, v, S, create, pin, unpin, read, source, pins };
}

const versionsOf = (s: Shiur) => s.assets.map((a) => [a.assetId, a.versionId, a.n]);
/** The base64url HMAC-SHA256 of a text, by WebCrypto: not the code under test. */
async function hmac(secret: string, text: string): Promise<string> {
  const bytes = (s: string) => new TextEncoder().encode(s);
  const key = await crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(text)));
  return btoa(String.fromCharCode(...mac))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
/** Sefaria's half, written apart: whether its content host would open this address, and for which shiur and version. */
async function opens(address: string, secret: string, nowS: number, want: { shiur: string; version: string }) {
  const [version, word, grant, ...more] = new URL(address).pathname.split("/").slice(1);
  const [shiur, exp, mac, ...rest] = (grant ?? "").split(".");
  const signed = mac === (await hmac(secret, `shiur:${want.shiur}:${want.version}:${exp}`));
  const named = version === want.version && shiur === want.shiur && word === "shiur";
  return signed && named && Number(exp) > nowS && more.length + rest.length === 0;
}

describe("spec 114: pinning an asset that Sefaria stores", () => {
  // @ac 114/AC-001
  it("pins another person's unlisted asset at its current version, or at the one named, once", async () => {
    const { h, S, pin, read, pins } = await load();
    const r = await pin({ assetId: A });
    expect(r.status).toBe(200);
    expect(versionsOf(shiurOf(r))).toEqual([[A, A2, 2]]);
    expect(shiurOf(r).assets[0]).toMatchObject({
      title: "The Seven Days",
      description: "A scrolling story of creation.",
      refs: ["Genesis 1:1-5"],
      firstRef: "Genesis 1:1-5",
      position: 0,
      contentUrl: `https://assets.example/${A2}`,
    });
    expect(shiurOf(r)).not.toHaveProperty("unavailableAssets");
    expect(shiurOf(await read())).toMatchObject({ assets: [{ assetId: A, versionId: A2, title: "The Seven Days" }] });
    expect(await pins()).toEqual([
      {
        shiur_id: S,
        asset_id: A,
        version_id: A2,
        title: "The Seven Days",
        description: "A scrolling story of creation.",
        refs: ["Genesis 1:1-5"],
      },
    ]);

    expect(versionsOf(shiurOf(await pin({ assetId: A, versionId: A1.toUpperCase() })))).toEqual([[A, A1, 1]]);
    expect(versionsOf(shiurOf(await read()))).toEqual([[A, A1, 1]]);
    expect(await h.sql("select count(*)::int as n from shiur_assets")).toEqual([{ n: 1 }]);
  });

  // @ac 114/AC-001
  it("does not give an older version the refs of the current one, and a moved pin keeps nothing of the version it left", async () => {
    const { pin, read, pins } = await load();
    expect((await pin({ assetId: A })).status).toBe(200);
    const older = shiurOf(await pin({ assetId: A, versionId: A1 })).assets.map((a) => [a.versionId, a.refs, a.firstRef]);
    expect(older).toEqual([[A1, [], ""]]);
    expect(await pins()).toMatchObject([{ version_id: A1, title: "The Seven Days", refs: null }]);

    sefaria.setAsset(fakeAsset(A, [A1, A2, A3], { title: "Three", description: "" }));
    expect(shiurOf(await pin({ assetId: A })).assets).toMatchObject([{ versionId: A3, title: "Three", description: "" }]);
    expect(shiurOf(await read()).assets).toMatchObject([{ versionId: A3, n: 3, refs: ["Genesis 1:1-5"] }]);
  });

  // @ac 114/AC-001
  it("refuses a private, unknown or taken-down asset and another asset's version with the same 404, and pins nothing", async () => {
    const { pin, read, pins } = await load();
    sefaria.setAsset(fakeAsset(B, [B1]));
    expect((await pin({ assetId: B })).status).toBe(200);
    sefaria.setAsset(fakeAsset(B, [B1], { hidden: true }));
    sefaria.setAsset(fakeAsset(uuid(4), [], { currentVersionId: null }));
    const before = await pins();
    const refused = [
      await pin({ assetId: P }),
      await pin({ assetId: P, versionId: P1 }),
      await pin({ assetId: uuid(99) }),
      await pin({ assetId: B }),
      await pin({ assetId: A, versionId: B1 }),
      await pin({ assetId: A, versionId: uuid(98) }),
      await pin({ assetId: uuid(4) }),
    ];
    expect(refused.map(code)).toEqual(Array(7).fill("404 asset.not_found"));
    expect(new Set(refused.map((r) => JSON.stringify(r.json))).size).toBe(1);
    expect(await pins()).toEqual(before);
    expect(shiurOf(await read()).assets).toEqual([]);
  });

  // @ac 114/AC-001
  it("asks Sefaria anew for each pin, and not at all for a shiur that is not the caller's", async () => {
    const { v, S, pin, pins } = await load();
    expect((await pin({ assetId: A })).status).toBe(200);
    expect(sefaria.assetRequests).toHaveLength(1);
    expect([code(await pin({ assetId: A }, S, v)), code(await pin({ assetId: A }, uuid(97)))]).toEqual([
      "404 shiur.not_found",
      "404 shiur.not_found",
    ]);
    expect(sefaria.assetRequests).toHaveLength(1);
    sefaria.setAsset(fakeAsset(A, [A1, A2], { visibility: "private" }));
    expect(code(await pin({ assetId: A })), "the kept answer is not used").toBe("404 asset.not_found");
    expect(await pins()).toHaveLength(1);
  });

  // @ac 114/AC-001
  it("does not pin an asset that Social's staff have taken down", async () => {
    const { h, u, pin, source, pins } = await load();
    source("social");
    const saved = (await h.call("POST", "/api/v1/claude-assets", { token: u, body: { html: assetHtml(["Genesis 1:1"]) } }))
      .json as Saved;
    source("sefaria");
    sefaria.setAsset(fakeAsset(saved.asset.id, [saved.version.id]));
    expect(shiurOf(await pin({ assetId: saved.asset.id })).assets).toMatchObject([
      { contentUrl: `https://assets.example/${saved.version.id}` },
    ]);
    await h.sql("delete from shiur_assets");
    await h.sql("update assets set hidden = true");
    expect(code(await pin({ assetId: saved.asset.id }))).toBe("404 asset.not_found");
    expect(await pins()).toEqual([]);
  });

  // @ac 114/AC-002
  it("keeps answering the pinned version, with its own title, description and refs, until the owner moves the pin", async () => {
    const { pin, read } = await load();
    const pinned = await pin({ assetId: A });
    expect(pinned.status).toBe(200);
    expect(versionsOf(shiurOf(pinned))).toEqual([[A, A2, 2]]);
    const newer = fakeAsset(A, [A1, A2, A3], { title: "Renamed", description: "Rewritten." });
    sefaria.setAsset({ ...newer, manifest: { ...newer.manifest!, refs: [{ ref: "Exodus 1:1" }] } });
    const kept = {
      versionId: A2,
      n: 2,
      title: "The Seven Days",
      description: "A scrolling story of creation.",
      refs: ["Genesis 1:1-5"],
      contentUrl: `https://assets.example/${A2}`,
    };
    expect(shiurOf(await read()).assets).toMatchObject([kept]);
    // Naming the version it already has is not a move.
    expect(shiurOf(await pin({ assetId: A, versionId: A2 })).assets).toMatchObject([kept]);
    expect(shiurOf(await pin({ assetId: A })).assets).toMatchObject([
      { versionId: A3, n: 3, title: "Renamed", description: "Rewritten.", refs: ["Exodus 1:1"] },
    ]);
  });
});

describe("spec 114: an asset that cannot be opened", () => {
  // @ac 114/AC-003
  it("answers a deleted, taken-down or private asset, or a version that is gone, without a title or an address", async () => {
    const { pin, read } = await load();
    sefaria.setAsset(fakeAsset(B, [B1], { title: "Stays" }));
    expect((await pin({ assetId: A })).status).toBe(200);
    expect((await pin({ assetId: B })).status).toBe(200);
    const changes: Record<string, () => void> = {
      deleted: () => sefaria.removeAsset(A),
      "taken down": () => sefaria.setAsset(fakeAsset(A, [A1, A2], { hidden: true })),
      private: () => sefaria.setAsset(fakeAsset(A, [A1, A2], { visibility: "private" })),
      "marked private": () =>
        sefaria.failAssets({ kind: "reply", status: 200, body: fakeAsset(A, [A1, A2], { visibility: "private" }) }),
      "without the version": () => sefaria.setAsset(fakeAsset(A, [A1])),
    };
    for (const [name, change] of Object.entries(changes)) {
      change();
      const got = shiurOf(await read());
      sefaria.failAssets(null);
      expect(got.unavailableAssets?.[0], name).toEqual({
        assetId: A,
        versionId: A2,
        position: 0,
        reason: "gone",
        title: null,
      });
      expect(JSON.stringify(got), name).not.toMatch(new RegExp(`The Seven Days|${A2}/|/${A2}`));
    }
    const got = shiurOf(await read());
    expect([got.assets.map((a) => [a.title, a.position]), got.unavailableAssets?.length]).toEqual([[["Stays", 1]], 1]);
  });

  // @ac 114/AC-004
  it("answers the shiur with the kept title when Sefaria fails, and refuses a new pin with 503, storing nothing", async () => {
    const { S, create, pin, read, pins } = await load();
    expect((await pin({ assetId: A })).status).toBe(200);
    const other = await create();
    const before = await pins();
    const failures: Record<string, FakeAssetFailure> = {
      "no answer in time": { kind: "hang" },
      "an error status": ERROR_STATUS,
      "another shape": { kind: "reply", status: 200, body: { ...fakeAsset(A, [A1, A2]), title: 5 } },
    };
    for (const [name, failure] of Object.entries(failures)) {
      sefaria.failAssets(failure);
      const r = await read();
      expect([r.status, shiurOf(r).assets, shiurOf(r).unavailableAssets], name).toEqual([
        200,
        [],
        [{ assetId: A, versionId: A2, position: 0, reason: "source_unavailable", title: "The Seven Days" }],
      ]);
      expect(JSON.stringify(r.json), name).not.toContain("assets.example");
      expect([code(await pin({ assetId: A }, other)), code(await pin({ assetId: A, versionId: A1 }, S))], name).toEqual([
        "503 asset.source_unavailable",
        "503 asset.source_unavailable",
      ]);
      expect(await pins(), name).toEqual(before);
    }
  });

  // @ac 114/AC-003 114/AC-004
  it("answers only what the shiur page takes, to anyone and to the owner, from either source", async () => {
    const schemas = import.meta.glob<{ shiurSchema: ZodType }>("./features/shiur/shiur-schema.ts");
    expect(Object.keys(schemas), "the page's schema").toEqual(["./features/shiur/shiur-schema.ts"]);
    const { shiurSchema } = await schemas["./features/shiur/shiur-schema.ts"]!();
    const { h, u, create, pin, read, source } = await load();
    const taken = async (shiurId: string) => {
      const mine = (await h.call("GET", "/api/v1/shiurim", { token: u })).json as { shiurim: Shiur[] };
      const own = mine.shiurim.find((s) => s.id === shiurId);
      return [(await read(shiurId)).json, own].map((answer) => shiurSchema.safeParse(answer).error?.issues ?? "taken");
    };
    const BOTH = ["taken", "taken"];
    expect(await taken(await create(u, "Empty"))).toEqual(BOTH);

    // A recording with no title and no length, and a pin of an older version, which has no refs.
    const room = (await h.call("POST", "/api/v1/rooms", { token: u, body: { title: "Room" } })).json as { id: string };
    const [recording] = await h.sql<{ id: string }>(
      "insert into session_recordings (room_id, owner_user_id, title, status) values ($1, $2, null, 'ready') returning id",
      [room.id, U],
    );
    const made = await h.call("POST", "/api/v1/shiurim", { token: u, body: { title: "Full", recordingId: recording!.id } });
    const S = shiurOf(made).id;
    expect((await pin({ assetId: A, versionId: A1 }, S)).status).toBe(200);
    sefaria.setAsset(fakeAsset(B, [B1], { description: "" }));
    expect((await pin({ assetId: B }, S)).status).toBe(200);
    const answer = shiurOf(await read(S)) as unknown as { recordings: unknown[]; assets: { firstRef: string }[] };
    expect([answer.recordings, answer.assets.map((a) => a.firstRef)]).toMatchObject([
      [{ title: null, durationMs: null }],
      ["", "Genesis 1:1-5"],
    ]);
    expect(await taken(S)).toEqual(BOTH);
    sefaria.removeAsset(B);
    expect(await taken(S), "one is gone").toEqual(BOTH);
    sefaria.failAssets(ERROR_STATUS);
    expect(await taken(S), "Sefaria fails").toEqual(BOTH);
    source("social");
    expect(await taken(S), "Social is the source").toEqual(BOTH);
  });

  // @ac 114/AC-004
  it("counts an asset that Sefaria gives without an address as one it cannot give now", async () => {
    const { pin, read } = await load();
    expect((await pin({ assetId: A })).status).toBe(200);
    const asset = fakeAsset(A, [A1, A2]);
    sefaria.setAsset({ ...asset, versions: asset.versions.map((v) => ({ ...v, contentUrl: null })) });
    const got = shiurOf(await read());
    expect([got.assets, got.unavailableAssets]).toEqual([
      [],
      [{ assetId: A, versionId: A2, position: 0, reason: "source_unavailable", title: "The Seven Days" }],
    ]);
  });

  // @ac 114/AC-004
  it("unpins while Sefaria is down", async () => {
    const { pin, unpin, pins } = await load();
    expect((await pin({ assetId: A })).status).toBe(200);
    sefaria.failAssets(ERROR_STATUS);
    const r = await unpin(A);
    expect([r.status, shiurOf(r).assets, await pins()]).toEqual([200, [], []]);
    expect(code(await unpin(A))).toBe("404 asset.not_found");
  });
});

describe("spec 114: how Sefaria is asked", () => {
  // @ac 114/AC-004
  it("asks once for all the pins of the caller's own list, together", async () => {
    const { h, u, create, pin } = await load();
    sefaria.setAsset(fakeAsset(B, [B1]));
    const second = await create();
    const statuses = [await pin({ assetId: A }), await pin({ assetId: A }, second), await pin({ assetId: B }, second)];
    expect(statuses.map((r) => r.status)).toEqual([200, 200, 200]);
    const { resetSefariaAssets } = await import("~/server/services/sefaria-assets");
    resetSefariaAssets();
    sefaria.assetRequests.length = 0;
    // Nothing is answered until every asset has been asked for: asked one after another, the second never would be.
    let release = () => undefined as void;
    sefaria.failAssets({ kind: "hold", until: new Promise<void>((resolve) => (release = resolve)) });
    const answer = h.call("GET", "/api/v1/shiurim", { token: u });
    await expect.poll(() => sefaria.assetRequests.map((r) => r.id).sort(), { timeout: 2_500 }).toEqual([A, B]);
    release();
    const list = (await answer).json as { shiurim: Shiur[] };
    expect(list.shiurim.map(versionsOf)).toEqual([
      [
        [A, A2, 2],
        [B, B1, 1],
      ],
      [[A, A2, 2]],
    ]);
    expect(sefaria.assetRequests).toHaveLength(2);
  });

  // @ac 114/AC-004
  it("holds no database transaction open while Sefaria is asked", async () => {
    const { h, u, S, pin, unpin } = await load();
    sefaria.setAsset(fakeAsset(B, [B1]));
    expect((await pin({ assetId: B })).status).toBe(200);
    const { resetSefariaAssets } = await import("~/server/services/sefaria-assets");
    const calls: Record<string, () => Promise<Answer>> = {
      pin: () => pin({ assetId: A }),
      patch: () => h.call("PATCH", `/api/v1/shiurim/${S}`, { token: u, body: { title: "T" } }),
      unpin: () => unpin(A),
    };
    for (const [name, call] of Object.entries(calls)) {
      resetSefariaAssets();
      sefaria.assetRequests.length = 0;
      let release = () => undefined as void;
      sefaria.failAssets({ kind: "hold", until: new Promise<void>((resolve) => (release = resolve)) });
      const answer = call();
      await expect.poll(() => sefaria.assetRequests.length, { message: name }).toBeGreaterThan(0);
      const open = await h.sql(
        "select state from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'",
      );
      sefaria.failAssets(null);
      release();
      expect([name, open, (await answer).status]).toEqual([name, [], 200]);
    }
  });
});

describe("spec 114: pins made while Social stored the asset", () => {
  /** An asset of U's in Social's own tables with two versions, version 1 pinned in S before the switch. */
  async function before() {
    const x = await load({ ASSETS_SOURCE: "social" });
    const save = async (title: string, ref: string, assetId?: string) =>
      (
        await x.h.call("POST", "/api/v1/claude-assets", {
          token: x.u,
          body: { html: assetHtml([ref], { title, description: `About ${title}` }), ...(assetId ? { assetId } : {}) },
        })
      ).json as Saved;
    const one = await save("One", "Genesis 1:1");
    const two = await save("Two", "Genesis 2:2", one.asset.id);
    const id = one.asset.id;
    await x.pin({ assetId: id, versionId: one.version.id });
    const versions = [one.version.id, two.version.id];
    sefaria.setAsset(fakeAsset(id, versions, { title: "Two", description: "About Two" }));
    x.source("sefaria");
    return { ...x, id, versions };
  }
  const ONE = { n: 1, title: "One", description: "About One", refs: ["Genesis 1:1"], firstRef: "Genesis 1:1" };

  // @ac 114/AC-002
  it("answers them from Social's copy of the pinned version, at Sefaria's address", async () => {
    const { read, id, versions } = await before();
    expect(shiurOf(await read()).assets).toMatchObject([
      { assetId: id, versionId: versions[0], ...ONE, contentUrl: `https://assets.example/${versions[0]}` },
    ]);
  });

  // @ac 114/AC-004
  it("answers their title from Social's copy when Sefaria fails, and never that of an asset Social has hidden", async () => {
    const { h, read } = await before();
    sefaria.failAssets(ERROR_STATUS);
    expect(shiurOf(await read()).unavailableAssets).toMatchObject([{ reason: "source_unavailable", title: "One" }]);
    await h.sql("update assets set hidden = true");
    const failing = shiurOf(await read());
    sefaria.failAssets(null);
    const answering = shiurOf(await read());
    for (const got of [failing, answering]) {
      expect([got.assets, got.unavailableAssets]).toMatchObject([[], [{ reason: "gone", title: null }]]);
      expect(JSON.stringify(got)).not.toMatch(/One|Two|assets\.example/);
    }
  });

  // @ac 114/AC-001
  it("keeps an older version's own title and refs from Social's copy when it is pinned after the switch", async () => {
    const { h, pin, id, versions, pins } = await before();
    expect(shiurOf(await pin({ assetId: id })).assets).toMatchObject([
      { versionId: versions[1], title: "Two", contentUrl: `https://assets.example/${versions[1]}` },
    ]);
    expect(shiurOf(await pin({ assetId: id, versionId: versions[0] })).assets).toMatchObject([ONE]);
    expect(await pins()).toMatchObject([{ title: "One", refs: ["Genesis 1:1"] }]);
    expect(await h.sql("select count(*)::int as n from shiur_assets")).toEqual([{ n: 1 }]);
  });

  // @ac 114/AC-002
  it("still answers them when Social's copy is gone, naming no refs for an older version", async () => {
    const { h, read, id, versions } = await before();
    await h.sql("update assets set current_version_id = null");
    await h.sql("delete from asset_versions");
    expect(shiurOf(await read()).assets).toMatchObject([{ assetId: id, versionId: versions[0], n: 1, title: "Two", refs: [] }]);
  });
});

describe("spec 114: the grant for open network access", () => {
  // @ac 114/AC-010
  it("gives a pinned version's address with a grant naming the shiur and the version, good for 30 minutes", async () => {
    const { S, create, pin, read } = await load();
    expect((await pin({ assetId: A })).status).toBe(200);
    const nowS = Math.floor(Date.now() / 1000);
    const asset = shiurOf(await read()).assets[0]!;
    expect(asset.contentUrl).toBe(`https://assets.example/${A2}`);
    const address = asset.shiurUrl!;
    expect(address).toMatch(new RegExp(`^https://assets\\.example/${A2}/shiur/${S}\\.[1-9][0-9]{9}\\.[A-Za-z0-9_-]{43}$`));
    const exp = Number(address.split(".").at(-2));
    expect(exp - nowS).toBeGreaterThanOrEqual(30 * 60);
    expect(exp - nowS).toBeLessThanOrEqual(30 * 60 + 5);

    const want = { shiur: S, version: A2 };
    const elsewhere = address.replace(A2, A1);
    const otherShiur = await create();
    expect({
      "as given": await opens(address, GRANT_SECRET, nowS, want),
      "just before it expires": await opens(address, GRANT_SECRET, exp - 1, want),
      expired: await opens(address, GRANT_SECRET, exp, want),
      "another secret": await opens(address, SOCIAL_SECRET, nowS, want),
      "another version": await opens(elsewhere, GRANT_SECRET, nowS, { shiur: S, version: A1 }),
      "another shiur": await opens(address.replace(S, otherShiur), GRANT_SECRET, nowS, { shiur: otherShiur, version: A2 }),
      "a later end": await opens(address.replace(`.${exp}.`, `.${exp + 60}.`), GRANT_SECRET, nowS, want),
    }).toEqual({
      "as given": true,
      "just before it expires": true,
      expired: false,
      "another secret": false,
      "another version": false,
      "another shiur": false,
      "a later end": false,
    });
  });

  // @ac 114/AC-010
  it("gives the plain address alone without the secret, and never signs with Social's own", async () => {
    const { pin, read } = await load({ SEFARIA_ASSETS_GRANT_SECRET: "" });
    expect((await pin({ assetId: A })).status).toBe(200);
    const got = shiurOf(await read());
    expect(got.assets.map((a) => [a.contentUrl, a.shiurUrl])).toEqual([[`https://assets.example/${A2}`, null]]);
    expect(JSON.stringify(got)).not.toContain("/shiur/");
  });

  // @ac 114/AC-010
  it("gives a grant to nobody who may not read the shiur, and for no asset it does not pin", async () => {
    const { h, u, v, S, create, pin, unpin, read } = await load();
    sefaria.setAsset(fakeAsset(B, [B1]));
    expect((await pin({ assetId: A })).status).toBe(200);
    const theirs = await create(v, "Theirs");
    await pin({ assetId: B }, theirs, v);
    expect(JSON.stringify((await read()).json)).not.toContain(B1);
    const profile = (await h.call("GET", "/api/v1/profiles/me", { token: u })).json as { id: string };
    await h.call("PATCH", `/api/v1/shiurim/${S}`, { token: u, body: { visibility: "public" } });
    const listed = await h.call("GET", `/api/v1/profiles/${profile.id}/shiurim`);
    expect([listed.status, JSON.stringify(listed.json).includes(S), JSON.stringify(listed.json).includes(A2)]).toEqual([
      200,
      true,
      false,
    ]);

    await h.call("PATCH", `/api/v1/shiurim/${S}`, { token: u, body: { visibility: "private" } });
    const refused = [
      await read(),
      await h.call("GET", `/api/v1/shiurim/${S}`, { token: v }),
      await pin({ assetId: A }, S, v),
      await unpin(A, S, v),
    ];
    expect(refused.map((r) => [code(r), JSON.stringify(r.json).includes("assets.example")])).toEqual(
      Array(4).fill(["404 shiur.not_found", false]),
    );
    const others = await h.call("GET", "/api/v1/shiurim", { token: v });
    expect([JSON.stringify(others.json).includes(B1), JSON.stringify(others.json).includes(A2)]).toEqual([true, false]);
    expect(shiurOf(await unpin(A))).toMatchObject({ assets: [] });
  });

  // @ac 114/AC-010
  it("is not a grant for Social's own content host, nor is Social's one for Sefaria's", async () => {
    const { h, u, S, pin, source } = await load({ ASSETS_SOURCE: "social" });
    const saved = (await h.call("POST", "/api/v1/claude-assets", { token: u, body: { html: assetHtml(["Genesis 1:1"]) } }))
      .json as Saved;
    const social = shiurOf(await pin({ assetId: saved.asset.id })).assets[0]!.shiurUrl!;
    sefaria.setAsset(fakeAsset(saved.asset.id, [saved.version.id]));
    source("sefaria");
    const given = shiurOf(await h.call("GET", `/api/v1/shiurim/${S}`)).assets[0]!.shiurUrl!;
    expect(given).toMatch(new RegExp(`^https://assets\\.example/${saved.version.id}/shiur/${S}\\.`));
    const own = `/api/v1/claude-assets/content/${saved.version.id}/shiur/`;
    const grant = (address: string) => address.split("/shiur/")[1]!;
    expect((await h.call("GET", own + grant(social))).status, "Social's own grant, for its own copy").toBe(200);
    expect((await h.call("GET", own + grant(given))).status).toBe(404);
    const nowS = Math.floor(Date.now() / 1000);
    const carried = `https://assets.example/${saved.version.id}/shiur/${grant(social)}`;
    expect(await opens(carried, GRANT_SECRET, nowS, { shiur: S, version: saved.version.id })).toBe(false);
  });
});

describe("spec 114: content from outside Sefaria", () => {
  // @ac 114/AC-011
  it("marks a pinned version that names outside addresses, never answers them, and says nothing without a report", async () => {
    const { pin, read } = await load();
    const asset = fakeAsset(A, [A1, A2]);
    const reporting = (first: string[] | null | undefined, second: string[] | null | undefined): FakeAsset => ({
      ...asset,
      versions: [
        { ...asset.versions[0]!, outsideAddresses: first },
        { ...asset.versions[1]!, outsideAddresses: second },
      ],
    });
    sefaria.setAsset(reporting([], ["https://outside.example/lib.js"]));
    const r = await pin({ assetId: A });
    expect(r.status).toBe(200);
    expect(shiurOf(r).assets[0]?.outsideContent).toBe(true);
    const marked = shiurOf(await read());
    expect(marked.assets[0]?.outsideContent).toBe(true);
    expect(JSON.stringify(marked)).not.toContain("outside.example");
    // None, null, no field, and a report about another version only.
    for (const [first, second] of [
      [[], []],
      [null, null],
      [undefined, undefined],
      [["https://outside.example"], []],
    ] as const) {
      sefaria.setAsset(reporting(first && [...first], second && [...second]));
      const got = shiurOf(await read()).assets;
      expect(got).toHaveLength(1);
      expect(got[0]).not.toHaveProperty("outsideContent");
    }
  });
});

describe("spec 114: what unpins an asset, and Social as the source", () => {
  /** U's asset saved in Social and published, pinned in U's and V's shiurim; V's own asset pinned in V's. */
  async function social() {
    const x = await load({ ASSETS_SOURCE: "social" });
    const { h, u, v } = x;
    const save = async (token: string, title: string) =>
      (await h.call("POST", "/api/v1/claude-assets", { token, body: { html: assetHtml(["Genesis 1:1"], { title }) } }))
        .json as Saved;
    const mine = (await save(u, "Mine")).asset.id;
    const theirs = (await save(v, "Theirs")).asset.id;
    await h.sql("update profiles set verified = true");
    await h.call("POST", `/api/v1/claude-assets/${mine}/publish`, { token: u, body: {} });
    const T = await x.create(v, "T");
    const statuses = [
      await x.pin({ assetId: mine }),
      await x.pin({ assetId: mine }, T, v),
      await x.pin({ assetId: theirs }, T, v),
    ];
    expect(statuses.map((r) => r.status)).toEqual([200, 200, 200]);
    const left = async () => (await h.sql("select shiur_id, asset_id from shiur_assets")).map((r) => [r.shiur_id, r.asset_id]);
    return { ...x, mine, theirs, T, left };
  }

  it("unpins an asset everywhere when its author deletes it, and nothing when somebody else tries", async () => {
    const { h, u, v, mine, theirs, T, left, read } = await social();
    expect(code(await h.call("DELETE", `/api/v1/claude-assets/${mine}`, { token: v }))).toBe("404 asset.not_found");
    expect(await left()).toHaveLength(3);
    expect((await h.call("DELETE", `/api/v1/claude-assets/${mine}`, { token: u })).status).toBe(204);
    expect(await left()).toEqual([[T, theirs]]);
    expect(shiurOf(await read(T)).assets.map((a) => a.title)).toEqual(["Theirs"]);
  });

  it("unpins a deleted user's assets from other people's shiurim", async () => {
    const { h, theirs, T, left } = await social();
    const event = { event: "user.deleted", id: "evt-unpin", occurred_at: "2026-01-02T03:04:05Z", user_id: U };
    expect((await h.webhook(JSON.stringify(event))).status).toBe(200);
    expect(await left()).toEqual([[T, theirs]]);
  });

  it("does not leave a pin behind when an asset is deleted while it is being pinned", async () => {
    const { h, u, mine, T, unpin, v, pin, left, theirs } = await social();
    await unpin(mine, T, v);
    const client = await h.pool.connect();
    try {
      await client.query("begin");
      await client.query("select id from assets where id = $1 for update", [mine]);
      const answers = Promise.all([
        pin({ assetId: mine }, T, v),
        h.call("DELETE", `/api/v1/claude-assets/${mine}`, { token: u }),
      ]);
      const waiting = () =>
        h
          .sql("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")
          .then((rows) => rows.length);
      await expect.poll(waiting).toBe(2);
      await client.query("commit");
      const [pinned, deleted] = await answers;
      expect([200, 404]).toContain(pinned.status);
      expect(deleted.status).toBe(204);
    } finally {
      await client.query("rollback"); // nothing to undo once committed
      client.release();
    }
    expect(await left()).toEqual([[T, theirs]]);
  });

  it("pins nothing of an asset whose author is deleted, or that staff hide, while Sefaria is being asked", async () => {
    const { h, u, v, T, theirs, pin, source, left } = await social();
    const save = async (title: string) =>
      (await h.call("POST", "/api/v1/claude-assets", { token: u, body: { html: assetHtml(["Genesis 1:1"], { title }) } }))
        .json as Saved;
    const [first, second] = [await save("First"), await save("Second")];
    source("sefaria");
    for (const { asset, version } of [first, second]) sefaria.setAsset(fakeAsset(asset.id, [version.id]));
    const event = { event: "user.deleted", id: "evt-pin-race", occurred_at: "2026-01-02T03:04:05Z", user_id: U };
    const meanwhile = [
      { id: first.asset.id, change: () => h.sql("update assets set hidden = true where id = $1", [first.asset.id]) },
      { id: second.asset.id, change: () => h.webhook(JSON.stringify(event)) },
    ];
    const refused: string[] = [];
    for (const { id, change } of meanwhile) {
      sefaria.assetRequests.length = 0;
      let release = () => undefined as void;
      sefaria.failAssets({ kind: "hold", until: new Promise<void>((resolve) => (release = resolve)) });
      const answer = pin({ assetId: id }, T, v);
      await expect.poll(() => sefaria.assetRequests.length, { timeout: 2_500 }).toBe(1);
      await change();
      sefaria.failAssets(null);
      release();
      refused.push(code(await answer));
    }
    expect(refused).toEqual(["404 asset.not_found", "404 asset.not_found"]);
    expect(await left()).toEqual([[T, theirs]]);
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("answers as before while Social is the source: no request to Sefaria, no new field, and no pin of Sefaria's shown", async () => {
    const { h, S, pin, read, source, mine } = await social();
    sefaria.assetRequests.length = 0;
    expect(code(await pin({ assetId: A }))).toBe("404 asset.not_found");
    const got = shiurOf(await read());
    expect(Object.keys(got).sort()).toEqual([
      "assets",
      "createdAt",
      "id",
      "owner",
      "recordings",
      "title",
      "updatedAt",
      "visibility",
    ]);
    expect(Object.keys(got.assets[0]!).sort()).toEqual([
      "assetId",
      "contentUrl",
      "description",
      "firstRef",
      "n",
      "position",
      "refs",
      "shiurUrl",
      "title",
      "versionId",
    ]);
    expect(sefaria.assetRequests).toEqual([]);

    // Switched to Sefaria and back: the pin moved meanwhile is Social's again, with nothing kept of Sefaria's.
    sefaria.setAsset(fakeAsset(mine, [got.assets[0]!.versionId], { title: "Sefaria's" }));
    source("sefaria");
    expect(shiurOf(await pin({ assetId: mine })).assets).toMatchObject([{ title: "Sefaria's" }]);
    expect((await pin({ assetId: A })).status).toBe(200);
    source("social");
    expect(shiurOf(await read()).assets.map((a) => a.title)).toEqual(["Mine"]);
    await pin({ assetId: mine });
    expect(await h.sql("select title, refs from shiur_assets where shiur_id = $1 and asset_id = $2", [S, mine])).toEqual([
      { title: null, refs: null },
    ]);
  });
});
