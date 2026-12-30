// Acceptance tests for spec 114 T-005 (Social's own asset writes are closed, and a profile points to Voices), L2: real Postgres
// through the route tree, Sefaria faked by its HTTP surface.
// @feature FEED-082 Posts and profiles use the assets Sefaria stores
import { mkdtempSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRouter } from "~/router";
import type { EndpointSpec } from "~/server/http/endpoint";
import { assetHtml, fakeAsset, startFakeSefaria, type FakeSefaria } from "../../test/integration/fake-sefaria";

type Saved = { asset: { id: string }; version: { id: string } };
type Answer = { status: number; json: unknown };
type ProfileAnswer = { assets: unknown[]; voices?: { profileUrl: string | null; ownProfileUrl: string } };

const ASSETS = "/api/v1/claude-assets";
const U = 968001;
const V = 968002;
const UNKNOWN = "3e9b8c4a-5e3f-4a71-8cbd-000000000099";
const ENV = ["ASSETS_SOURCE", "VOICES_ORIGIN", "ASSET_DAILY_LIMIT", "ASSET_CONTENT_ORIGIN"] as const;
const OWN = "https://voices.example/profile?tab=assets";

const code = (r: Answer) => `${r.status} ${(r.json as { error?: { code: string } } | null)?.error?.code ?? ""}`.trim();

let sefaria: FakeSefaria;
beforeEach(async () => {
  sefaria = await startFakeSefaria();
});
afterEach(async () => {
  await sefaria.close();
  for (const k of ENV) delete process.env[k];
});

/** U with two assets saved in Social, the first published with a second version, and V with one; then Sefaria is the source. */
async function load() {
  const dir = mkdtempSync(path.join(tmpdir(), "social-assets-moved-"));
  process.env.ASSET_STORE_DIR = dir;
  process.env.SEFARIA_API_ORIGIN = sefaria.origin;
  Object.assign(process.env, {
    ASSETS_SOURCE: "social",
    VOICES_ORIGIN: "https://voices.example",
    ASSET_DAILY_LIMIT: "3",
    ASSET_CONTENT_ORIGIN: "http://social.test",
  });
  const h = await (await import("../../test/integration/harness")).harness(getRouter());
  const { resetConfig } = await import("~/server/config");
  const { resetSefariaAssets } = await import("~/server/services/sefaria-assets");
  resetSefariaAssets();
  const u = await h.token(U, { name: "Rav U" });
  const v = await h.token(V, { name: "Rav V" });
  const me = async (token: string) => ((await h.call("GET", "/api/v1/profiles/me", { token })).json as { id: string }).id;
  const [uProfile, vProfile] = [await me(u), await me(v)];
  const save = async (token: string, title: string, more: Record<string, unknown> = {}) =>
    (await h.call("POST", ASSETS, { token, body: { html: assetHtml(["Genesis 1:1"], { title }), ...more } })).json as Saved;
  const first = await save(u, "First");
  await save(u, "First again", { assetId: first.asset.id });
  const second = await save(u, "Second");
  const others = await save(v, "V's own");
  await h.sql("update profiles set verified = true where user_id = $1", [U]);
  expect((await h.call("POST", `${ASSETS}/${first.asset.id}/publish`, { token: u, body: {} })).status).toBe(200);
  const source = (value: "social" | "sefaria") => {
    process.env.ASSETS_SOURCE = value;
    resetConfig();
  };
  source("sefaria");
  sefaria.requests.length = 0;
  h.logs.length = 0;
  /** Every row of every table, and every stored file. */
  const everything = async () => {
    const tables = await h.sql<{ t: string }>(
      "select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1",
    );
    const rows: Record<string, unknown> = {};
    for (const { t } of tables)
      rows[t] = (await h.sql<{ row: unknown }>(`select to_jsonb(x) as row from "${t}" x order by to_jsonb(x)::text`)).map(
        (r) => r.row,
      );
    return { rows, files: (await readdir(dir, { recursive: true })).sort() };
  };
  const profileAssets = async (profileId: string) => {
    const r = await h.call("GET", `/api/v1/profiles/${profileId}/claude-assets`);
    return { status: r.status, json: r.json as ProfileAnswer };
  };
  return { h, u, v, uProfile, vProfile, first, second, others, source, everything, profileAssets };
}

