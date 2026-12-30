// Acceptance tests for spec 114 T-003 (posts that show an asset Sefaria stores), L2: real Postgres through the route tree,
// Sefaria's asset route faked by its HTTP surface.
// @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
// @feature FEED-082 Posts and profiles use the assets Sefaria stores
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getRouter } from "~/router";
import {
  assetHtml,
  fakeAsset,
  startFakeSefaria,
  type FakeAssetFailure,
  type FakeSefaria,
} from "../../test/integration/fake-sefaria";

type Card = { id: string; title: string | null; leader: string | null; contentUrl?: string };
type Post = { id: string; body: string; assetEmbed?: Card };
type Saved = { asset: { id: string }; version: { id: string } };
type Answer = { status: number; json: unknown };

const U = 967001;
const V = 967002;
const uuid = (n: number) => `2d8a7b3f-4d2e-4f60-9bac-${n.toString(16).padStart(12, "0")}`;
const A = uuid(1);
const [A1, A2, A3] = [uuid(11), uuid(12), uuid(13)];
const B = uuid(2);
const B1 = uuid(21);
const P = uuid(3);
const P1 = uuid(31);
const EMPTY = uuid(4);
const UNKNOWN = uuid(99);
const ENV = ["ASSETS_SOURCE", "SEFARIA_ASSETS_GRANT_SECRET", "ASSET_CONTENT_SECRET", "ASSET_CONTENT_ORIGIN"] as const;
const ERROR_STATUS: FakeAssetFailure = { kind: "reply", status: 500, body: "boom" };
const CARD_A = { id: A, title: "The Seven Days", leader: "Test Author", contentUrl: `https://assets.example/${A2}` };

const code = (r: Answer) => `${r.status} ${(r.json as { error?: { code: string } } | null)?.error?.code ?? ""}`.trim();
const postOf = (r: Answer) => r.json as Post;

let sefaria: FakeSefaria;
beforeAll(async () => {
  sefaria = await startFakeSefaria();
});
afterAll(async () => {
  await sefaria.close();
  for (const k of ENV) delete process.env[k];
});

/** Sefaria with A (versions 1 and 2, unlisted, another person's) and the private P. */
async function load(env: Partial<Record<(typeof ENV)[number], string>> = {}) {
  process.env.ASSET_STORE_DIR = mkdtempSync(path.join(tmpdir(), "social-sefaria-posts-"));
  process.env.SEFARIA_API_ORIGIN = sefaria.origin;
  Object.assign(process.env, {
    ASSETS_SOURCE: "sefaria",
    SEFARIA_ASSETS_GRANT_SECRET: "integration-test-grant-secret-shared-with-sefaria",
    ASSET_CONTENT_SECRET: "integration-test-asset-content-secret",
    ASSET_CONTENT_ORIGIN: "http://social.test",
    ...env,
  });
  const h = await (await import("../../test/integration/harness")).harness(getRouter());
  const { resetConfig } = await import("~/server/config");
  const { resetSefariaAssets } = await import("~/server/services/sefaria-assets");
  sefaria.failAssets(null);
  for (const id of [A, B, P, EMPTY]) sefaria.removeAsset(id);
  sefaria.setAsset(fakeAsset(A, [A1, A2]));
  sefaria.setAsset(fakeAsset(P, [P1], { visibility: "private" }));
  const u = await h.token(U, { name: "Rav U" });
  const v = await h.token(V, { name: "Rav V" });
  const me = async (token: string) => ((await h.call("GET", "/api/v1/profiles/me", { token })).json as { id: string }).id;
  const [uProfile, vProfile] = [await me(u), await me(v)];
  const post = (id: string, token = u, more: Record<string, unknown> = {}) =>
    h.call("POST", "/api/v1/posts", { token, body: { body: "Look", embed: { kind: "asset", id }, ...more } });
  /** Forget what Sefaria answered, and the requests made for it. */
  const forget = () => {
    resetSefariaAssets();
    sefaria.assetRequests.length = 0;
  };
  /** Every answer with posts in it: the post, both tabs of the feed and the author's profile, Sefaria asked again for each. */
  const answers = async (postId: string, token = u, profileId = uProfile): Promise<Record<string, Answer>> => {
    const out: Record<string, Answer> = {};
    const paths = {
      post: `/api/v1/posts/${postId}`,
      following: "/api/v1/timeline?tab=following",
      everyone: "/api/v1/timeline?tab=everyone",
      profile: `/api/v1/profiles/${profileId}`,
    };
    for (const [name, at] of Object.entries(paths)) {
      forget();
      out[name] = await h.call("GET", at, { token });
    }
    return out;
  };
  /** The post's card in each of those answers. */
  const cards = async (postId: string, token = u, profileId = uProfile) =>
    Object.fromEntries(
      Object.entries(await answers(postId, token, profileId)).map(([name, r]) => {
        const j = r.json as { post?: Post; posts?: Post[] };
        return [name, [r.status, (j.post ?? j.posts?.find((p) => p.id === postId))?.assetEmbed]];
      }),
    );
  const source = (value: "social" | "sefaria") => {
    process.env.ASSETS_SOURCE = value;
    resetConfig();
  };
  /** An asset saved in Social's own tables. */
  const save = async (token: string, title: string) =>
    (await h.call("POST", "/api/v1/claude-assets", { token, body: { html: assetHtml(["Genesis 1:1"], { title }) } }))
      .json as Saved;
  const count = async () => (await h.sql<{ n: number }>("select count(*)::int as n from posts"))[0]!.n;
  return { h, u, v, uProfile, vProfile, post, forget, answers, cards, source, save, count };
}

