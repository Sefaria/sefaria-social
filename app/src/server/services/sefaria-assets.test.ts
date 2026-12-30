// The seam to the assets Sefaria stores (spec 114), against a local HTTP server with the surface of Sefaria's asset route.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeAsset,
  startFakeSefaria,
  type FakeAsset,
  type FakeAssetFailure,
  type FakeSefaria,
} from "../../../../test/integration/fake-sefaria";
import { resetConfig } from "../config";
import { setLogSink } from "../log/logger";

const modules = import.meta.glob("./sefaria-assets.ts");
const seam = async () => {
  expect(Object.keys(modules), "app/src/server/services/sefaria-assets.ts").toEqual(["./sefaria-assets.ts"]);
  const m = (await modules["./sefaria-assets.ts"]!()) as typeof import("./sefaria-assets");
  m.resetSefariaAssets();
  return m;
};

const uuid = (n: number) => `0b6f6a2e-3c1d-4e5f-8a9b-${n.toString(16).padStart(12, "0")}`;
const A = uuid(1);
const V1 = uuid(101);
const V2 = uuid(102);
const NOW = Date.parse("2026-01-02T03:04:05Z");
const UNAVAILABLE = { kind: "unavailable" };
const GONE = { kind: "gone" };

let sefaria: FakeSefaria;
let lines: string[] = [];
const savedOrigin = process.env.SEFARIA_API_ORIGIN;

const useOrigin = (origin: string | undefined) => {
  if (origin === undefined) delete process.env.SEFARIA_API_ORIGIN;
  else process.env.SEFARIA_API_ORIGIN = origin;
  resetConfig();
};
const answers = (body: unknown, status = 200, headers?: Record<string, string>): FakeAssetFailure => ({
  kind: "reply",
  status,
  body,
  ...(headers ? { headers } : {}),
});
/** A as Sefaria answers it, its second version's fields replaced. */
const withVersion2 = (over: Partial<FakeAsset["versions"][number]>): FakeAsset => {
  const asset = fakeAsset(A, [V1, V2]);
  return { ...asset, versions: [asset.versions[0]!, { ...asset.versions[1]!, ...over }] };
};
/** What a new ask for A gives while Sefaria answers each of these, by name. */
const kindsFor = async (ask: () => Promise<{ kind: string }>, cases: Record<string, FakeAssetFailure>) => {
  const kinds: Record<string, string> = {};
  for (const [name, failure] of Object.entries(cases)) {
    sefaria.failAssets(failure);
    kinds[name] = (await ask()).kind;
  }
  return kinds;
};
const all = (cases: Record<string, unknown>, kind: string) => Object.fromEntries(Object.keys(cases).map((k) => [k, kind]));

beforeEach(async () => {
  sefaria = await startFakeSefaria();
  useOrigin(sefaria.origin);
  lines = [];
  setLogSink((l) => lines.push(l));
});
afterEach(async () => {
  vi.useRealTimers();
  setLogSink(null);
  useOrigin(savedOrigin);
  await sefaria.close();
});