describe("spec 114: Social's own asset writes are closed", () => {
  // @ac 114/AC-006
  it("refuses every write with 410 and names the Voices profile, reading, asking, fetching and changing nothing", async () => {
    const { h, u, first, second, everything } = await load();
    const { setImportFetcher } = await import("~/server/services/asset-import");
    const fetcher = vi.fn(async () => ({ ok: true as const, html: assetHtml(["Genesis 1:2"]) }));
    setImportFetcher(fetcher);
    const mcp = await h.token(U, { name: "Via Claude", via: "mcp" });
    const before = await everything();
    expect(before.files.filter((f) => f.endsWith(".html"))).toHaveLength(4);
    const html = assetHtml(["Genesis 1:3"]);
    const [one, two] = [`${ASSETS}/${first.asset.id}`, `${ASSETS}/${second.asset.id}`];
    const writes: Record<string, () => Promise<Answer>> = {
      save: () => h.call("POST", ASSETS, { token: u, body: { html } }),
      "a new version": () => h.call("POST", ASSETS, { token: u, body: { html, assetId: first.asset.id } }),
      "a dry run": () => h.call("POST", ASSETS, { token: u, body: { html, dryRun: true } }),
      "save through the MCP": () => h.call("POST", ASSETS, { token: mcp, body: { html } }),
      import: () => h.call("POST", `${ASSETS}/import`, { token: u, body: { url: "https://pages.example/a.html" } }),
      "import of a refused address": () => h.call("POST", `${ASSETS}/import`, { token: u, body: { url: "http://10.0.0.1" } }),
      "import through the MCP": () =>
        h.call("POST", `${ASSETS}/import`, { token: mcp, body: { url: "https://pages.example/a.html" } }),
      publish: () => h.call("POST", `${two}/publish`, { token: u, body: {} }),
      unpublish: () => h.call("POST", `${one}/unpublish`, { token: u }),
      delete: () => h.call("DELETE", one, { token: u }),
      // Nothing of the call is read: not its body, nor whether the asset exists.
      "a body that is not JSON": () => h.call("POST", ASSETS, { token: u, rawBody: "{" }),
      "a body over the limit": () =>
        h.call("POST", `${ASSETS}/import`, { token: u, rawBody: "{}", headers: { "content-length": "99999999" } }),
      "delete of an unknown asset": () => h.call("DELETE", `${ASSETS}/${UNKNOWN}`, { token: u }),
      "delete of what is no id": () => h.call("DELETE", `${ASSETS}/none`, { token: u }),
    };
    try {
      for (const [name, write] of Object.entries(writes)) {
        const r = await write();
        expect(code(r), name).toBe("410 asset.moved");
        expect((r.json as { error: { message: string } }).error.message, name).toBe(
          "Assets are now kept in Sefaria. Save and manage them on your Voices profile.",
        );
      }
    } finally {
      setImportFetcher(null);
    }
    expect(await everything()).toEqual(before);
    expect([fetcher.mock.calls, sefaria.requests, sefaria.assetRequests, sefaria.userRequests]).toEqual([[], [], [], []]);
  });

  // @ac 114/AC-006
  it("closes every endpoint of Social's assets that writes, whatever is added later", async () => {
    const { h, u } = await load();
    const { ENDPOINTS } = await import("./server/api/contracts");
    const all: readonly EndpointSpec[] = ENDPOINTS;
    const writes = all.filter((e) => e.path.startsWith(ASSETS) && e.method !== "GET");
    const answers: string[] = [];
    for (const e of writes)
      answers.push(
        `${e.operationId} ${code(await h.call(e.method, e.path.replace("{assetId}", UNKNOWN), { token: u }))} ${e.errors?.includes(410)}`,
      );
    expect(answers).toEqual(
      ["saveClaudeAsset", "importClaudeAsset", "deleteClaudeAsset", "publishClaudeAsset", "unpublishClaudeAsset"].map(
        (id) => `${id} 410 asset.moved true`,
      ),
    );
  });

  // @ac 114/AC-006
  it("still asks who is calling first, as before the switch", async () => {
    const { h, u, second } = await load();
    const mcp = await h.token(U, { name: "Via Claude", via: "mcp" });
    const one = `${ASSETS}/${second.asset.id}`;
    const save = { body: { html: assetHtml(["Genesis 1:3"]) } };
    expect([
      code(await h.call("POST", ASSETS, save)),
      code(await h.call("POST", `${ASSETS}/import`, { body: { url: "https://pages.example/a.html" } })),
      code(await h.call("DELETE", one)),
      code(await h.call("POST", ASSETS, { ...save, token: "not.a.token" })),
      code(await h.call("DELETE", one, { token: mcp })),
      code(await h.call("DELETE", one, { token: u })),
    ]).toEqual([
      "401 auth.missing_token",
      "401 auth.missing_token",
      "401 auth.missing_token",
      "401 auth.invalid_token",
      "403 auth.mcp_not_allowed",
      "410 asset.moved",
    ]);
  });

  it("goes on reading Social's own copy of what Sefaria still gives, taking an asset down, and deleting a user with their assets and files", async () => {
    const { h, u, first, second, others, everything } = await load();
    for (const s of [first, second]) sefaria.setAsset(fakeAsset(s.asset.id, [s.version.id], { visibility: "public" }));
    const [one, two] = [`${ASSETS}/${first.asset.id}`, `${ASSETS}/${second.asset.id}`];
    const mine = (await h.call("GET", ASSETS, { token: u })).json as { assets: { id: string }[] };
    const onRef = (await h.call("GET", `${ASSETS}/ref/Genesis%201%3A1`)).json as { assets: { id: string }[] };
    const file = await h.call("GET", `${ASSETS}/content/${first.version.id}`);
    expect([mine.assets.length, (await h.call("GET", one)).status, onRef.assets.map((a) => a.id), file.status]).toEqual([
      2,
      200,
      [first.asset.id],
      200,
    ]);

    const { setHidden } = await import("~/server/services/staff");
    const { getDb } = await import("~/server/db/client");
    expect((await setHidden(getDb(), second.asset.id, true))?.hidden).toBe(true);
    expect(code(await h.call("GET", two))).toBe("404 asset.not_found");

    const event = { event: "user.deleted", id: "evt-moved-1", occurred_at: "2026-12-30T01:02:03Z", user_id: U };
    expect((await h.webhook(JSON.stringify(event))).status).toBe(200);
    const { sweepOrphanAssets } = await import("~/server/services/claude-assets");
    await sweepOrphanAssets();
    const left = await everything();
    expect([
      (left.rows.assets as { id: string }[]).map((a) => a.id),
      left.files.filter((f) => f.endsWith(".html")).map((f) => f.split(path.sep)[1]),
    ]).toEqual([[others.asset.id], [others.asset.id]]);
  });

  it("closes nothing while Social is the source", async () => {
    const { h, u, second, source, profileAssets, uProfile } = await load();
    source("social");
    expect((await h.call("DELETE", `${ASSETS}/${second.asset.id}`, { token: u })).status).toBe(204);
    const r = await profileAssets(uProfile);
    expect([r.status, Object.keys(r.json), r.json.assets.length]).toEqual([200, ["assets"], 1]);
    expect(sefaria.userRequests).toEqual([]);
  });
});

