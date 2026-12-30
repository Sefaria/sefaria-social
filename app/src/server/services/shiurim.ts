// Shiurim (spec 063; Sefaria-Project LINKED_PANELS_AND_ASSETS_PLAN.md 6.1, D5, D8, D9): the shiur is the parent of its
// recordings and its Claude assets, each asset pinned at the version it was given with, so a recording replays with that
// version after the author saves a newer one. `teacher_user_id` is the owner (decision 0015 point 2). Unlisted (the default)
// and public shiurim open for anyone with the link; private ones only in their owner's list. With ASSETS_SOURCE=sefaria the pins
// name assets that Sefaria stores (spec 114, decision 0016).
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Identity } from "../auth/identity";
import { getDb, type Db } from "../db/client";
import { assetVersions, assets, profiles, rooms, sessionRecordings, shiurAssets, shiurim, userDisplay } from "../db/schema";
import { ApiError } from "../http/errors";
import { contentUrl, sefariaShiurUrl, shiurContentUrl } from "./asset-content";
import { holdAssetCopy } from "./asset-rows";
import type { StoredManifest } from "./claude-assets";
import { ensurePersonProfile, type Executor } from "./person-profile";
import { assetsInSefaria, sefariaAsset, sefariaAssets, type SefariaAsset, type SefariaAssetAnswer } from "./sefaria-assets";

export type Visibility = "private" | "unlisted" | "public";

export interface ShiurDto {
  id: string;
  title: string;
  visibility: Visibility;
  owner: { name: string; profileId: string | null };
  recordings: { id: string; title: string | null; startedAt: string; durationMs: number | null }[];
  assets: {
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
    outsideContent?: true;
  }[];
  /** Spec 114: only when there are some. */
  unavailableAssets?: {
    assetId: string;
    versionId: string;
    position: number;
    reason: "gone" | "source_unavailable";
    title: string | null;
  }[];
  createdAt: string;
  updatedAt: string;
}

const visibilityOf = (v: string): Visibility => (v === "public" || v === "unlisted" ? v : "private");

/** What is shown of a version. `refs` is null when they are not known. */
type Shown = { title: string; description: string; refs: string[] | null };
type AssetDto = ShiurDto["assets"][number];
type UnavailableDto = NonNullable<ShiurDto["unavailableAssets"]>[number];

/** A pin with what Social's own copy of the asset says of it; each null when Social has no copy. */
interface PinRow {
  pin: typeof shiurAssets.$inferSelect;
  hidden: boolean | null;
  n: number | null;
  manifest: unknown;
}
/** A shiur as the database has it: its answer without assets, and its pins in order. */
interface ShiurRows {
  shiur: Omit<ShiurDto, "assets" | "unavailableAssets">;
  pins: PinRow[];
}

const shownInManifest = (manifest: unknown): Shown => {
  const m = manifest as StoredManifest;
  return { title: m.title, description: m.description, refs: m.refs.map((r) => r.ref) };
};
/**
 * What Sefaria's answer says of a version. It has the title, description and refs of the current version only: another version
 * is called by the asset's title, and its refs are not known.
 */
const shownInAnswer = (asset: SefariaAsset, versionId: string): Shown => ({
  title: asset.title,
  description: asset.description,
  refs: versionId === asset.currentVersionId ? asset.currentRefs : null,
});

async function shiurRows(db: Executor, s: typeof shiurim.$inferSelect): Promise<ShiurRows> {
  const [p] = await db
    .select({ id: profiles.id, name: profiles.name })
    .from(profiles)
    .where(and(eq(profiles.userId, s.teacherUserId), eq(profiles.kind, "person")));
  const [d] = p
    ? []
    : await db.select({ name: userDisplay.name }).from(userDisplay).where(eq(userDisplay.userId, s.teacherUserId));
  const recordings = await db
    .select({
      id: sessionRecordings.id,
      title: sessionRecordings.title,
      startedAt: sessionRecordings.startedAt,
      durationMs: sessionRecordings.durationMs,
    })
    .from(sessionRecordings)
    .where(and(eq(sessionRecordings.shiurId, s.id), eq(sessionRecordings.status, "ready")))
    .orderBy(asc(sessionRecordings.startedAt));
  const pins = await db
    .select({ pin: shiurAssets, hidden: assets.hidden, n: assetVersions.n, manifest: assetVersions.manifest })
    .from(shiurAssets)
    .leftJoin(assets, eq(assets.id, shiurAssets.assetId))
    .leftJoin(assetVersions, and(eq(assetVersions.id, shiurAssets.versionId), eq(assetVersions.assetId, shiurAssets.assetId)))
    .where(eq(shiurAssets.shiurId, s.id))
    .orderBy(asc(shiurAssets.position));
  return {
    shiur: {
      id: s.id,
      title: s.title,
      visibility: visibilityOf(s.visibility),
      owner: { name: p?.name ?? d?.name ?? "Sefaria learner", profileId: p?.id ?? null },
      recordings: recordings.map((r) => ({
        id: r.id,
        title: r.title,
        startedAt: r.startedAt.toISOString(),
        durationMs: r.durationMs,
      })),
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    },
    pins,
  };
}

