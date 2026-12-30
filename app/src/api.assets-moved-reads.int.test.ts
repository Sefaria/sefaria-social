// Acceptance tests for spec 114 T-007 (Social's own reads of an asset ask Sefaria first, note 11 of the spec), L2: real Postgres
// through the route tree, Sefaria faked by its HTTP surface. The four reads: the asset, its file, its file at a shiur's grant
// address, and the list on a ref.
// @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getRouter } from "~/router";
import { assetHtml, fakeAsset, startFakeSefaria, type FakeAsset, type FakeSefaria } from "../../test/integration/fake-sefaria";

type Saved = { asset: { id: string }; version: { id: string } };
type Listed = { ref: string; assets: { id: string; title: string }[] };
type Answer = { status: number; body: unknown; headers: Record<string, string | null> };

const ASSETS = "/api/v1/claude-assets";
const U = 971001;
const ENV = ["ASSETS_SOURCE", "ASSET_DAILY_LIMIT", "ASSET_CONTENT_ORIGIN", "ASSET_CONTENT_SECRET"] as const;
const HEADERS = ["content-type", "content-security-policy", "cache-control", "x-content-type-options", "referrer-policy"];

let sefaria: FakeSefaria;
beforeEach(async () => {
  sefaria = await startFakeSefaria();
});
afterEach(async () => {
  await sefaria.close();
  for (const k of ENV) delete process.env[k];
});

/** A verified author's published assets on Genesis 1:1, the first one published last and pinned in a shiur. Social is the source. */
async function load(count = 1) {
  process.env.ASSET_STORE_DIR = mkdtempSync(path.join(tmpdir(), "social-assets-reads-"));
  process.env.SEFARIA_API_ORIGIN = sefaria.origin;
  Object.assign(process.env, {
    ASSETS_SOURCE: "social",
    ASSET_DAILY_LIMIT: "100",
    ASSET_CONTENT_ORIGIN: "http://social.test",
    ASSET_CONTENT_SECRET: "integration-test-asset-content-secret",
  });
  const h = await (await import("../../test/integration/harness")).harness(getRouter());
  const { resetConfig } = await import("~/server/config");
  const { resetSefariaAssets } = await import("~/server/services/sefaria-assets");
  const token = await h.token(U, { name: "Rav U" });
  expect((await h.call("GET", "/api/v1/profiles/me", { token })).status).toBe(200);
  await h.sql("update profiles set verified = true where user_id = $1", [U]);
  const saved: Saved[] = [];
  for (let i = 0; i < count; i++) {
    const body = { html: assetHtml(["Genesis 1:1"], { title: `Asset ${i}` }) };
    const one = (await h.call("POST", ASSETS, { token, body })).json as Saved;
    expect((await h.call("POST", `${ASSETS}/${one.asset.id}/publish`, { token, body: {} })).status).toBe(200);
    await h.sql("update assets set published_at = timestamptz '2026-01-02' - $2 * interval '1 minute' where id = $1", [
      one.asset.id,
      i,
    ]);
    saved.push(one);
  }
  const { asset, version } = saved[0]!;
  const shiur = (await h.call("POST", "/api/v1/shiurim", { token, body: { title: "S" } })).json as { id: string };
  const pinned = (await h.call("POST", `/api/v1/shiurim/${shiur.id}/assets`, { token, body: { assetId: asset.id } })).json as {
    assets: { shiurUrl: string }[];
  };
  const get = async (address: string): Promise<Answer> => {
    const r = await h.call("GET", address);
    const body = r.status === 200 && r.json === null ? new TextDecoder().decode(r.bytes) : r.json;
    return { status: r.status, body, headers: Object.fromEntries(HEADERS.map((name) => [name, r.headers.get(name)])) };
  };
  const list = () => get(`${ASSETS}/ref/Genesis%201%3A1`);
  const read = {
    asset: () => get(`${ASSETS}/${asset.id}`),
    file: () => get(`${ASSETS}/content/${version.id}`),
    "file at a grant address": () => get(new URL(pinned.assets[0]!.shiurUrl).pathname),
    "ref list": list,
  };
  /** Every read, one after another, with nothing remembered of Sefaria's answers, and whom it asked Sefaria about. */
  const reads = async () => {
    const answers: Record<string, Answer> = {};
    const asked: Record<string, string[]> = {};
    for (const [name, one] of Object.entries(read)) {
      resetSefariaAssets();
      sefaria.assetRequests.length = 0;
      answers[name] = await one();
      asked[name] = sefaria.assetRequests.map((r) => r.id);
    }
    return { answers, asked };
  };
  const source = (value?: "social" | "sefaria") => {
    delete process.env.ASSETS_SOURCE;
    Object.assign(process.env, value && { ASSETS_SOURCE: value });
    resetConfig();
    resetSefariaAssets();
    sefaria.assetRequests.length = 0;
    sefaria.assetRequestsAtOnce = 0;
  };
  /** The asset as Sefaria has it after the copy, with the same ids. */
  const copy = (s: Saved, over: Partial<FakeAsset> = {}) =>
    fakeAsset(s.asset.id, [s.version.id], { visibility: "public", ...over });
  for (const s of saved) sefaria.setAsset(copy(s));
  return { h, saved, first: saved[0]!, read, reads, list, source, copy };
}