describe("spec 114: a profile points to the person's assets on Voices", () => {
  const A = "3e9b8c4a-5e3f-4a71-8cbd-000000000001";
  const A1 = "3e9b8c4a-5e3f-4a71-8cbd-000000000011";

  // @ac 114/AC-006
  it("answers no list but the address of the person's assets on Voices, and never their Sefaria id", async () => {
    const { h, uProfile, vProfile, profileAssets } = await load();
    expect((await profileAssets(vProfile)).json, "nothing public").toEqual({
      assets: [],
      voices: { profileUrl: null, ownProfileUrl: OWN },
    });
    sefaria.setAsset(fakeAsset(A, [A1], { visibility: "public" }));
    sefaria.setUserAssets(U, [A]);
    expect(await profileAssets(uProfile)).toEqual({
      status: 200,
      json: { assets: [], voices: { profileUrl: "https://voices.example/profile/test-author?tab=assets", ownProfileUrl: OWN } },
    });
    expect(sefaria.userRequests.map((r) => [r.id, r.headers.authorization])).toEqual([
      [String(V), undefined],
      [String(U), undefined],
    ]);
    expect(h.logs.join("\n")).not.toMatch(new RegExp(`${U}|${V}|test-author`));
  });

  // @ac 114/AC-006
  it("answers without an address when Sefaria fails", async () => {
    const { h, uProfile, vProfile, profileAssets } = await load();
    const noAddress = { status: 200, json: { assets: [], voices: { profileUrl: null, ownProfileUrl: OWN } } };
    // Sefaria cannot be reached at all; then it answers with an error.
    await sefaria.close();
    expect(await profileAssets(vProfile)).toEqual(noAddress);
    sefaria = await startFakeSefaria();
    process.env.SEFARIA_API_ORIGIN = sefaria.origin;
    (await import("~/server/config")).resetConfig();
    sefaria.setAsset(fakeAsset(A, [A1], { visibility: "public" }));
    sefaria.setUserAssets(U, [A]);
    sefaria.failUsers({ kind: "reply", status: 500, body: "boom" });
    expect(await profileAssets(uProfile)).toEqual(noAddress);
    expect(sefaria.userRequests).toHaveLength(1);
    expect(h.logs.join("\n")).not.toContain(String(U));
  });

  // @ac 114/AC-006
  it("asks nothing for an institution, and answers 404 for an unknown or deleted person as before", async () => {
    const { h, vProfile, profileAssets } = await load();
    const [institution] = await h.sql<{ id: string }>(
      "insert into profiles (kind, name) values ('institution', 'Test Yeshiva') returning id",
    );
    expect((await profileAssets(institution!.id)).json).toEqual({
      assets: [],
      voices: { profileUrl: null, ownProfileUrl: OWN },
    });
    const event = { event: "user.deleted", id: "evt-moved-2", occurred_at: "2026-12-30T01:02:03Z", user_id: V };
    expect((await h.webhook(JSON.stringify(event))).status).toBe(200);
    expect([code(await profileAssets(vProfile)), code(await profileAssets(UNKNOWN))]).toEqual([
      "404 profile.not_found",
      "404 profile.not_found",
    ]);
    expect(sefaria.userRequests).toEqual([]);
  });
});