const everywhere = (card: Card) => ({
  post: [200, card],
  following: [200, card],
  everyone: [200, card],
  profile: [200, card],
});

describe("spec 114: a post with an asset that Sefaria stores", () => {
  // @ac 114/AC-005
  it("shows another person's unlisted or public asset with its title, its author's name and its address", async () => {
    const { h, post, cards } = await load();
    const r = await post(A);
    expect([r.status, postOf(r).assetEmbed, "embed" in postOf(r)]).toEqual([201, CARD_A, false]);
    expect(await cards(postOf(r).id)).toEqual(everywhere(CARD_A));
    expect(await h.sql("select embed_kind, embed_id, embed_title from posts")).toEqual([
      { embed_kind: "asset", embed_id: A, embed_title: "The Seven Days" },
    ]);

    sefaria.setAsset(fakeAsset(B, [B1], { title: "Public", visibility: "public" }));
    expect(postOf(await post(B.toUpperCase())).assetEmbed).toEqual({
      id: B,
      title: "Public",
      leader: "Test Author",
      contentUrl: `https://assets.example/${B1}`,
    });
  });

  // @ac 114/AC-005
  it("shows the asset's current version and title after its author saves a newer one", async () => {
    const { post, cards } = await load();
    const r = await post(A);
    expect(r.status).toBe(201);
    sefaria.setAsset(fakeAsset(A, [A1, A2, A3], { title: "Renamed" }));
    expect(await cards(postOf(r).id)).toEqual(
      everywhere({ ...CARD_A, title: "Renamed", contentUrl: `https://assets.example/${A3}` }),
    );
  });

  // @ac 114/AC-005
  it("refuses a private, unknown, taken-down or empty asset with the same 404, and creates no post", async () => {
    const { h, u, post, source, save, count } = await load();
    source("social");
    const hidden = await save(u, "Hidden by staff");
    await h.sql("update assets set hidden = true");
    const today = await post(UNKNOWN);
    source("sefaria");
    sefaria.setAsset(fakeAsset(hidden.asset.id, [hidden.version.id]));
    sefaria.setAsset(fakeAsset(B, [B1], { hidden: true }));
    sefaria.setAsset(fakeAsset(EMPTY, [], { currentVersionId: null }));
    expect((await post(A)).status).toBe(201);
    const refused: Answer[] = [];
    for (const id of [P, UNKNOWN, B, EMPTY, hidden.asset.id]) refused.push(await post(id));
    expect(refused.map(code)).toEqual(Array(5).fill("404 embed.not_found"));
    expect(new Set([today, ...refused].map((r) => JSON.stringify(r.json))).size).toBe(1);
    expect(await count()).toBe(1);
  });

  // @ac 114/AC-005
  it("asks Sefaria anew for each post, and not at all for one refused for another reason", async () => {
    const { h, u, vProfile, post, forget, count } = await load();
    forget();
    expect((await post(A)).status).toBe(201);
    expect(sefaria.assetRequests.map((r) => r.id)).toEqual([A]);
    const refused = [
      await post(A, u, { asProfileId: vProfile }),
      await post(A, u, { quotedPostId: UNKNOWN }),
      await post(A, u, { body: "x".repeat(2001) }),
      await h.call("POST", "/api/v1/posts", { body: { body: "", embed: { kind: "asset", id: A } } }),
    ];
    expect(refused.map(code)).toEqual([
      "403 post.forbidden",
      "404 post.not_found",
      "400 request.invalid",
      "401 auth.missing_token",
    ]);
    expect(sefaria.assetRequests).toHaveLength(1);
    sefaria.setAsset(fakeAsset(A, [A1, A2], { visibility: "private" }));
    expect(code(await post(A)), "the kept answer is not used").toBe("404 embed.not_found");
    expect(await count()).toBe(1);
  });

  // @ac 114/AC-005
  it("holds no database transaction open while Sefaria is asked", async () => {
    const { h, u, post, forget } = await load();
    const calls = { write: () => post(A), read: () => h.call("GET", "/api/v1/timeline?tab=following", { token: u }) };
    expect((await calls.write()).status).toBe(201);
    const seen: unknown[] = [];
    for (const [name, call] of Object.entries(calls)) {
      forget();
      let release = () => undefined as void;
      sefaria.failAssets({ kind: "hold", until: new Promise<void>((resolve) => (release = resolve)) });
      const answer = call();
      await expect.poll(() => sefaria.assetRequests.length, { message: name }).toBeGreaterThan(0);
      const open = await h.sql(
        "select state from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'",
      );
      sefaria.failAssets(null);
      release();
      seen.push([name, open, (await answer).status]);
    }
    expect(seen).toEqual([
      ["write", [], 201],
      ["read", [], 200],
    ]);
  });
});