const outcome = (a: Answer) => `${a.status} ${(a.body as { error?: { code: string } }).error?.code ?? ""}`.trim();
const outcomes = (answers: Record<string, Answer>) =>
  Object.fromEntries(Object.entries(answers).map(([name, a]) => [name, outcome(a)]));
const listed = (a: Answer) => (a.body as Listed).assets.map((x) => x.id);

const CLOSED = {
  asset: "404 asset.not_found",
  file: "404 asset.not_found",
  "file at a grant address": "404 asset.not_found",
  "ref list": "200",
};
const NOTHING_LISTED = { ref: "Genesis 1:1", assets: [] };

describe("spec 114: Social's own reads ask Sefaria first", () => {
  // @ac 114/AC-003
  it("gives an asset that Sefaria gives as before, from Social's own copy, and asks once for each read", async () => {
    const { first, reads, source } = await load();
    const before = await reads();
    expect(outcomes(before.answers)).toEqual({
      asset: "200",
      file: "200",
      "file at a grant address": "200",
      "ref list": "200",
    });
    expect(listed(before.answers["ref list"]!)).toEqual([first.asset.id]);
    source("sefaria");
    const after = await reads();
    expect(after.answers).toEqual(before.answers);
    const id = first.asset.id;
    expect(after.asked).toEqual({ asset: [id], file: [id], "file at a grant address": [id], "ref list": [id] });
  });

  // @ac 114/AC-003
  it("does not give an asset that Sefaria has no longer, or that is private or hidden there", async () => {
    const { first, reads, source, copy } = await load();
    source("sefaria");
    const [isPrivate, isHidden] = [copy(first, { visibility: "private" }), copy(first, { hidden: true })];
    // To a stranger Sefaria answers all of these with 404; an answer that says it is private or hidden counts the same.
    const changes: Record<string, () => void> = {
      deleted: () => sefaria.removeAsset(first.asset.id),
      private: () => sefaria.setAsset(isPrivate),
      hidden: () => sefaria.setAsset(isHidden),
      "marked private": () => sefaria.failAssets({ kind: "reply", status: 200, body: isPrivate }),
      "marked hidden": () => sefaria.failAssets({ kind: "reply", status: 200, body: isHidden }),
    };
    for (const [name, change] of Object.entries(changes)) {
      sefaria.setAsset(copy(first));
      change();
      const { answers } = await reads();
      expect(outcomes(answers), name).toEqual(CLOSED);
      expect(answers["ref list"]!.body, name).toEqual(NOTHING_LISTED);
    }
  });

  // @ac 114/AC-004
  it("does not give an asset when Sefaria gives no usable answer", async () => {
    const { reads, source } = await load();
    source("sefaria");
    const failures: Record<string, () => unknown> = {
      "an error status": () => sefaria.failAssets({ kind: "reply", status: 500, body: "boom" }),
      "a 404 that is not about the asset": () => sefaria.failAssets({ kind: "reply", status: 404, body: "no such route" }),
      "an answer of another shape": () => sefaria.failAssets({ kind: "reply", status: 200, body: { nope: true } }),
      "a server that cannot be reached": () => sefaria.close(),
    };
    for (const [name, fail] of Object.entries(failures)) {
      await fail();
      const { answers } = await reads();
      expect(outcomes(answers), name).toEqual(CLOSED);
      expect(answers["ref list"]!.body, name).toEqual(NOTHING_LISTED);
    }
  });

  // @ac 114/AC-004
  it("does not give an asset when Sefaria does not answer in time", async () => {
    const { read, source } = await load();
    source("sefaria");
    sefaria.failAssets({ kind: "hang" });
    // Together, so that the test waits for the time limit once.
    const answers = await Promise.all(Object.entries(read).map(async ([name, one]) => [name, await one()] as const));
    expect(outcomes(Object.fromEntries(answers))).toEqual(CLOSED);
    expect(answers.at(-1)![1].body).toEqual(NOTHING_LISTED);
    expect(sefaria.assetRequests).toHaveLength(4);
  });

  // @ac 114/AC-003
  // @ac 114/AC-004
  it("leaves only the assets Sefaria does not give out of a ref's list, in order, asking for all of them together", async () => {
    const { saved, list, source, copy } = await load(6);
    const before = await list();
    expect(listed(before)).toEqual(saved.map((s) => s.asset.id));
    source("sefaria");
    sefaria.removeAsset(saved[1]!.asset.id);
    sefaria.setAsset(copy(saved[2]!, { visibility: "private" }));
    sefaria.setAsset(copy(saved[4]!, { title: "" })); // not an answer Social can use
    const after = await list();
    const kept = [0, 3, 5].map((i) => (before.body as Listed).assets[i]);
    expect(after).toEqual({ ...before, body: { ref: "Genesis 1:1", assets: kept } });
    expect(sefaria.assetRequests.map((r) => r.id).sort()).toEqual(saved.map((s) => s.asset.id).sort());
    expect(sefaria.assetRequestsAtOnce).toBe(6);
  });

  // @ac 114/AC-003
  it("asks about the 50 newest assets on a ref and no more, and does not fill the place of one left out", async () => {
    const { saved, list, source } = await load(52);
    source("sefaria");
    sefaria.removeAsset(saved[0]!.asset.id);
    const ids = saved.map((s) => s.asset.id);
    expect(listed(await list())).toEqual(ids.slice(1, 50));
    expect(sefaria.assetRequests.map((r) => r.id).sort()).toEqual(ids.slice(0, 50).sort());
  }, 60_000);

  // Not criteria's proofs: these held before.
  it("does not ask about an asset that Social's staff took down, or that Social does not have", async () => {
    const { h, first, reads, source } = await load();
    source("sefaria");
    await h.sql("update assets set hidden = true where id = $1", [first.asset.id]);
    const { answers, asked } = await reads();
    expect(outcomes(answers)).toEqual(CLOSED);
    expect(answers["ref list"]!.body).toEqual(NOTHING_LISTED);
    const unknown = "3e9b8c4a-5e3f-4a71-8cbd-000000000099";
    expect([
      (await h.call("GET", `${ASSETS}/${unknown}`)).status,
      (await h.call("GET", `${ASSETS}/content/${unknown}`)).status,
    ]).toEqual([404, 404]);
    expect([asked, sefaria.assetRequests]).toEqual([{ asset: [], file: [], "file at a grant address": [], "ref list": [] }, []]);
  });

  it.each([undefined, "social"] as const)("reads as before and asks Sefaria nothing with ASSETS_SOURCE %s", async (value) => {
    const { first, reads, source } = await load();
    source(value);
    sefaria.removeAsset(first.asset.id);
    const { answers, asked } = await reads();
    expect(outcomes(answers)).toEqual({ asset: "200", file: "200", "file at a grant address": "200", "ref list": "200" });
    expect(listed(answers["ref list"]!)).toEqual([first.asset.id]);
    expect(asked).toEqual({ asset: [], file: [], "file at a grant address": [], "ref list": [] });
  });
});
