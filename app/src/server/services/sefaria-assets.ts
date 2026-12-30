// The assets Sefaria stores (spec 114): the only code that asks Sefaria for one, `GET <SEFARIA_API_ORIGIN>/api/assets/<id>`, or for
// a person's, `/api/assets/user/<Sefaria user id>`, with no token or cookie, so Sefaria answers as to anyone. An answer is `found`,
// `gone` (deleted, taken down or private) or `unavailable`: no answer in 3 seconds, an error, or an answer of another shape, never
// a guess. Answers are kept in memory for 30 seconds and failures for 5. Never call this inside a database transaction. Tests fake Sefaria by this HTTP surface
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

/** `/profile/<slug>` on Voices; anything else is dropped, so nobody links to it. A slug of dots would be the folder above. */
const ProfilePath = z
  .string()
  .regex(/^\/profile\/(?!(?:\.|%2[eE]){1,2}$)[^/?#\\\s]+$/)
  .nullable()
  .catch(null);

const Author = z.object({ name: z.string().max(500), profileUrl: ProfilePath });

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

const GONE = { kind: "gone" } as const;
const UNAVAILABLE = { kind: "unavailable" } as const;

/** A person's public assets, newest first. Only the first one's id is used, so nothing else of a row need match. */
const UserAssets = z.object({
  profileUrl: ProfilePath.optional(),
  assets: z.array(z.object({ id: z.uuid() })),
});
type ProfileAnswer = { kind: "known"; path: string | null } | { kind: "unavailable" };

let turns = 0;

/** What Sefaria answered, by the id asked for. */
class Kept<K, A extends { kind: string }> {
  readonly #entries = new Map<K, { answer: A; until: number; turn: number }>();

  recall(id: K): A | undefined {
    const entry = this.#entries.get(id);
    return entry && Date.now() < entry.until ? entry.answer : undefined;
  }

  /**
   * Keep an answer, the oldest leaving first. An answer still kept gives way only to one asked for later (`turn`), and never to a
   * failure, which says nothing about what was asked. An answer's time counts from when it was asked for, so a change in Sefaria
   * shows within it; a failure's from now, since it may itself have taken the whole time limit.
   */
  keep(id: K, answer: A, askedAt: number, turn: number): void {
    const failed = answer.kind === "unavailable";
    const current = this.recall(id);
    if (current && (failed || (current.kind !== "unavailable" && this.#entries.get(id)!.turn > turn))) return;
    this.#entries.delete(id);
    this.#entries.set(id, { answer, until: failed ? Date.now() + KEEP_FAILURE_MS : askedAt + KEEP_ANSWER_MS, turn });
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= SEFARIA_ASSETS_CACHE_MAX) break;
      this.#entries.delete(oldest);
    }
  }

  clear(): void {
    this.#entries.clear();
  }
}

const keptAssets = new Kept<string, SefariaAssetAnswer>();
const keptProfiles = new Kept<number, ProfileAnswer>();

/** Forget every answer (tests). */
export function resetSefariaAssets(): void {
  keptAssets.clear();
  keptProfiles.clear();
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

function unavailable(reason: Failure, fields: { status?: number; error?: string } = {}): typeof UNAVAILABLE {
  log.warn("asset.source_unavailable", { reason, ...fields });
  return UNAVAILABLE;
}

/** Ask Sefaria for a path under /api/assets/, and read a 200 with `read` or a 404 with `missing`; every failure is one answer. */
async function ask<A>(
  path: string,
  signal: AbortSignal,
  read: (body: unknown) => A | typeof UNAVAILABLE,
  missing: (body: unknown) => A | typeof UNAVAILABLE,
): Promise<A | typeof UNAVAILABLE> {
  const url = new URL(`/api/assets/${path}`, getConfig().SEFARIA_API_ORIGIN);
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
    return res.status === 404 ? missing(body) : read(body);
  } catch (e) {
    if (signal.aborted) return unavailable("timeout");
    // fetch reports a failed connection as a TypeError with its cause. Anything else is an error of ours: only its class is logged.
    if (e instanceof TypeError && e.cause !== undefined) return unavailable("network");
    return unavailable("error", { error: e instanceof Error ? e.constructor.name : typeof e });
  }
}

const askForAsset = (id: string, signal: AbortSignal): Promise<SefariaAssetAnswer> =>
  ask<SefariaAssetAnswer>(
    id,
    signal,
    (body) => {
      const standing = Standing.safeParse(body);
      if (!standing.success || standing.data.id !== id) return unavailable("schema");
      if (standing.data.visibility === "private" || standing.data.hidden) return GONE;
      const asset = Asset.safeParse(body);
      return asset.success ? { kind: "found", asset: asset.data } : unavailable("schema");
    },
    // Any other 404 is a route that is not there, not an asset that is not.
    (body) => (NotFound.safeParse(body).success ? GONE : unavailable("status", { status: 404 })),
  );

async function askAndKeep(id: string, signal: AbortSignal): Promise<SefariaAssetAnswer> {
  const [askedAt, turn] = [Date.now(), ++turns];
  // Past the time limit nothing more is asked, and what was not asked counts as failed, so the next answer does not wait again.
  const answer = signal.aborted ? UNAVAILABLE : await askForAsset(id, signal);
  keptAssets.keep(id, answer, askedAt, turn);
  return answer;
}

/** Sefaria's own spelling of an id, or null for what cannot be an asset's id and must not reach the address. */
const assetId = (id: string) => (z.uuid().safeParse(id).success ? id.toLowerCase() : null);

/** One asset. `fresh` always asks Sefaria (a new pin or post), and what it answers is kept for others. */
export async function sefariaAsset(id: string, opts: { fresh?: boolean } = {}): Promise<SefariaAssetAnswer> {
  const asked = assetId(id);
  if (!asked) return GONE;
  const remembered = opts.fresh ? undefined : keptAssets.recall(asked);
  return remembered ?? askAndKeep(asked, AbortSignal.timeout(SEFARIA_ASSETS_TIMEOUT_MS));
}

/** Many assets under one time limit, each asked for once, at most 10 at a time. Every id asked is a key of the answer. */
export async function sefariaAssets(ids: readonly string[]): Promise<Map<string, SefariaAssetAnswer>> {
  const answers = new Map<string, SefariaAssetAnswer>();
  const missing: string[] = [];
  for (const id of new Set(ids.map(assetId))) {
    if (!id) continue;
    const remembered = keptAssets.recall(id);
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

async function askForProfile(userId: number): Promise<ProfileAnswer> {
  const signal = AbortSignal.timeout(SEFARIA_ASSETS_TIMEOUT_MS);
  const list = await ask<z.infer<typeof UserAssets> & { kind: "listed" }>(
    `user/${userId}`,
    signal,
    (body) => {
      const parsed = UserAssets.safeParse(body);
      return parsed.success ? { kind: "listed", ...parsed.data } : unavailable("schema");
    },
    () => unavailable("status", { status: 404 }),
  );
  if (list.kind === "unavailable") return list;
  if (list.profileUrl) return { kind: "known", path: list.profileUrl };
  const first = list.assets[0];
  if (!first) return { kind: "known", path: null };
  // What is left of the time limit may be short, so a failure here is not kept as the asset's own.
  const answer = keptAssets.recall(first.id) ?? (await askForAsset(first.id, signal));
  return answer.kind === "found" ? { kind: "known", path: answer.asset.author.profileUrl } : UNAVAILABLE;
}

/**
 * The path of a person's profile on Voices, `/profile/<slug>`: what Sefaria names in the list of their public assets, else the
 * author of the first one, under one time limit. Null when nothing of theirs is public, or Sefaria does not say.
 */
export async function sefariaProfilePath(userId: number): Promise<string | null> {
  let answer = keptProfiles.recall(userId);
  if (!answer) {
    const [askedAt, turn] = [Date.now(), ++turns];
    answer = await askForProfile(userId);
    keptProfiles.keep(userId, answer, askedAt, turn);
  }
  return answer.kind === "known" ? answer.path : null;
}