describe("spec 114: a post whose asset cannot be opened", () => {
  // @ac 114/AC-003
  it("shows a deleted, taken-down or private asset without a title, an author or an address", async () => {
    const { h, post, answers, cards, source, save, u } = await load();
    source("social");
    const copy = await save(u, "Copied");
    source("sefaria");
    sefaria.setAsset(fakeAsset(copy.asset.id, [copy.version.id], { title: "Copied" }));
    const r = await post(A);
    const copied = await post(copy.asset.id);
    expect([r.status, copied.status]).toEqual([201, 201]);
    const changes: Record<string, () => void> = {
      deleted: () => sefaria.removeAsset(A),
      "taken down": () => sefaria.setAsset(fakeAsset(A, [A1, A2], { hidden: true })),
      private: () => sefaria.setAsset(fakeAsset(A, [A1, A2], { visibility: "private" })),
      "without a version": () => sefaria.setAsset(fakeAsset(A, [], { currentVersionId: null })),
    };
    for (const [name, change] of Object.entries(changes)) {
      change();
      expect(await cards(postOf(r).id), name).toEqual(everywhere({ id: A, title: null, leader: null }));
      expect(JSON.stringify(await answers(postOf(r).id)), name).not.toMatch(new RegExp(`The Seven Days|${A2}`));
    }
    // Hidden by Social's own staff, whatever Sefaria answers.
    await h.sql("update assets set hidden = true");
    const gone = everywhere({ id: copy.asset.id, title: null, leader: null });
    expect(await cards(postOf(copied).id)).toEqual(gone);
    sefaria.failAssets(ERROR_STATUS);
    expect(await cards(postOf(copied).id), "nor when Sefaria fails").toEqual(gone);
  });

  // @ac 114/AC-004
  it("shows the kept title alone when Sefaria fails, and refuses a new post with 503, storing nothing", async () => {
    const { post, cards, count, forget } = await load();
    const r = await post(A);
    expect(r.status).toBe(201);
    const failures: Record<string, FakeAssetFailure> = {
      "no answer in time": { kind: "hang" },
      "an error status": ERROR_STATUS,
      "another shape": { kind: "reply", status: 200, body: { ...fakeAsset(A, [A1, A2]), title: 5 } },
    };
    for (const [name, failure] of Object.entries(failures)) {
      sefaria.failAssets(failure);
      expect(await cards(postOf(r).id), name).toEqual(everywhere({ id: A, title: "The Seven Days", leader: null }));
      forget();
      expect(code(await post(A)), name).toBe("503 asset.source_unavailable");
      expect(await count(), name).toBe(1);
    }
  }, 40_000);

  // @ac 114/AC-004
  it("counts an asset that Sefaria gives without an address as one it cannot give now", async () => {
    const { post, cards } = await load();
    const r = await post(A);
    expect(r.status).toBe(201);
    const asset = fakeAsset(A, [A1, A2], { title: "Renamed" });
    sefaria.setAsset({ ...asset, versions: asset.versions.map((v) => ({ ...v, contentUrl: null })) });
    expect(await cards(postOf(r).id)).toEqual(everywhere({ id: A, title: "The Seven Days", leader: null }));
  });

  // @ac 114/AC-004
  it("answers a post written while Social stored the asset, with the title of Social's copy when Sefaria fails", async () => {
    const { h, u, post, cards, source, save } = await load({ ASSETS_SOURCE: "social" });
    const { asset, version } = await save(u, "Before");
    const id = postOf(await post(asset.id)).id;
    source("sefaria");
    sefaria.setAsset(fakeAsset(asset.id, [version.id], { title: "Before" }));
    expect(await cards(id)).toEqual(
      everywhere({ id: asset.id, title: "Before", leader: "Test Author", contentUrl: `https://assets.example/${version.id}` }),
    );
    sefaria.failAssets(ERROR_STATUS);
    expect(await cards(id)).toEqual(everywhere({ id: asset.id, title: "Before", leader: null }));
    await h.sql("delete from assets");
    expect(await cards(id), "nothing is known of it").toEqual(everywhere({ id: asset.id, title: null, leader: null }));
  });

  // @ac 114/AC-004
  it("asks for all the assets of one answer together, each once", async () => {
    const { h, u, uProfile, post, forget } = await load();
    const ids = Array.from({ length: 6 }, (_, i) => uuid(100 + i));
    for (const id of ids) sefaria.setAsset(fakeAsset(id, [uuid(200)]));
    const statuses: number[] = [];
    for (const id of [...ids, ids[0]!]) statuses.push((await post(id)).status);
    expect(statuses).toEqual(Array(7).fill(201));
    for (const at of ["/api/v1/timeline?tab=following", "/api/v1/timeline?tab=everyone", `/api/v1/profiles/${uProfile}`]) {
      forget();
      // Nothing is answered until every asset has been asked for: asked one after another, the second never would be.
      let release = () => undefined as void;
      sefaria.failAssets({ kind: "hold", until: new Promise<void>((resolve) => (release = resolve)) });
      const answer = h.call("GET", at, { token: u });
      await expect.poll(() => sefaria.assetRequests.map((r) => r.id).sort(), { message: at, timeout: 2_500 }).toEqual(ids);
      release();
      const { posts } = (await answer).json as { posts: Post[] };
      const titles = posts.map((p) => p.assetEmbed?.title);
      expect(titles, at).toEqual(Array(7).fill("The Seven Days"));
      expect(sefaria.assetRequests, at).toHaveLength(6);
      sefaria.failAssets(null);
    }
  });
});

