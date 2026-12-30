// The assets Sefaria stores (spec 114): the only code that asks Sefaria for one, `GET <SEFARIA_API_ORIGIN>/api/assets/<id>`, with
// no token or cookie, so Sefaria answers as to anyone. An answer is `found`, `gone` (deleted, taken down or private) or
// `unavailable`: no answer in 3 seconds, an error, or an answer of another shape, never a guess. Answers are kept in memory for 30
// seconds and failures for 5. Never call this inside a database transaction. Tests fake Sefaria by this HTTP surface
// (test/integration/fake-sefaria.ts).
import { z } from "zod";
import { getConfig } from "../config";
import { log } from "../log/logger";

/** The time limit for everything asked in one call. */
export const SEFARIA_ASSETS_TIMEOUT_MS = 3_000;
export const SEFARIA_ASSETS_CACHE_MAX = 500;
const AT_ONCE = 10;
const KEEP_ANSWER_MS = 30_000;
const KEEP_FAILURE_MS = 5_000;
const MAX_ANSWER_BYTES = 1024 * 1024;
// Well above what Sefaria allows (100 refs, 400 characters a ref) or a person reaches (20 versions a day).
const MAX_REFS = 500;
const MAX_REF_LENGTH = 1_000;
const MAX_VERSIONS = 5_000;

/**
 * A version's content address: http(s), with no credentials, query or fragment, ending in the version's id. The shiur service
 * appends a grant for open network access to it, so an address that already carries anything more is refused.
 */
function plainAddress(address: string, versionId: string): string | null {
  if (/[?#]/.test(address) || !URL.canParse(address)) return null;
  const url = new URL(address);
  const plain = /^https?:$/.test(url.protocol) && !url.username && !url.password && url.pathname.endsWith(`/${versionId}`);
  return plain ? url.href : null;
}

const Version = z
  .object({
    id: z.uuid(),
    n: z.int().positive(),
    contentUrl: z.string().nullable(),
    outsideAddresses: z.array(z.string()).nullish(),
  })
  .transform(({ id, n, contentUrl, outsideAddresses }, ctx) => {
    const address = contentUrl === null ? null : plainAddress(contentUrl, id);
    if (contentUrl !== null && address === null) ctx.addIssue({ code: "custom", message: "not a version's address" });
    return { id, n, contentUrl: address, outsideContent: (outsideAddresses ?? []).length > 0 };
  });

const Author = z.object({
  name: z.string().max(500),
  /** `/profile/<slug>` on Voices; anything else is dropped, so nobody links to it. A slug of dots would be the folder above. */
  profileUrl: z
    .string()
    .regex(/^\/profile\/(?!(?:\.|%2[eE]){1,2}$)[^/?#\\\s]+$/)
    .nullable()
    .catch(null),
});

/** What Social uses of Sefaria's answer. Fields not named here pass and are dropped. */
const Asset = z
  .object({
    id: z.uuid(),
    title: z.string().min(1).max(500),
    description: z.string().max(5_000),
    author: Author,
    currentVersionId: z.uuid().nullable(),
    versions: z.array(Version).max(MAX_VERSIONS),
    manifest: z.object({ refs: z.array(z.object({ ref: z.string().min(1).max(MAX_REF_LENGTH) })).max(MAX_REFS) }).nullable(),
  })
  .refine((a) => a.currentVersionId === null || a.versions.some((v) => v.id === a.currentVersionId))
  .transform(({ manifest, ...asset }) => ({
    ...asset,
    /** The refs of the current version; Sefaria does not answer another version's. */
    currentRefs: (manifest?.refs ?? []).map((r) => r.ref),
  }));

/** Who may see it, read first: a private asset's content address is signed, so the rest need not match. */
const Standing = z.object({
  id: z.uuid(),
  visibility: z.enum(["private", "unlisted", "public"]),
  hidden: z.boolean().nullish(),
});

const NotFound = z.object({ error: z.object({ code: z.literal("asset.not_found") }) });

export type SefariaAsset = z.infer<typeof Asset>;
export type SefariaAssetAnswer = { kind: "found"; asset: SefariaAsset } | { kind: "gone" } | { kind: "unavailable" };

const GONE: SefariaAssetAnswer = { kind: "gone" };
const UNAVAILABLE: SefariaAssetAnswer = { kind: "unavailable" };

const kept = new Map<string, { answer: SefariaAssetAnswer; until: number; turn: number }>();
let turns = 0;

function recall(id: string): SefariaAssetAnswer | undefined {
  const entry = kept.get(id);
  return entry && Date.now() < entry.until ? entry.answer : undefined;
}

/**
 * Keep an answer, the oldest leaving first. An answer still kept gives way only to one asked for later (`turn`), and never to a
 * failure, which says nothing about the asset. An answer's time counts from when it was asked for, so a change in Sefaria shows
 * within it; a failure's from now, since it may itself have taken the whole time limit.
 */
function keep(id: string, answer: SefariaAssetAnswer, askedAt: number, turn: number): void {
  const failed = answer.kind === "unavailable";
  const current = recall(id);
  if (current && (failed || (current.kind !== "unavailable" && kept.get(id)!.turn > turn))) return;
  kept.delete(id);
  kept.set(id, { answer, until: failed ? Date.now() + KEEP_FAILURE_MS : askedAt + KEEP_ANSWER_MS, turn });
  for (const oldest of kept.keys()) {
    if (kept.size <= SEFARIA_ASSETS_CACHE_MAX) break;
    kept.delete(oldest);
  }
}

/** Forget every answer (tests). */
export function resetSefariaAssets(): void {
  kept.clear();
}

/** The body as JSON; undefined when it is over the size limit or not JSON. */
async function readJson(res: Response): Promise<unknown> {
  if (!res.body) return undefined;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ANSWER_BYTES) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    return undefined;
  }
}

/** Whether Sefaria stores the assets, not Social. */
export const assetsInSefaria = () => getConfig().ASSETS_SOURCE === "sefaria";

type Failure = "timeout" | "network" | "status" | "schema" | "error";

function unavailable(reason: Failure, fields: { status?: number; error?: string } = {}): SefariaAssetAnswer {
  log.warn("asset.source_unavailable", { reason, ...fields });
  return UNAVAILABLE;
}

async function ask(id: string, signal: AbortSignal): Promise<SefariaAssetAnswer> {
  const url = new URL(`/api/assets/${id}`, getConfig().SEFARIA_API_ORIGIN);
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      credentials: "omit",
      redirect: "manual",
      signal,
    });
    if (res.status !== 200 && res.status !== 404) {
      await res.body?.cancel();
      return unavailable("status", { status: res.status });
    }
    const body = await readJson(res);
    // Any other 404 is a route that is not there, not an asset that is not.
    if (res.status === 404) return NotFound.safeParse(body).success ? GONE : unavailable("status", { status: 404 });
    const standing = Standing.safeParse(body);
    if (!standing.success || standing.data.id !== id) return unavailable("schema");
    if (standing.data.visibility === "private" || standing.data.hidden) return GONE;
    const asset = Asset.safeParse(body);
    return asset.success ? { kind: "found", asset: asset.data } : unavailable("schema");
  } catch (e) {
    if (signal.aborted) return unavailable("timeout");
    // fetch reports a failed connection as a TypeError with its cause. Anything else is an error of ours: only its class is logged.
    if (e instanceof TypeError && e.cause !== undefined) return unavailable("network");
    return unavailable("error", { error: e instanceof Error ? e.constructor.name : typeof e });
  }
}

