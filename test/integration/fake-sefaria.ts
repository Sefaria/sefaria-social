// A fake of Sefaria's ref expansion, by its real HTTP surface (spec 060; tests rule 4): `POST /api/refs/expand` with
// `{"refs": [...]}` answers `{"results": [{input, ok: true, ref, heRef, sectionRefs, segmentRefs} | {input, ok: false, error}]}`.
// It knows Genesis and Exodus, 50 and 40 chapters of 31 verses each, in the forms "Book C", "Book C:V" and "Book C:V-W"
// (a range may cross chapters: "Book C:V-D:W"), any case. A test can make it fail (`mode`).
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const BOOKS: Record<string, { he: string; chapters: number }> = {
  genesis: { he: "בראשית", chapters: 50 },
  exodus: { he: "שמות", chapters: 40 },
};
const VERSES = 31;
const REF = /^\s*([A-Za-z]+)\s+(\d+)(?::(\d+))?(?:\s*-\s*(?:(\d+):)?(\d+))?\s*$/;

type Result =
  | { input: string; ok: true; ref: string; heRef: string; sectionRefs: string[]; segmentRefs: string[] }
  | { input: string; ok: false; error: string };

export function expandOne(input: string): Result {
  const m = REF.exec(input);
  const book = m ? BOOKS[m[1]!.toLowerCase()] : undefined;
  if (!m || !book) return { input, ok: false, error: `Could not find title in "${input}"` };
  const name = m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase();
  const c1 = Number(m[2]);
  const v1 = m[3] ? Number(m[3]) : 1;
  const c2 = m[4] ? Number(m[4]) : c1;
  const v2 = m[5] ? Number(m[5]) : m[3] ? v1 : VERSES;
  const bad = [c1, c2].some((c) => c < 1 || c > book.chapters) || [v1, v2].some((v) => v < 1 || v > VERSES);
  if (bad || c2 < c1 || (c2 === c1 && v2 < v1)) return { input, ok: false, error: `"${input}" is not a valid ref` };
  const segmentRefs: string[] = [];
  const sectionRefs: string[] = [];
  for (let c = c1; c <= c2; c++) {
    sectionRefs.push(`${name} ${c}`);
    for (let v = c === c1 ? v1 : 1; v <= (c === c2 ? v2 : VERSES); v++) segmentRefs.push(`${name} ${c}:${v}`);
  }
  const ref = !m[3]
    ? `${name} ${c1}`
    : c1 === c2
      ? v1 === v2
        ? `${name} ${c1}:${v1}`
        : `${name} ${c1}:${v1}-${v2}`
      : `${name} ${c1}:${v1}-${c2}:${v2}`;
  return { input, ok: true, ref, heRef: `${book.he} ${ref.slice(name.length + 1)}`, sectionRefs, segmentRefs };
}

/** An asset as Sefaria's `GET /api/assets/<id>` answers it to anyone. Times, hashes and sizes are fixed. */
export interface FakeAsset {
  id: string;
  title: string;
  description: string;
  lang: string | null;
  sourceUrl: string | null;
  author: { name: string; profileId: null; profileUrl: string; verified: boolean };
  visibility: "private" | "unlisted" | "public";
  currentVersionId: string | null;
  sidebarVersionId: string | null;
  versions: {
    id: string;
    n: number;
    sha256: string;
    bytes: number;
    createdAt: string;
    contentUrl: string | null;
    outsideAddresses?: string[] | null;
  }[];
  manifest: { v: 1; title: string; description: string; lang: string | null; refs: { ref: string }[] } | null;
  createdAt: string;
  updatedAt: string;
  /** Sefaria tells only the owner. */
  hidden?: boolean;
}

const AT = "2026-01-02T03:04:05.678901+00:00";