const assetDto = (
  pin: PinRow["pin"],
  n: number,
  shown: Shown,
  urls: { contentUrl: string; shiurUrl: string | null },
): AssetDto => ({
  assetId: pin.assetId,
  versionId: pin.versionId,
  n,
  title: shown.title,
  description: shown.description,
  refs: shown.refs ?? [],
  firstRef: shown.refs?.[0] ?? "",
  position: pin.position,
  ...urls,
});

/** The pinned assets that Social stores; one that is hidden or not there is left out. */
const socialAssets = (shiurId: string, pins: PinRow[]): AssetDto[] =>
  pins.flatMap(({ pin, hidden, n, manifest }) =>
    hidden === false && n !== null
      ? [
          assetDto(pin, n, shownInManifest(manifest), {
            contentUrl: contentUrl(pin.versionId),
            shiurUrl: shiurContentUrl(shiurId, pin.versionId),
          }),
        ]
      : [],
  );

/** One pin of an asset that Sefaria stores: what can be opened, or why it cannot be. */
function sefariaPin(
  shiurId: string,
  row: PinRow,
  answer: SefariaAssetAnswer,
): { asset: AssetDto } | { unavailable: UnavailableDto } {
  const { pin, hidden, n, manifest } = row;
  const unavailable = (reason: UnavailableDto["reason"], title: string | null) => ({
    unavailable: { assetId: pin.assetId, versionId: pin.versionId, position: pin.position, reason, title },
  });
  const version = answer.kind === "found" ? answer.asset.versions.find((v) => v.id === pin.versionId) : undefined;
  // Social's own takedown still holds: the asset is not opened, and its title is not shown.
  if (hidden || answer.kind === "gone" || (answer.kind === "found" && !version)) return unavailable("gone", null);
  const kept: Shown | null =
    pin.title !== null
      ? { title: pin.title, description: pin.description ?? "", refs: pin.refs }
      : n !== null
        ? shownInManifest(manifest) // pinned while Social stored it
        : null;
  const shown = kept ?? (answer.kind === "found" ? shownInAnswer(answer.asset, pin.versionId) : null);
  if (!version?.contentUrl || !shown) return unavailable("source_unavailable", shown?.title ?? null);
  const urls = { contentUrl: version.contentUrl, shiurUrl: sefariaShiurUrl(version.contentUrl, shiurId, version.id) };
  return {
    asset: { ...assetDto(pin, version.n, shown, urls), ...(version.outsideContent ? { outsideContent: true as const } : {}) },
  };
}

/**
 * The answers for these shiurim. Where Sefaria stores the assets it is asked for all their pins together, so call this after any
 * transaction has committed.
 */
async function shiurDtos(rows: ShiurRows[]): Promise<ShiurDto[]> {
  if (!assetsInSefaria()) return rows.map(({ shiur, pins }) => ({ ...shiur, assets: socialAssets(shiur.id, pins) }));
  const answers = await sefariaAssets(rows.flatMap(({ pins }) => pins.map(({ pin }) => pin.assetId)));
  return rows.map(({ shiur, pins }) => {
    const given = pins.map((row) => sefariaPin(shiur.id, row, answers.get(row.pin.assetId)!));
    const unavailableAssets = given.flatMap((g) => ("unavailable" in g ? [g.unavailable] : []));
    return {
      ...shiur,
      assets: given.flatMap((g) => ("asset" in g ? [g.asset] : [])),
      ...(unavailableAssets.length ? { unavailableAssets } : {}),
    };
  });
}