async function askAndKeep(id: string, signal: AbortSignal): Promise<SefariaAssetAnswer> {
  const [askedAt, turn] = [Date.now(), ++turns];
  // Past the time limit nothing more is asked, and what was not asked counts as failed, so the next answer does not wait again.
  const answer = signal.aborted ? UNAVAILABLE : await ask(id, signal);
  keep(id, answer, askedAt, turn);
  return answer;
}

/** Sefaria's own spelling of an id, or null for what cannot be an asset's id and must not reach the address. */
const assetId = (id: string) => (z.uuid().safeParse(id).success ? id.toLowerCase() : null);

/** One asset. `fresh` always asks Sefaria (a new pin or post), and what it answers is kept for others. */
export async function sefariaAsset(id: string, opts: { fresh?: boolean } = {}): Promise<SefariaAssetAnswer> {
  const asked = assetId(id);
  if (!asked) return GONE;
  const remembered = opts.fresh ? undefined : recall(asked);
  return remembered ?? askAndKeep(asked, AbortSignal.timeout(SEFARIA_ASSETS_TIMEOUT_MS));
}

/** Many assets under one time limit, each asked for once, at most 10 at a time. Every id asked is a key of the answer. */
export async function sefariaAssets(ids: readonly string[]): Promise<Map<string, SefariaAssetAnswer>> {
  const answers = new Map<string, SefariaAssetAnswer>();
  const missing: string[] = [];
  for (const id of new Set(ids.map(assetId))) {
    if (!id) continue;
    const remembered = recall(id);
    if (remembered) answers.set(id, remembered);
    else missing.push(id);
  }
  if (missing.length > 0) {
    const signal = AbortSignal.timeout(SEFARIA_ASSETS_TIMEOUT_MS);
    const queue = missing.values();
    const work = async () => {
      for (const id of queue) answers.set(id, await askAndKeep(id, signal));
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, missing.length) }, work));
  }
  return new Map(ids.map((id) => [id, answers.get(assetId(id) ?? "") ?? GONE]));
}