describe("spec 114: an asset from Sefaria", () => {
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("gives what Social uses of the answer, lets other fields pass, and asks as nobody", async () => {
    const { sefariaAsset } = await seam();
    const asset = withVersion2({ outsideAddresses: ["https://outside.example"] });
    sefaria.failAssets(answers({ ...asset, newField: { a: 1 }, versions: asset.versions.map((v) => ({ ...v, newField: 1 })) }));

    expect(await sefariaAsset(A)).toEqual({
      kind: "found",
      asset: {
        id: A,
        title: "The Seven Days",
        description: "A scrolling story of creation.",
        author: { name: "Test Author", profileUrl: "/profile/test-author" },
        currentVersionId: V2,
        currentRefs: ["Genesis 1:1-5"],
        versions: [
          { id: V1, n: 1, contentUrl: `https://assets.example/${V1}`, outsideContent: false },
          { id: V2, n: 2, contentUrl: `https://assets.example/${V2}`, outsideContent: true },
        ],
      },
    });
    expect(sefaria.assetRequests.map((r) => [r.id, r.headers.authorization, r.headers.cookie])).toEqual([
      [A, undefined, undefined],
    ]);
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("reads no report, an empty one and null as no outside content, and a missing content address as none", async () => {
    const { sefariaAsset } = await seam();
    const plain = { id: V2, n: 2, contentUrl: `https://assets.example/${V2}`, outsideContent: false };
    const cases: [Partial<FakeAsset["versions"][number]>, object][] = [
      [{}, plain],
      [{ outsideAddresses: [] }, plain],
      [{ outsideAddresses: null }, plain],
      [{ contentUrl: null }, { ...plain, contentUrl: null }],
    ];
    for (const [over, second] of cases) {
      sefaria.setAsset(withVersion2(over));
      const answer = await sefariaAsset(A, { fresh: true });
      expect(answer).toMatchObject({ kind: "found", asset: { versions: [{ id: V1 }, second] } });
    }
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("gives no profile address that is not a plain profile path", async () => {
    const { sefariaAsset } = await seam();
    const notProfiles = ["javascript:alert(1)", "//evil.example/profile/x", "/profile/x?next=y", "/profile/a/b"];
    // A browser reads these as the folder above, written plainly or not.
    const dots = ["/profile/.", "/profile/..", "/profile/%2e%2E", "/profile/.%2e"];
    for (const profileUrl of [...notProfiles, ...dots]) {
      const asset = fakeAsset(A, [V1]);
      sefaria.setAsset({ ...asset, author: { ...asset.author, profileUrl } });
      const answer = await sefariaAsset(A, { fresh: true });
      expect(answer, profileUrl).toMatchObject({ kind: "found", asset: { author: { name: "Test Author", profileUrl: null } } });
    }
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("takes a profile whose slug only starts with dots", async () => {
    const { sefariaAsset } = await seam();
    const asset = fakeAsset(A, [V1]);
    sefaria.setAsset({ ...asset, author: { ...asset.author, profileUrl: "/profile/..a" } });
    expect(await sefariaAsset(A)).toMatchObject({ kind: "found", asset: { author: { profileUrl: "/profile/..a" } } });
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("takes an asset at Sefaria's own limits, and none far beyond them", async () => {
    const { sefariaAsset } = await seam();
    const refs = (count: number, length: number) => Array.from({ length: count }, () => ({ ref: "x".repeat(length) }));
    const of = (list: { ref: string }[], versions = 1): FakeAssetFailure => {
      const asset = fakeAsset(
        A,
        Array.from({ length: versions }, (_, i) => uuid(20_000 + i)),
      );
      const small = asset.versions.map(({ id, n, contentUrl }) => ({ id, n, contentUrl }));
      return answers({ ...asset, versions: small, manifest: { ...asset.manifest, refs: list } });
    };
    const kinds = await kindsFor(() => sefariaAsset(A, { fresh: true }), {
      "100 refs of 400 characters": of(refs(100, 400)),
      "1,000 versions": of(refs(1, 10), 1_000),
      "501 refs": of(refs(501, 10)),
      "a ref of 1,001 characters": of(refs(1, 1_001)),
      "5,001 versions": of(refs(1, 10), 5_001),
    });
    expect(kinds).toEqual({
      "100 refs of 400 characters": "found",
      "1,000 versions": "found",
      "501 refs": "unavailable",
      "a ref of 1,001 characters": "unavailable",
      "5,001 versions": "unavailable",
    });
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("is gone when Sefaria has no such asset, or answers one that is private or taken down", async () => {
    const { sefariaAsset } = await seam();
    expect(await sefariaAsset(A)).toEqual(GONE);
    const asset = fakeAsset(A, [V1]);
    // Sefaria signs a private asset's content address, which is not a plain version address.
    const signed = asset.versions.map((v) => ({ ...v, contentUrl: `${v.contentUrl}/1abc:signature` }));
    const cases = {
      private: answers({ ...asset, visibility: "private", versions: signed }),
      hidden: answers({ ...asset, hidden: true }),
    };
    expect(await kindsFor(() => sefariaAsset(A, { fresh: true }), cases)).toEqual(all(cases, "gone"));
    expect(lines).toEqual([]);
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("is gone without asking for an id that is not a UUID, and takes a UUID in capitals", async () => {
    const { sefariaAsset } = await seam();
    sefaria.setAsset(fakeAsset(A, [V1]));
    expect(await sefariaAsset("../user/4242")).toEqual(GONE);
    expect(sefaria.assetRequests).toEqual([]);
    expect((await sefariaAsset(A.toUpperCase())).kind).toBe("found");
    expect(sefaria.assetRequests.map((r) => r.id)).toEqual([A]);
  });
});

describe("spec 114: Sefaria gives no usable answer", () => {
  // @ac 114/AC-004
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("is unavailable on an error status, a redirect, and a 404 that does not say the asset is not found", async () => {
    const { sefariaAsset } = await seam();
    const asset = fakeAsset(A, [V1]);
    const notFound = { error: { code: "asset.not_found", message: "There is no such asset." } };
    const cases = {
      "500": answers("boom", 500),
      "503 with the asset": answers(asset, 503),
      "410 with the code": answers(notFound, 410),
      "404 page": answers("<!doctype html><title>Not found</title>", 404, { "content-type": "text/html" }),
      "404 of another code": answers({ error: { code: "route.not_found" } }, 404),
      "302": answers(asset, 302, { location: `${sefaria.origin}/api/assets/${A}` }),
    };
    expect(await kindsFor(() => sefariaAsset(A, { fresh: true }), cases)).toEqual(all(cases, "unavailable"));
    expect(sefaria.assetRequests, "a redirect is not followed").toHaveLength(Object.keys(cases).length);
  });

  // @ac 114/AC-004
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("is unavailable on an answer that does not match the schema", async () => {
    const { sefariaAsset } = await seam();
    const asset = fakeAsset(A, [V1, V2]);
    const without = (key: keyof FakeAsset) => Object.fromEntries(Object.entries(asset).filter(([k]) => k !== key));
    const cases = {
      "not JSON": answers("{"),
      "an empty body": answers(""),
      null: answers("null"),
      "a list": answers([asset]),
      "another asset": answers({ ...asset, id: uuid(2) }),
      "no title": answers(without("title")),
      "an endless title": answers({ ...asset, title: "x".repeat(501) }),
      "no visibility": answers(without("visibility")),
      "an unknown visibility": answers({ ...asset, visibility: "friends" }),
      "no author": answers(without("author")),
      "no versions": answers(without("versions")),
      "a version id that is no id": answers(withVersion2({ id: "2" })),
      "a current version it does not list": answers({ ...asset, currentVersionId: uuid(103) }),
      "outside addresses that are not a list": answers({
        ...asset,
        versions: asset.versions.map((v) => ({ ...v, outsideAddresses: true })),
      }),
      "more than the size limit": answers({ ...asset, padding: "x".repeat(1024 * 1024) }),
    };
    expect(await kindsFor(() => sefariaAsset(A, { fresh: true }), cases)).toEqual(all(cases, "unavailable"));
  });

  // @ac 114/AC-004
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("is unavailable when a content address is not a version's own plain address", async () => {
    const { sefariaAsset } = await seam();
    const plain = `https://assets.example/${V2}`;
    const cases = Object.fromEntries(
      [
        `javascript:alert(1)//${V2}`,
        `ftp://assets.example/${V2}`,
        `/${V2}`,
        `https://user:pass@assets.example/${V2}`,
        `https://user@assets.example/${V2}`,
        `${plain}?a=1`,
        `${plain}?`,
        `${plain}#a`,
        `${plain}#`,
        `${plain}/`,
        `${plain}/shiur/${uuid(9)}.1767323045.mac`,
        `https://assets.example/x${V2}`,
        `https://assets.example/${V1}`,
        "",
      ].map((contentUrl) => [contentUrl, answers(withVersion2({ contentUrl }))]),
    );
    expect(await kindsFor(() => sefariaAsset(A, { fresh: true }), cases)).toEqual(all(cases, "unavailable"));
  });

  // @ac 114/AC-004
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("is unavailable when Sefaria cannot be reached", async () => {
    const { sefariaAsset } = await seam();
    const closed = await startFakeSefaria();
    await closed.close();
    useOrigin(closed.origin);
    expect(await sefariaAsset(A)).toEqual(UNAVAILABLE);
  });

  // @ac 114/AC-004
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("gives up after 3 seconds for all the assets asked together, at most 10 at a time", async () => {
    const { sefariaAssets, SEFARIA_ASSETS_TIMEOUT_MS } = await seam();
    expect(SEFARIA_ASSETS_TIMEOUT_MS).toBe(3000);
    const ids = Array.from({ length: 25 }, (_, i) => uuid(200 + i));
    sefaria.failAssets({ kind: "hang" });
    const started = performance.now();
    const found = await sefariaAssets(ids);
    expect(performance.now() - started).toBeLessThan(4500);
    expect([...found]).toEqual(ids.map((id) => [id, UNAVAILABLE]));
    expect(sefaria.assetRequests).toHaveLength(10);

    // All 25 are remembered as failed, so the next answer does not wait again.
    await sefariaAssets(ids);
    expect(sefaria.assetRequests).toHaveLength(10);
  });

  // @ac 114/AC-004
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("gives up after 3 seconds when the answer starts and does not end", async () => {
    const { sefariaAsset } = await seam();
    sefaria.failAssets({ kind: "stall" });
    const started = performance.now();
    expect(await sefariaAsset(A)).toEqual(UNAVAILABLE);
    expect(performance.now() - started).toBeLessThan(4500);
  });

  // @ac 114/AC-004
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("remembers a failure for 5 seconds, which a fresh ask does not use", async () => {
    const { sefariaAsset } = await seam();
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    sefaria.setAsset(fakeAsset(A, [V1]));
    sefaria.failAssets(answers("boom", 500));
    expect(await sefariaAsset(A)).toEqual(UNAVAILABLE);
    sefaria.failAssets(null);

    vi.setSystemTime(NOW + 4_999);
    expect(await sefariaAsset(A)).toEqual(UNAVAILABLE);
    expect(sefaria.assetRequests).toHaveLength(1);
    vi.setSystemTime(NOW + 5_000);
    expect((await sefariaAsset(A)).kind).toBe("found");

    sefaria.failAssets(answers("boom", 500));
    vi.setSystemTime(NOW + 60_000);
    expect(await sefariaAsset(A)).toEqual(UNAVAILABLE);
    sefaria.failAssets(null);
    expect((await sefariaAsset(A, { fresh: true })).kind).toBe("found");
    expect((await sefariaAsset(A)).kind, "the fresh answer is kept").toBe("found");
    expect(sefaria.assetRequests).toHaveLength(4);
  });

  // @ac 114/AC-004
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("logs why with a code, never the asset's id, title or author", async () => {
    const { sefariaAsset } = await seam();
    const asset = fakeAsset(A, [V1]);
    sefaria.failAssets(answers("boom", 500));
    await sefariaAsset(A, { fresh: true });
    sefaria.failAssets(answers({ ...asset, visibility: "friends" }));
    await sefariaAsset(A, { fresh: true });
    const logged = lines.map((l) => Object.entries(JSON.parse(l) as Record<string, unknown>).filter(([k]) => k !== "time"));
    expect(logged.map((l) => Object.fromEntries(l))).toEqual([
      { level: "warn", msg: "asset.source_unavailable", reason: "status", status: 500 },
      { level: "warn", msg: "asset.source_unavailable", reason: "schema" },
    ]);
  });
});

describe("spec 114: what a failed request is called in the log", () => {
  afterEach(() => vi.restoreAllMocks());
  const logged = () => lines.map((l) => JSON.parse(l) as Record<string, unknown>);

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("calls it network when Sefaria cannot be reached, or stops in the middle", async () => {
    const { sefariaAsset } = await seam();
    const closed = await startFakeSefaria();
    await closed.close();
    useOrigin(closed.origin);
    await sefariaAsset(A);
    useOrigin(sefaria.origin);
    sefaria.failAssets({ kind: "stall" });
    const cut = sefariaAsset(A, { fresh: true });
    await vi.waitFor(() => expect(sefaria.assetRequests).toHaveLength(1));
    await sefaria.close();
    await cut;
    sefaria = await startFakeSefaria();
    expect(logged().map((l) => [l.reason, l.error])).toEqual([
      ["network", undefined],
      ["network", undefined],
    ]);
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("calls an error of our own by its class, never as network and never with its message", async () => {
    const { sefariaAsset } = await seam();
    for (const error of [new RangeError(`${A} The Seven Days`), new TypeError(`${A} The Seven Days`)]) {
      vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(error);
      expect(await sefariaAsset(A, { fresh: true })).toEqual(UNAVAILABLE);
    }
    expect(logged().map((l) => [l.msg, l.reason, l.error])).toEqual([
      ["asset.source_unavailable", "error", "RangeError"],
      ["asset.source_unavailable", "error", "TypeError"],
    ]);
    expect(lines.join()).not.toMatch(new RegExp(`${A}|Seven Days`));
  });
});

describe("spec 114: many assets, and what is remembered", () => {
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("asks once for each asset, at most 10 at a time, and answers by the id asked", async () => {
    const { sefariaAssets } = await seam();
    const ids = Array.from({ length: 25 }, (_, i) => uuid(300 + i));
    ids.slice(1).forEach((id, i) => sefaria.setAsset(fakeAsset(id, [uuid(400 + i)])));
    const found = await sefariaAssets([...ids, ...ids]);
    expect([...found].map(([id, a]) => [id, a.kind])).toEqual(ids.map((id, i) => [id, i === 0 ? "gone" : "found"]));
    expect(sefaria.assetRequests.map((r) => r.id).sort()).toEqual(ids);
    expect(sefaria.assetRequestsAtOnce).toBe(10);
    expect((await sefariaAssets([])).size).toBe(0);
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("keeps an answer for 30 seconds, and a fresh ask always goes to Sefaria", async () => {
    const { sefariaAsset } = await seam();
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    sefaria.setAsset(fakeAsset(A, [V1]));
    expect((await sefariaAsset(A)).kind).toBe("found");
    sefaria.removeAsset(A);
    vi.setSystemTime(NOW + 29_999);
    expect((await sefariaAsset(A)).kind).toBe("found");
    expect(sefaria.assetRequests).toHaveLength(1);
    expect(await sefariaAsset(A, { fresh: true })).toEqual(GONE);
    expect(await sefariaAsset(A), "the fresh answer replaced the kept one").toEqual(GONE);
    expect(sefaria.assetRequests).toHaveLength(2);
    sefaria.setAsset(fakeAsset(A, [V1]));
    vi.setSystemTime(NOW + 59_999);
    expect((await sefariaAsset(A)).kind).toBe("found");
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("keeps the answer to the later of two asks, and counts its 30 seconds from the ask", async () => {
    const { sefariaAsset } = await seam();
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const hold = () => {
      let release = () => undefined as void;
      sefaria.failAssets({ kind: "hold", until: new Promise<void>((resolve) => (release = resolve)) });
      return () => release();
    };
    sefaria.setAsset(fakeAsset(A, [V1]));
    const releaseFirst = hold();
    const first = sefariaAsset(A);
    await vi.waitFor(() => expect(sefaria.assetRequests).toHaveLength(1));
    sefaria.failAssets(null);
    sefaria.removeAsset(A);
    expect(await sefariaAsset(A, { fresh: true })).toEqual(GONE);
    releaseFirst();
    expect((await first).kind).toBe("found");
    expect(await sefariaAsset(A), "the earlier ask, answered later, is not kept").toEqual(GONE);

    vi.setSystemTime(NOW + 60_000);
    const releaseNext = hold();
    const next = sefariaAsset(A);
    await vi.waitFor(() => expect(sefaria.assetRequests).toHaveLength(3));
    sefaria.failAssets(null);
    sefaria.setAsset(fakeAsset(A, [V1]));
    vi.setSystemTime(NOW + 62_000);
    releaseNext();
    expect(await next).toEqual(GONE);
    vi.setSystemTime(NOW + 89_999);
    expect(await sefariaAsset(A)).toEqual(GONE);
    vi.setSystemTime(NOW + 90_000);
    expect((await sefariaAsset(A)).kind).toBe("found");
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("does not lose a kept answer to a failure", async () => {
    const { sefariaAsset } = await seam();
    sefaria.setAsset(fakeAsset(A, [V1]));
    expect((await sefariaAsset(A)).kind).toBe("found");
    sefaria.failAssets(answers("boom", 500));
    expect(await sefariaAsset(A, { fresh: true })).toEqual(UNAVAILABLE);
    expect((await sefariaAsset(A)).kind).toBe("found");
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("keeps a limited number of answers, the oldest leaving first", async () => {
    const { sefariaAssets, SEFARIA_ASSETS_CACHE_MAX } = await seam();
    const ids = Array.from({ length: SEFARIA_ASSETS_CACHE_MAX + 1 }, (_, i) => uuid(10_000 + i));
    for (let i = 0; i < ids.length; i += 100) await sefariaAssets(ids.slice(i, i + 100));
    expect(sefaria.assetRequests).toHaveLength(ids.length);
    await sefariaAssets([ids.at(-1)!]);
    expect(sefaria.assetRequests).toHaveLength(ids.length);
    await sefariaAssets(ids.slice(0, 1));
    expect(sefaria.assetRequests).toHaveLength(ids.length + 1);
  });
});

describe("spec 114: a person's profile on Voices", () => {
  const PERSON = 4242;
  const B = uuid(2);
  const AUTHOR = "/profile/test-author";
  const by = (id: string, profileUrl: string, over: Partial<FakeAsset> = {}): FakeAsset => {
    const asset = fakeAsset(id, [V1], { visibility: "public", ...over });
    return { ...asset, author: { ...asset.author, profileUrl } };
  };
  const profile = async () => {
    const m = (await seam()) as Partial<typeof import("./sefaria-assets")>;
    expect(m.sefariaProfilePath, "sefariaProfilePath").toBeTypeOf("function");
    return m.sefariaProfilePath!;
  };

  // @ac 114/AC-006
  // @feature FEED-082 Posts and profiles use the assets Sefaria stores
  it("is the author of the person's first public asset, asked for as nobody", async () => {
    const pathOf = await profile();
    sefaria.setAsset(by(A, AUTHOR));
    sefaria.setAsset(by(B, "/profile/another"));
    sefaria.setUserAssets(PERSON, [A, B]);
    expect(await pathOf(PERSON)).toBe(AUTHOR);
    expect(sefaria.assetRequests.map((r) => r.id)).toEqual([A]);
    const asked = [...sefaria.userRequests, ...sefaria.assetRequests].map((r) => r.headers);
    expect([sefaria.userRequests.map((r) => r.id), asked.map((x) => [x.authorization, x.cookie])]).toEqual([
      [String(PERSON)],
      Array(2).fill([undefined, undefined]),
    ]);
  });

  // @ac 114/AC-006
  // @feature FEED-082 Posts and profiles use the assets Sefaria stores
  it("is the profile Sefaria names in the list itself, if that is a profile's path", async () => {
    const pathOf = await profile();
    sefaria.setUserAssets(PERSON, [], { profileUrl: "/profile/from-the-list" });
    expect(await pathOf(PERSON)).toBe("/profile/from-the-list");
    expect(sefaria.assetRequests).toEqual([]);

    sefaria.setAsset(by(A, AUTHOR));
    const unusable = ["https://evil.example/profile/x", "//evil.example", "/profile/..", "/profile/x?next=y", "", 7, null];
    for (const [i, profileUrl] of unusable.entries()) {
      sefaria.setUserAssets(PERSON + 1 + i, [A], { profileUrl });
      expect(await pathOf(PERSON + 1 + i), String(profileUrl)).toBe(AUTHOR);
    }
  });

  // @ac 114/AC-006
  // @feature FEED-082 Posts and profiles use the assets Sefaria stores
  it("is unknown when nothing is public, Sefaria fails, or no path is a profile's", async () => {
    const pathOf = await profile();
    let person = PERSON;
    /** Each case is another person, so that no kept answer is used. */
    const next = (assetIds: string[] = [A]) => {
      sefaria.setUserAssets(++person, assetIds);
      return pathOf(person);
    };
    sefaria.setAsset(by(A, AUTHOR, { visibility: "unlisted" }));
    expect([await next([]), await next()], "nothing public").toEqual([null, null]);
    sefaria.setAsset(by(A, "https://evil.example/profile/x"));
    expect(await next(), "another site's address").toBeNull();
    const { resetSefariaAssets } = await import("./sefaria-assets");
    resetSefariaAssets();
    sefaria.setAsset(by(A, AUTHOR));

    const row = { id: A, title: "The Seven Days" };
    const lists: Record<string, FakeAssetFailure> = {
      "an error": answers({ assets: [row] }, 500),
      "not found": answers({ error: { code: "asset.not_found" } }, 404),
      "a redirect": answers({ assets: [row] }, 302, { location: `${sefaria.origin}/api/assets/user/1` }),
      "not JSON": answers("{"),
      "no list": answers({ assets: "none" }),
      "an id that is no id": answers({ assets: [{ ...row, id: "../user/1" }] }),
      "more than the size limit": answers({ assets: [row], padding: "x".repeat(1024 * 1024) }),
    };
    for (const [name, failure] of Object.entries(lists)) {
      sefaria.failUsers(failure);
      expect(await next(), name).toBeNull();
    }
    expect(sefaria.assetRequests.filter((r) => r.id !== A)).toEqual([]);
    sefaria.failUsers(null);
    sefaria.failAssets(answers("boom", 500));
    expect(await next(), "the asset cannot be asked").toBeNull();
    sefaria.failAssets(null);
    expect(await next(), "and now it can").toBe(AUTHOR);
  });

  // @ac 114/AC-006
  // @feature FEED-082 Posts and profiles use the assets Sefaria stores
  it("gives up after 3 seconds for the list and the asset together", async () => {
    const pathOf = await profile();
    sefaria.setAsset(by(A, AUTHOR));
    sefaria.setUserAssets(PERSON, [A]);
    sefaria.failUsers({ kind: "hold", until: new Promise((done) => setTimeout(done, 2_000)) });
    sefaria.failAssets({ kind: "hang" });
    const started = performance.now();
    expect(await pathOf(PERSON)).toBeNull();
    expect(performance.now() - started).toBeLessThan(4_500);
    expect(sefaria.assetRequests, "the asset was asked for").toHaveLength(1);
  });

  // @ac 114/AC-006
  // @feature FEED-082 Posts and profiles use the assets Sefaria stores
  it("is kept for 30 seconds and a failure for 5, for that person only", async () => {
    const pathOf = await profile();
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    sefaria.setAsset(by(A, AUTHOR));
    sefaria.setUserAssets(PERSON, [A]);
    sefaria.failUsers(answers("boom", 500));
    expect(await pathOf(PERSON)).toBeNull();
    sefaria.failUsers(null);
    vi.setSystemTime(NOW + 4_999);
    expect(await pathOf(PERSON)).toBeNull();
    expect(sefaria.userRequests).toHaveLength(1);
    vi.setSystemTime(NOW + 5_000);
    expect(await pathOf(PERSON)).toBe(AUTHOR);

    sefaria.setUserAssets(PERSON, []);
    vi.setSystemTime(NOW + 34_999);
    expect([await pathOf(PERSON), await pathOf(PERSON + 1)]).toEqual([AUTHOR, null]);
    vi.setSystemTime(NOW + 35_000);
    expect(await pathOf(PERSON)).toBeNull();
    expect(sefaria.userRequests.map((r) => Number(r.id) - PERSON)).toEqual([0, 0, 1, 0]);
  });

  // @ac 114/AC-006
  // @feature FEED-082 Posts and profiles use the assets Sefaria stores
  it("logs a failure by its reason, never whose profile it was", async () => {
    const pathOf = await profile();
    sefaria.failUsers(answers("boom", 500));
    await pathOf(PERSON);
    sefaria.failUsers(answers({ assets: "none" }));
    await pathOf(PERSON + 1);
    const logged = lines.map((l) => {
      const { msg, reason, status, ...rest } = JSON.parse(l) as Record<string, unknown>;
      return [msg, reason, status, Object.keys(rest).sort()];
    });
    expect(logged).toEqual([
      ["asset.source_unavailable", "status", 500, ["level", "time"]],
      ["asset.source_unavailable", "schema", undefined, ["level", "time"]],
    ]);
  });
});