const shiurDto = async (rows: ShiurRows): Promise<ShiurDto> => (await shiurDtos([rows]))[0]!;

/** Create a shiur the caller owns, optionally with one of their recordings (spec 063 AC-001). */
export async function createShiur(
  identity: Identity,
  input: { title: string; visibility?: Visibility; recordingId?: string },
  db: Db = getDb(),
): Promise<ShiurDto> {
  const rows = await db.transaction(async (tx) => {
    if (input.recordingId) {
      const [own] = await tx
        .select({ id: sessionRecordings.id })
        .from(sessionRecordings)
        .where(and(eq(sessionRecordings.id, input.recordingId), eq(sessionRecordings.ownerUserId, identity.userId)))
        .for("update"); // spec 079: the lock finishing a recording takes, so the two ways of making its shiur are ordered
      if (!own) throw new ApiError(404, "recording.not_found");
    }
    await ensurePersonProfile(tx, identity);
    const [s] = await tx
      .insert(shiurim)
      .values({ teacherUserId: identity.userId, title: input.title, visibility: input.visibility ?? "unlisted" })
      .returning();
    if (input.recordingId)
      await tx.update(sessionRecordings).set({ shiurId: s!.id }).where(eq(sessionRecordings.id, input.recordingId));
    return shiurRows(tx, s!);
  });
  return shiurDto(rows);
}

/**
 * Spec 079 AC-001/AC-002: a recording that has just become ready gets its shiur, inside the transaction that made it ready.
 * A recording already in a shiur is left alone, so a second call makes no second shiur. The shiur is unlisted, the
 * recorder's, titled with the recording's title or else its room's.
 */
export async function shiurForRecording(
  tx: Executor,
  recording: { id: string; ownerUserId: number; roomId: string; title: string | null },
): Promise<void> {
  const [row] = await tx
    .select({ shiurId: sessionRecordings.shiurId })
    .from(sessionRecordings)
    .where(eq(sessionRecordings.id, recording.id))
    .for("update");
  if (!row || row.shiurId) return;
  const [display] = await tx
    .select({ name: userDisplay.name })
    .from(userDisplay)
    .where(eq(userDisplay.userId, recording.ownerUserId));
  await ensurePersonProfile(tx, { userId: recording.ownerUserId, name: display?.name ?? "", picture: null, staff: false });
  let title = recording.title?.trim() || "";
  if (!title) {
    const [room] = await tx.select({ title: rooms.title }).from(rooms).where(eq(rooms.id, recording.roomId));
    title = room?.title.trim() || "Recorded session";
  }
  const [s] = await tx
    .insert(shiurim)
    .values({ teacherUserId: recording.ownerUserId, title, visibility: "unlisted" })
    .returning({ id: shiurim.id });
  await tx.update(sessionRecordings).set({ shiurId: s!.id }).where(eq(sessionRecordings.id, recording.id));
}

/** The caller's own shiurim, newest first. */
export async function listMyShiurim(identity: Identity, db: Db = getDb()): Promise<{ shiurim: ShiurDto[] }> {
  const rows = await db
    .select()
    .from(shiurim)
    .where(eq(shiurim.teacherUserId, identity.userId))
    .orderBy(desc(shiurim.createdAt))
    .limit(200);
  const out: ShiurRows[] = [];
  for (const s of rows) out.push(await shiurRows(db, s));
  return { shiurim: await shiurDtos(out) };
}

/** An unlisted or public shiur for anyone (spec 063 AC-002); private or unknown is 404. */
export async function getShiur(shiurId: string, db: Db = getDb()): Promise<ShiurDto> {
  const [s] = await db
    .select()
    .from(shiurim)
    .where(and(eq(shiurim.id, shiurId), inArray(shiurim.visibility, ["unlisted", "public"])));
  if (!s) throw new ApiError(404, "shiur.not_found");
  return shiurDto(await shiurRows(db, s));
}

async function ownShiur(db: Executor, identity: Identity, shiurId: string) {
  const [s] = await db
    .select()
    .from(shiurim)
    .where(and(eq(shiurim.id, shiurId), eq(shiurim.teacherUserId, identity.userId)));
  if (!s) throw new ApiError(404, "shiur.not_found");
  return s;
}