describe("spec 114: open network access stays inside the shiur", () => {
  // @ac 114/AC-010
  it("never gives a grant in a post, a feed or a profile, also for an asset pinned in a shiur", async () => {
    const { h, u, v, uProfile, post, answers } = await load();
    const shiur = (await h.call("POST", "/api/v1/shiurim", { token: u, body: { title: "S", visibility: "public" } })).json as {
      id: string;
    };
    const pinned = await h.call("POST", `/api/v1/shiurim/${shiur.id}/assets`, { token: u, body: { assetId: A } });
    expect(JSON.stringify(pinned.json), "the shiur has one").toContain(`${A2}/shiur/${shiur.id}.`);
    const r = await post(A);
    expect(r.status).toBe(201);
    const all = { written: r, author: await answers(postOf(r).id), other: await answers(postOf(r).id, v, uProfile) };
    const text = JSON.stringify(all);
    // What is written, and the four answers to its author; V follows nobody, so V's Following tab has no post.
    expect(text.split(`"https://assets.example/${A2}"`)).toHaveLength(1 + 5 + 3);
    expect(text).not.toMatch(/\/shiur\/|shiurUrl|grant/i);
    expect(text).not.toContain(shiur.id);
  });
});

describe("spec 114: the kept title, and Social as the source", () => {
  it("forgets the title of an asset whose author deletes it or is deleted, in other people's posts too", async () => {
    const { h, u, v, vProfile, post, cards, source, save } = await load();
    source("social");
    const [first, second] = [await save(u, "First"), await save(u, "Second")];
    source("sefaria");
    for (const { asset, version } of [first, second]) sefaria.setAsset(fakeAsset(asset.id, [version.id]));
    const posts = [await post(first.asset.id, v), await post(second.asset.id, v), await post(A, v)].map(postOf);
    const titles = async () =>
      Object.fromEntries(
        (await h.sql<{ id: string; t: string | null }>("select embed_id as id, embed_title as t from posts")).map((r) => [
          r.id,
          r.t,
        ]),
      );
    const kept = "The Seven Days";
    expect(await titles()).toEqual({ [first.asset.id]: kept, [second.asset.id]: kept, [A]: kept });
    source("social"); // where an author may still delete
    expect((await h.call("DELETE", `/api/v1/claude-assets/${first.asset.id}`, { token: u })).status).toBe(204);
    expect(await titles()).toEqual({ [first.asset.id]: null, [second.asset.id]: kept, [A]: kept });
    const event = { event: "user.deleted", id: "evt-title", occurred_at: "2026-01-02T03:04:05Z", user_id: U };
    expect((await h.webhook(JSON.stringify(event))).status).toBe(200);
    expect(await titles()).toEqual({ [first.asset.id]: null, [second.asset.id]: null, [A]: kept });
    source("sefaria");
    sefaria.failAssets(ERROR_STATUS);
    expect(await cards(posts[1]!.id, v, vProfile)).toEqual(everywhere({ id: second.asset.id, title: null, leader: null }));
  });

  it("keeps no title of an asset whose author is deleted, or that staff hide, while Sefaria is being asked", async () => {
    const { h, u, v, post, forget, source, save, count } = await load();
    source("social");
    const [first, second] = [await save(u, "First"), await save(u, "Second")];
    source("sefaria");
    for (const { asset, version } of [first, second]) sefaria.setAsset(fakeAsset(asset.id, [version.id]));
    const event = { event: "user.deleted", id: "evt-race", occurred_at: "2026-01-02T03:04:05Z", user_id: U };
    const meanwhile = [
      { id: first.asset.id, change: () => h.sql("update assets set hidden = true where id = $1", [first.asset.id]) },
      { id: second.asset.id, change: () => h.webhook(JSON.stringify(event)) },
    ];
    const refused: string[] = [];
    for (const { id, change } of meanwhile) {
      forget();
      let release = () => undefined as void;
      sefaria.failAssets({ kind: "hold", until: new Promise<void>((resolve) => (release = resolve)) });
      const answer = post(id, v);
      await expect.poll(() => sefaria.assetRequests.length, { timeout: 2_500 }).toBe(1);
      await change();
      release();
      refused.push(code(await answer));
    }
    expect(refused).toEqual(["404 embed.not_found", "404 embed.not_found"]);
    expect(await count()).toBe(0);
  });

  it("answers as before while Social is the source: no request to Sefaria, nothing kept, and nothing of Sefaria's shown", async () => {
    const { h, u, v, post, forget, cards, source, save } = await load({ ASSETS_SOURCE: "social" });
    const [mine, theirs] = [await save(u, "Mine"), await save(v, "Theirs")];
    forget();
    const r = await post(mine.asset.id);
    const card = {
      id: mine.asset.id,
      title: "Mine",
      leader: "Rav U",
      contentUrl: `http://social.test/api/v1/claude-assets/content/${mine.version.id}`,
    };
    expect([r.status, postOf(r).assetEmbed]).toEqual([201, card]);
    expect([code(await post(A)), code(await post(theirs.asset.id))]).toEqual(["404 embed.not_found", "404 embed.not_found"]);
    expect(await cards(postOf(r).id)).toEqual(everywhere(card));
    expect(sefaria.assetRequests).toEqual([]);
    expect(await h.sql("select embed_title from posts")).toEqual([{ embed_title: null }]);

    // Switched to Sefaria and back: a post of an asset that Social does not have shows nothing of it.
    source("sefaria");
    const meanwhile = await post(A);
    expect(meanwhile.status).toBe(201);
    source("social");
    expect(await cards(postOf(meanwhile).id)).toEqual(everywhere({ id: A, title: null, leader: null }));
    await h.sql("update assets set hidden = true");
    expect(await cards(postOf(r).id)).toEqual(everywhere({ id: mine.asset.id, title: null, leader: null }));
  });
});