/** An unlisted asset with these versions, the last one current; `over` replaces any field. */
export function fakeAsset(id: string, versionIds: string[], over: Partial<FakeAsset> = {}): FakeAsset {
  const title = over.title ?? "The Seven Days";
  const description = over.description ?? "A scrolling story of creation.";
  return {
    id,
    title,
    description,
    lang: "en",
    sourceUrl: null,
    author: { name: "Test Author", profileId: null, profileUrl: "/profile/test-author", verified: false },
    visibility: "unlisted",
    currentVersionId: versionIds.at(-1) ?? null,
    sidebarVersionId: null,
    versions: versionIds.map((v, i) => ({
      id: v,
      n: i + 1,
      sha256: "0".repeat(64),
      bytes: 1000,
      createdAt: AT,
      contentUrl: `https://assets.example/${v}`,
    })),
    manifest: { v: 1, title, description, lang: "en", refs: [{ ref: "Genesis 1:1-5" }] },
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

/**
 * What the asset route does instead of answering: `reply` sends this status, body and headers (a string body goes as it is);
 * `hang` never answers; `stall` sends the headers and half a body, then nothing; `hold` answers when the promise resolves, with
 * the asset as it was when the request came.
 */
export type FakeAssetFailure =
  | { kind: "reply"; status: number; body: unknown; headers?: Record<string, string> }
  | { kind: "hang" }
  | { kind: "stall" }
  | { kind: "hold"; until: Promise<void> };

export interface FakeSefaria {
  origin: string;
  /** "ok" answers; "error" answers 500; "garbage" answers 200 with a body that is not the schema. */
  mode: "ok" | "error" | "garbage";
  /** The refs asked for, per request. */
  requests: string[][];
  /** Store an asset, or replace it. A private or hidden one is answered as Sefaria does to a stranger: 404. */
  setAsset: (asset: FakeAsset) => void;
  removeAsset: (id: string) => void;
  /** Make every asset request fail this way; null answers again. */
  failAssets: (failure: FakeAssetFailure | null) => void;
  /** Every request for an asset, in order: its id and the headers it came with. */
  assetRequests: { id: string; headers: IncomingHttpHeaders }[];
  /** The most asset requests that were open at the same time. */
  assetRequestsAtOnce: number;
  /** Whose these assets are, in the order `GET /api/assets/user/<id>` lists the public ones; `more` adds fields to that answer. */
  setUserAssets: (userId: number, assetIds: string[], more?: Record<string, unknown>) => void;
  /** Make every request for a person's assets fail this way; null answers again. */
  failUsers: (failure: FakeAssetFailure | null) => void;
  /** Every request for a person's assets, in order: whose, and the headers it came with. */
  userRequests: { id: string; headers: IncomingHttpHeaders }[];
  close: () => Promise<void>;
}

export async function startFakeSefaria(): Promise<FakeSefaria> {
  const assets = new Map<string, FakeAsset>();
  const users = new Map<string, { assetIds: string[]; more: Record<string, unknown> }>();
  let assetFailure: FakeAssetFailure | null = null;
  let userFailure: FakeAssetFailure | null = null;
  let open = 0;
  const fake: FakeSefaria = {
    origin: "",
    mode: "ok",
    requests: [],
    setAsset: (asset) => void assets.set(asset.id, asset),
    removeAsset: (id) => void assets.delete(id),
    failAssets: (failure) => void (assetFailure = failure),
    assetRequests: [],
    assetRequestsAtOnce: 0,
    setUserAssets: (userId, assetIds, more = {}) => void users.set(String(userId), { assetIds, more }),
    failUsers: (failure) => void (userFailure = failure),
    userRequests: [],
    close: async () => undefined,
  };
  const reply = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  /** Do what the failure says; false when the answer itself is still to be sent. */
  const failed = async (res: ServerResponse, failure: FakeAssetFailure | null): Promise<boolean> => {
    if (failure?.kind === "hold") await failure.until;
    if (failure?.kind === "stall") {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"id":');
    }
    if (failure?.kind === "reply") reply(res, failure.status, failure.body, failure.headers);
    return failure !== null && failure.kind !== "hold";
  };
  const answerUser = async (res: ServerResponse, userId: string, failure: FakeAssetFailure | null) => {
    if (await failed(res, failure)) return;
    const { assetIds, more } = users.get(userId) ?? { assetIds: [], more: {} };
    const listed = assetIds.flatMap((id) => assets.get(id) ?? []).filter((a) => a.visibility === "public" && !a.hidden);
    const rows = listed.map(({ id, title, description, manifest, updatedAt }) => ({
      id,
      title,
      description,
      refs: (manifest?.refs ?? []).map((r) => r.ref),
      updatedAt,
    }));
    reply(res, 200, { assets: rows, ...more });
  };
  const answerAsset = async (res: ServerResponse, asset: FakeAsset | undefined, failure: FakeAssetFailure | null) => {
    if (await failed(res, failure)) return;
    if (!asset || asset.visibility === "private" || asset.hidden)
      return reply(res, 404, { error: { code: "asset.not_found", message: "There is no such asset." } });
    reply(res, 200, asset);
  };
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString("utf8")));
    req.on("end", () => {
      const user = /^\/api\/assets\/user\/(\d+)$/.exec(req.url ?? "");
      if (req.method === "GET" && user) {
        fake.userRequests.push({ id: user[1]!, headers: req.headers });
        return void answerUser(res, user[1]!, userFailure);
      }
      const asset = /^\/api\/assets\/([^/?#]+)$/.exec(req.url ?? "");
      if (req.method === "GET" && asset) {
        fake.assetRequests.push({ id: asset[1]!, headers: req.headers });
        fake.assetRequestsAtOnce = Math.max(fake.assetRequestsAtOnce, ++open);
        res.on("close", () => void open--);
        // One turn later, so that requests sent together are counted together.
        const [stored, failure] = [assets.get(asset[1]!), assetFailure];
        return void setTimeout(() => void answerAsset(res, stored, failure), 5);
      }
      if (req.method !== "POST" || req.url !== "/api/refs/expand") return void res.writeHead(404).end();
      if (fake.mode === "error") return void res.writeHead(500).end("boom");
      if (fake.mode === "garbage") {
        res.writeHead(200, { "content-type": "application/json" });
        return void res.end(JSON.stringify({ results: [{ nope: true }] }));
      }
      const body = JSON.parse(raw) as { refs: string[] };
      fake.requests.push(body.refs);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ results: body.refs.map(expandOne) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections(); // a hanging asset request would hold it open
    });
  return fake;
}

/** A Claude asset file declaring these refs (and an optional title and description). */
export function assetHtml(
  refs: (string | { ref: string; label?: string })[],
  opts: { title?: string; description?: string; extra?: string } = {},
): string {
  const manifest = {
    v: 1,
    title: opts.title ?? "The Seven Days",
    description: opts.description ?? "A scrolling story of creation, tied to Genesis 1.",
    lang: "en",
    refs: refs.map((r) => (typeof r === "string" ? { ref: r } : r)),
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${manifest.title}</title>
<script type="application/json" id="sefaria-asset">${JSON.stringify(manifest)}</script>
</head><body><main id="scene"></main><script>document.getElementById("scene").textContent = "Day one";${opts.extra ?? ""}</script></body></html>
`;
}