/** Spec 079 AC-003/AC-004: the owner's title and/or visibility; anyone else, or an unknown id, is `shiur.not_found`. */
export async function updateShiur(
  identity: Identity,
  shiurId: string,
  input: { title?: string; visibility?: Visibility },
  db: Db = getDb(),
): Promise<ShiurDto> {
  const rows = await db.transaction(async (tx) => {
    const s = await ownShiur(tx, identity, shiurId);
    const [updated] = await tx
      .update(shiurim)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(shiurim.id, s.id))
      .returning();
    return shiurRows(tx, updated!);
  });
  return shiurDto(rows);
}

/** Spec 079 AC-005: a person's public shiurim, newest first; unknown profile 404, an institution's profile has none. */
export async function publicShiurimOf(
  profileId: string,
  db: Db = getDb(),
): Promise<{
  shiurim: { id: string; title: string; createdAt: string; recordings: ShiurDto["recordings"] }[];
}> {
  const [p] = await db.select({ userId: profiles.userId }).from(profiles).where(eq(profiles.id, profileId));
  if (!p) throw new ApiError(404, "profile.not_found");
  if (p.userId === null) return { shiurim: [] };
  const rows = await db
    .select()
    .from(shiurim)
    .where(and(eq(shiurim.teacherUserId, p.userId), eq(shiurim.visibility, "public")))
    .orderBy(desc(shiurim.createdAt))
    .limit(200);
  const recs = rows.length
    ? await db
        .select({
          shiurId: sessionRecordings.shiurId,
          id: sessionRecordings.id,
          title: sessionRecordings.title,
          startedAt: sessionRecordings.startedAt,
          durationMs: sessionRecordings.durationMs,
        })
        .from(sessionRecordings)
        .where(
          and(
            inArray(
              sessionRecordings.shiurId,
              rows.map((r) => r.id),
            ),
            eq(sessionRecordings.status, "ready"),
          ),
        )
        .orderBy(asc(sessionRecordings.startedAt))
    : [];
  const out = rows.map((s) => ({
    id: s.id,
    title: s.title,
    createdAt: s.createdAt.toISOString(),
    recordings: recs
      .filter((r) => r.shiurId === s.id)
      .map((r) => ({ id: r.id, title: r.title, startedAt: r.startedAt.toISOString(), durationMs: r.durationMs })),
  }));
  return { shiurim: out };
}

/** Write a pin, or move the one the shiur has for this asset; the shiur as it is then. */
async function writePin(
  tx: Executor,
  shiurId: string,
  pin: { assetId: string; versionId: string } & ({ [K in keyof Shown]: null } | Shown),
): Promise<ShiurRows> {
  const { assetId, versionId, title, description, refs } = pin;
  const [{ next } = { next: 0 }] = await tx
    .select({ next: sql<number>`coalesce(max(${shiurAssets.position}) + 1, 0)::int` })
    .from(shiurAssets)
    .where(eq(shiurAssets.shiurId, shiurId));
  await tx
    .insert(shiurAssets)
    .values({ shiurId, assetId, versionId, title, description, refs, position: Number(next) })
    .onConflictDoUpdate({
      target: [shiurAssets.shiurId, shiurAssets.assetId],
      set: { versionId, title, description, refs },
    });
  return touched(tx, shiurId);
}

/** Mark the shiur changed now, and read it. */
async function touched(tx: Executor, shiurId: string): Promise<ShiurRows> {
  const [updated] = await tx
    .update(shiurim)
    .set({ updatedAt: sql`now()` })
    .where(eq(shiurim.id, shiurId))
    .returning();
  return shiurRows(tx, updated!);
}

/**
 * Pin a version in the caller's shiur, or move its pin (spec 063 AC-003): the caller's own asset (any version, the current one
 * by default) or a published, not hidden one (its published version only). Where Sefaria stores the assets: `pinSefariaAsset`.
 */
export async function pinAsset(
  identity: Identity,
  shiurId: string,
  input: { assetId: string; versionId?: string },
  db: Db = getDb(),
): Promise<ShiurDto> {
  if (assetsInSefaria()) return pinSefariaAsset(identity, shiurId, input, db);
  const rows = await db.transaction(async (tx) => {
    const s = await ownShiur(tx, identity, shiurId);
    const [a] = await tx
      .select()
      .from(assets)
      .where(and(eq(assets.id, input.assetId), eq(assets.hidden, false)))
      .for("key share"); // against its deletion meanwhile (deleteAssetRows), as a foreign key would
    const own = a?.ownerUserId === identity.userId;
    const target = input.versionId ?? (own ? a?.currentVersionId : a?.publishedVersionId);
    if (!a || !target || (!own && target !== a.publishedVersionId)) throw new ApiError(404, "asset.not_found");
    const [v] = await tx
      .select({ id: assetVersions.id })
      .from(assetVersions)
      .where(and(eq(assetVersions.id, target), eq(assetVersions.assetId, a.id)));
    if (!v) throw new ApiError(404, "asset.not_found");
    return writePin(tx, s.id, { assetId: a.id, versionId: v.id, title: null, description: null, refs: null });
  });
  return shiurDto(rows);
}

/**
 * Pin a version that Sefaria stores (spec 114 AC-001): any asset that is not private, whoever made it (unlisted means anyone with
 * the link may open it), at its current version unless one is named. Sefaria is asked only for a shiur of the caller's, and
 * outside any transaction; when it cannot be asked nothing is stored. Social's own copy of the asset, if it has one, is checked again
 * when the pin is written.
 */
async function pinSefariaAsset(
  identity: Identity,
  shiurId: string,
  input: { assetId: string; versionId?: string },
  db: Db,
): Promise<ShiurDto> {
  await ownShiur(db, identity, shiurId);
  const [copy] = await db.select({ hidden: assets.hidden }).from(assets).where(eq(assets.id, input.assetId));
  if (copy?.hidden) throw new ApiError(404, "asset.not_found"); // taken down by Social's staff
  const answer = await sefariaAsset(input.assetId, { fresh: true });
  if (answer.kind === "unavailable") throw new ApiError(503, "asset.source_unavailable");
  const asset = answer.kind === "found" ? answer.asset : undefined;
  const versionId = input.versionId?.toLowerCase() ?? asset?.currentVersionId;
  if (!asset || !versionId || !asset.versions.some((v) => v.id === versionId)) throw new ApiError(404, "asset.not_found");
  const rows = await db.transaction(async (tx) => {
    const s = await ownShiur(tx, identity, shiurId);
    if (copy && !(await holdAssetCopy(tx, asset.id))) throw new ApiError(404, "asset.not_found");
    const shown = versionId === asset.currentVersionId ? undefined : await olderShown(tx, s.id, asset.id, versionId);
    return writePin(tx, s.id, { assetId: asset.id, versionId, ...(shown ?? shownInAnswer(asset, versionId)) });
  });
  return shiurDto(rows);
}

/** What Social already knows of an older version, which Sefaria does not answer: the pin's own, if it has it now, or the copy's. */
async function olderShown(tx: Executor, shiurId: string, assetId: string, versionId: string): Promise<Shown | undefined> {
  const [pin] = await tx
    .select({ title: shiurAssets.title, description: shiurAssets.description, refs: shiurAssets.refs })
    .from(shiurAssets)
    .where(and(eq(shiurAssets.shiurId, shiurId), eq(shiurAssets.assetId, assetId), eq(shiurAssets.versionId, versionId)));
  if (pin && pin.title !== null) return { title: pin.title, description: pin.description ?? "", refs: pin.refs };
  const [copy] = await tx
    .select({ manifest: assetVersions.manifest })
    .from(assetVersions)
    .where(and(eq(assetVersions.id, versionId), eq(assetVersions.assetId, assetId)));
  return copy && shownInManifest(copy.manifest);
}

/** Remove an asset from the caller's shiur. */
export async function unpinAsset(identity: Identity, shiurId: string, assetId: string, db: Db = getDb()): Promise<ShiurDto> {
  const rows = await db.transaction(async (tx) => {
    const s = await ownShiur(tx, identity, shiurId);
    const gone = await tx
      .delete(shiurAssets)
      .where(and(eq(shiurAssets.shiurId, s.id), eq(shiurAssets.assetId, assetId)))
      .returning({ id: shiurAssets.assetId });
    if (!gone.length) throw new ApiError(404, "asset.not_found");
    return touched(tx, s.id);
  });
  return shiurDto(rows);
}
