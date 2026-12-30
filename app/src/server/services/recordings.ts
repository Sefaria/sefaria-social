// Session recordings (spec 041; design docs/design/session-recording-and-broadcast.md §4). The room's owner records in their
// browser; the server keeps what is uploaded, in order, and serves it back to the room's members. Every read or write by id
// first finds the caller's membership of the recording's room: not a member (or no such recording) is recording.not_found, so
// ids cannot be probed. Only the recorder uploads; the recorder or the room's owner deletes. A recording with no upload for
// RECORDING_STALE_MS is finalised when it is next read (ready with what arrived, or deleted when nothing did); the recorder
// starting again in the room finalises their own after RECORDING_RESTART_MS.
import { parseStreamMessage, type StreamMessage } from "@sefaria-social/session";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Identity } from "../auth/identity";
import { getConfig } from "../config";
import { getDb, type Db } from "../db/client";
import { createHash } from "node:crypto";
import { recordingStateChunks, roomMembers, sessionRecordings, userDisplay } from "../db/schema";
import { ApiError } from "../http/errors";
import { log } from "../log/logger";
import { setRoomRecording } from "./livekit";
import { postgresStore, removeObjects, type Executor, type RecordingStore } from "./recording-store";
import { assetKey, objectStore, recordingPrefix, type ObjectStore } from "./object-store";
import type { StreamBody } from "../http/endpoint";
import { ensureAssetWorker, kickAssetWorker } from "../jobs/process-asset";
import { membership } from "./rooms";
import { upsertDisplay } from "./users";
import { sweepOrphanAssets } from "./claude-assets";
import { shiurForRecording } from "./shiurim";
import { MAX_MEDIA_BYTES } from "../../lib/recording-limits";

/** One media chunk (the recorder's 5-second timeslice) at most. */
export const MAX_MEDIA_CHUNK_BYTES = 4 * 1024 * 1024;
/** One state batch's JSON body at most. */
export const MAX_STATE_BATCH_BYTES = 256 * 1024;
/** No upload for this long and a running recording is finalised on its next read. */
export const RECORDING_STALE_MS = 12 * 60 * 1000;
/** No upload for this long and the recorder's next start in the room finalises it (spec 108 AC-004). */
export const RECORDING_RESTART_MS = 2 * 60 * 1000;
/** The `client` the assembled state track names. */
export const RECORDING_CLIENT = "sefaria-social";

const interval = (ms: number) => sql.raw(`interval '${ms / 1000} seconds'`);

export type RecordingStatus = "recording" | "ready" | "failed";

export interface RecordingDto {
  id: string;
  roomId: string;
  title: string | null;
  status: RecordingStatus;
  mime: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  mediaBytes: number;
  stateMessages: number;
  owner: { userId: number; name: string | null };
  /** The caller may delete it: they recorded it or own the room. */
  canDelete: boolean;
}

/** The reader's `Recording` v1 document (packages/session), assembled from the stored state batches. */
export interface RecordingStateDto {
  v: 1;
  startedAt: string;
  duration: number;
  client: string;
  messages: StreamMessage[];
}

export const recordingsEnabled = (): boolean => getConfig().RECORDINGS_ENABLED !== "false";

const columns = {
  id: sessionRecordings.id,
  roomId: sessionRecordings.roomId,
  ownerUserId: sessionRecordings.ownerUserId,
  title: sessionRecordings.title,
  status: sessionRecordings.status,
  mime: sessionRecordings.mime,
  startedAt: sessionRecordings.startedAt,
  finishedAt: sessionRecordings.finishedAt,
  durationMs: sessionRecordings.durationMs,
  mediaBytes: sessionRecordings.mediaBytes,
  stateMessages: sessionRecordings.stateMessages,
  role: roomMembers.role,
  ownerName: userDisplay.name,
};

type Row = {
  id: string;
  roomId: string;
  ownerUserId: number;
  title: string | null;
  status: string;
  mime: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  durationMs: number | null;
  mediaBytes: number;
  stateMessages: number;
  role: string;
  ownerName: string | null;
};

const statusOf = (s: string): RecordingStatus => (s === "ready" || s === "failed" ? s : "recording");

const toDto = (r: Row, identity: Identity): RecordingDto => ({
  id: r.id,
  roomId: r.roomId,
  title: r.title,
  status: statusOf(r.status),
  mime: r.mime,
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt?.toISOString() ?? null,
  durationMs: r.durationMs,
  mediaBytes: r.mediaBytes,
  stateMessages: r.stateMessages,
  owner: { userId: r.ownerUserId, name: r.ownerName },
  canDelete: r.ownerUserId === identity.userId || r.role === "owner",
});

/** A recording with the caller's role in its room; 404 when either is missing. `lock` takes the row for update. */
async function visible(db: Executor, identity: Identity, recordingId: string, lock = false): Promise<Row> {
  const q = db
    .select(columns)
    .from(sessionRecordings)
    .innerJoin(roomMembers, and(eq(roomMembers.roomId, sessionRecordings.roomId), eq(roomMembers.userId, identity.userId)))
    .leftJoin(userDisplay, eq(userDisplay.userId, sessionRecordings.ownerUserId))
    .where(eq(sessionRecordings.id, recordingId))
    .limit(1);
  const [row] = lock ? await q.for("update", { of: sessionRecordings }) : await q;
  if (!row) throw new ApiError(404, "recording.not_found");
  return row;
}

/** The recorder's own running recording, locked for an upload: 403 for anyone else, 409 once it is not running. */
async function forUpload(tx: Executor, identity: Identity, recordingId: string): Promise<Row> {
  const row = await visible(tx, identity, recordingId, true);
  if (row.ownerUserId !== identity.userId) throw new ApiError(403, "recording.forbidden");
  if (row.status !== "recording") throw new ApiError(409, "recording.not_recording");
  return row;
}

/**
 * Finalise running recordings with no upload for `silentMs` (in this room, this one recording, one recorder's, or one
 * recorder's in this room): ready, with the last state message's `t` as the duration when none was given; a recording with
 * nothing stored is deleted. Returns the rooms whose recording stopped, so the call's metadata can be cleared.
 */
export async function finaliseStale(
  scope: { roomId: string } | { recordingId: string } | { ownerUserId: number } | { roomId: string; ownerUserId: number },
  db: Db = getDb(),
  silentMs: number = RECORDING_STALE_MS,
): Promise<string[]> {
  const where = and(
    "recordingId" in scope ? eq(sessionRecordings.id, scope.recordingId) : undefined,
    "roomId" in scope ? eq(sessionRecordings.roomId, scope.roomId) : undefined,
    "ownerUserId" in scope ? eq(sessionRecordings.ownerUserId, scope.ownerUserId) : undefined,
    eq(sessionRecordings.status, "recording"),
    lt(sessionRecordings.lastUploadAt, sql`now() - ${interval(silentMs)}`),
  );
  // Most reads find nothing to finish: one query, no transaction. The statements below check the silence again on the locked
  // row, so an upload that lands meanwhile keeps its recording running.
  const [found] = await db.select({ id: sessionRecordings.id }).from(sessionRecordings).where(where).limit(1);
  if (!found) return [];
  const stopped = await db.transaction(async (tx) => {
    const empty = await tx
      .delete(sessionRecordings)
      .where(and(where, eq(sessionRecordings.mediaBytes, 0), eq(sessionRecordings.stateMessages, 0)))
      .returning({ roomId: sessionRecordings.roomId });
    const lastT = sql`(select round((c.messages -> -1 ->> 't')::numeric)::int from ${recordingStateChunks} c
      where c.recording_id = ${sessionRecordings.id} order by c.first_seq desc limit 1)`;
    const ready = await tx
      .update(sessionRecordings)
      .set({
        status: "ready",
        finishedAt: sql`now()`,
        durationMs: sql`coalesce(${sessionRecordings.durationMs}, ${lastT}, 0)`,
        processStatus: "queued",
        processAfter: sql`now()`,
      })
      .where(where)
      .returning({
        id: sessionRecordings.id,
        roomId: sessionRecordings.roomId,
        ownerUserId: sessionRecordings.ownerUserId,
        title: sessionRecordings.title,
      });
    for (const rec of ready) await shiurForRecording(tx, rec); // spec 079: an abandoned recording is a shiur too
    return [...empty, ...ready].map((r) => r.roomId);
  });
  await Promise.all([...new Set(stopped)].map((roomId) => setRoomRecording(roomId, false)));
  return stopped;
}

/** Start recording a room (AC-001): its owner only, recordings on, none running. */
export async function startRecording(
  identity: Identity,
  roomId: string,
  input: { mime?: string | undefined; transcriptLanguage?: "en" | "he" | "yi" | "fr" | undefined },
  db: Db = getDb(),
): Promise<RecordingDto> {
  const m = await membership(db, identity, roomId);
  if (m.role !== "owner") throw new ApiError(403, "room.forbidden");
  if (!recordingsEnabled()) throw new ApiError(503, "recording.unavailable");
  await finaliseStale({ roomId }, db); // an abandoned recording does not hold the room
  await finaliseStale({ roomId, ownerUserId: identity.userId }, db, RECORDING_RESTART_MS); // nor the caller's own, sooner
  const id = await db
    .transaction(async (tx) => {
      await upsertDisplay(tx, identity);
      const [running] = await tx
        .select({ id: sessionRecordings.id })
        .from(sessionRecordings)
        .where(and(eq(sessionRecordings.roomId, roomId), eq(sessionRecordings.status, "recording")))
        .limit(1);
      if (running) throw new ApiError(409, "recording.already_running");
      const [row] = await tx
        .insert(sessionRecordings)
        .values({
          roomId,
          ownerUserId: identity.userId,
          title: m.title,
          mime: input.mime ?? null,
          transcriptLanguage: input.transcriptLanguage ?? "en",
        })
        .returning({ id: sessionRecordings.id });
      return row!.id;
    })
    .catch((e: unknown) => {
      // two starts racing: the partial unique index lets one through
      if ((e as { code?: unknown; cause?: { code?: unknown } }).code === "23505")
        throw new ApiError(409, "recording.already_running");
      if ((e as { cause?: { code?: unknown } }).cause?.code === "23505") throw new ApiError(409, "recording.already_running");
      throw e;
    });
  await setRoomRecording(roomId, true);
  return toDto(await visible(db, identity, id), identity);
}

/** One line for an upload that was refused or failed, so a recording that stopped can be traced (spec 108 AC-009). */
async function logRefusal<T>(recordingId: string, seq: number, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    const refused = e instanceof ApiError;
    log.warn("recording.upload_refused", {
      recording_id: recordingId,
      seq,
      status: refused ? e.status : 500,
      code: refused ? e.code : "internal",
    });
    throw e;
  }
}

/** Keep media chunk `seq` (AC-002): the recorder, while running, the next seq, within the caps. */
export function putMedia(
  identity: Identity,
  recordingId: string,
  seq: number,
  bytes: Uint8Array,
  db: Db = getDb(),
  store: (tx: Executor) => RecordingStore = postgresStore,
): Promise<void> {
  return logRefusal(recordingId, seq, () => keepMedia(identity, recordingId, seq, bytes, db, store));
}

async function keepMedia(
  identity: Identity,
  recordingId: string,
  seq: number,
  bytes: Uint8Array,
  db: Db,
  store: (tx: Executor) => RecordingStore,
): Promise<void> {
  if (bytes.byteLength === 0) throw new ApiError(400, "request.invalid");
  if (bytes.byteLength > MAX_MEDIA_CHUNK_BYTES) throw new ApiError(413, "request.too_large");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await db.transaction(async (tx) => {
    const row = await forUpload(tx, identity, recordingId);
    // The row is locked: the count and the last chunk's hash cannot move under us (spec 051 AC-005).
    const [counts] = await tx
      .select({ chunks: sessionRecordings.mediaChunks, last: sessionRecordings.lastChunkSha256 })
      .from(sessionRecordings)
      .where(eq(sessionRecordings.id, recordingId));
    const next = counts?.chunks ?? 0;
    if (seq === next - 1 && counts?.last === sha256) return; // a retry whose first try landed
    if (seq !== next) throw new ApiError(409, "recording.out_of_order");
    if (row.mediaBytes + bytes.byteLength > MAX_MEDIA_BYTES) throw new ApiError(413, "recording.too_large");
    // Written before the row: a failed write leaves the count, so the recorder retries the same seq (the same key).
    await store(tx).putMedia(recordingId, seq, bytes);
    await tx
      .update(sessionRecordings)
      .set({
        mediaBytes: sql`${sessionRecordings.mediaBytes} + ${bytes.byteLength}`,
        mediaChunks: sql`${sessionRecordings.mediaChunks} + 1`,
        lastChunkSha256: sha256,
        lastUploadAt: sql`now()`,
      })
      .where(eq(sessionRecordings.id, recordingId));
  });
}

/**
 * Keep a batch of state messages (AC-002): each must parse with the session's stream schema (400 otherwise), their seqs must
 * run on by one, and the first must continue the stored ones (409 otherwise). A batch already stored whole, message for
 * message, is answered as stored and not written again: a retry whose first try landed (spec 108 AC-003). The whole batch is
 * kept or none of it.
 */
export function putState(
  identity: Identity,
  recordingId: string,
  messages: readonly unknown[],
  db: Db = getDb(),
  store: (tx: Executor) => RecordingStore = postgresStore,
): Promise<{ stored: number }> {
  const first = (messages[0] as { seq?: unknown } | undefined)?.seq;
  return logRefusal(recordingId, typeof first === "number" ? first : -1, () =>
    keepState(identity, recordingId, messages, db, store),
  );
}

async function keepState(
  identity: Identity,
  recordingId: string,
  messages: readonly unknown[],
  db: Db,
  store: (tx: Executor) => RecordingStore,
): Promise<{ stored: number }> {
  const parsed = messages.map((m) => parseStreamMessage(m));
  const valid = parsed.filter((m): m is StreamMessage => m !== null);
  if (valid.length !== messages.length || valid.length === 0) throw new ApiError(400, "request.invalid");
  if (valid.some((m, i) => i > 0 && m.seq !== valid[i - 1]!.seq + 1)) throw new ApiError(409, "recording.out_of_order");
  await db.transaction(async (tx) => {
    await forUpload(tx, identity, recordingId);
    const [last] = await tx
      .select({ seq: sql<number | null>`max(${recordingStateChunks.lastSeq})` })
      .from(recordingStateChunks)
      .where(eq(recordingStateChunks.recordingId, recordingId));
    const first = valid[0]!.seq;
    if (last?.seq !== null && last?.seq !== undefined && first !== Number(last.seq) + 1) {
      if (await store(tx).hasStateBatch(recordingId, first, valid.at(-1)!.seq, valid)) return;
      throw new ApiError(409, "recording.out_of_order");
    }
    await store(tx).putState(recordingId, first, valid.at(-1)!.seq, valid);
    await tx
      .update(sessionRecordings)
      .set({ stateMessages: sql`${sessionRecordings.stateMessages} + ${valid.length}`, lastUploadAt: sql`now()` })
      .where(eq(sessionRecordings.id, recordingId));
  });
  return { stored: valid.length };
}

/** The recorder finishes (AC-003): ready, with the duration it measured. */
export async function finishRecording(
  identity: Identity,
  recordingId: string,
  durationMs: number,
  db: Db = getDb(),
): Promise<RecordingDto> {
  const roomId = await db.transaction(async (tx) => {
    const row = await forUpload(tx, identity, recordingId);
    await tx
      .update(sessionRecordings)
      .set({
        status: "ready",
        durationMs: Math.round(durationMs),
        finishedAt: sql`now()`,
        // Spec 052: queued for processing; it plays from the raw chunks until that is done.
        processStatus: "queued",
        processAfter: sql`now()`,
      })
      .where(eq(sessionRecordings.id, recordingId));
    await shiurForRecording(tx, row); // spec 079: the finished recording is a shiur, once
    return row.roomId;
  });
  await setRoomRecording(roomId, false);
  ensureAssetWorker();
  kickAssetWorker();
  return toDto(await visible(db, identity, recordingId), identity);
}

/** A room's recordings, newest first (AC-004). Members only. */
export async function listRecordings(identity: Identity, roomId: string, db: Db = getDb()): Promise<RecordingDto[]> {
  await membership(db, identity, roomId);
  await finaliseStale({ roomId }, db);
  const rows = await db
    .select(columns)
    .from(sessionRecordings)
    .innerJoin(roomMembers, and(eq(roomMembers.roomId, sessionRecordings.roomId), eq(roomMembers.userId, identity.userId)))
    .leftJoin(userDisplay, eq(userDisplay.userId, sessionRecordings.ownerUserId))
    .where(eq(sessionRecordings.roomId, roomId))
    .orderBy(desc(sessionRecordings.startedAt), desc(sessionRecordings.createdAt), desc(sessionRecordings.id));
  return rows.map((r) => toDto(r, identity));
}

/** One recording's metadata (AC-004). Members of its room only. */
export async function getRecording(identity: Identity, recordingId: string, db: Db = getDb()): Promise<RecordingDto> {
  await visible(db, identity, recordingId); // a non-member learns nothing, not even that it is stale
  await finaliseStale({ recordingId }, db);
  return toDto(await visible(db, identity, recordingId), identity);
}

/** The state track as the reader's `Recording` v1 (AC-004). */
export async function getRecordingState(
  identity: Identity,
  recordingId: string,
  db: Db = getDb(),
  store: RecordingStore = postgresStore(db),
): Promise<RecordingStateDto> {
  const row = await getRecording(identity, recordingId, db);
  const messages = (await store.stateMessages(recordingId))
    .map((m) => parseStreamMessage(m))
    .filter((m): m is StreamMessage => m !== null);
  return {
    v: 1,
    startedAt: row.startedAt,
    duration: row.durationMs ?? Math.round(messages.at(-1)?.t ?? 0),
    client: RECORDING_CLIENT,
    messages,
  };
}

/** The media (AC-004; spec 052): the processed file, by byte range, once it exists; until then every chunk in order. */
export async function getRecordingMedia(
  identity: Identity,
  recordingId: string,
  range: string | null = null,
  db: Db = getDb(),
  store: RecordingStore = postgresStore(db),
): Promise<MediaAnswer> {
  const row = await getRecording(identity, recordingId, db);
  return mediaOf(recordingId, row.mime, range, store);
}

/** Delete a recording and its chunks (AC-005): the recorder or the room's owner. */
export async function deleteRecording(
  identity: Identity,
  recordingId: string,
  db: Db = getDb(),
  store: (tx: Executor) => RecordingStore = postgresStore,
): Promise<void> {
  const row = await db.transaction(async (tx) => {
    const r = await visible(tx, identity, recordingId, true);
    if (r.ownerUserId !== identity.userId && r.role !== "owner") throw new ApiError(403, "recording.forbidden");
    await store(tx).remove(recordingId);
    return r;
  });
  await removeObjects([recordingId]); // spec 051 AC-005: its media goes with it
  if (row.status === "recording") await setRoomRecording(row.roomId, false);
}

/** Which of these rooms are being recorded now (AC-006): a running recording that is not stale. */
export async function recordingOf(roomIds: readonly string[], db: Db = getDb()): Promise<Set<string>> {
  if (roomIds.length === 0) return new Set();
  const rows = await db
    .select({ roomId: sessionRecordings.roomId })
    .from(sessionRecordings)
    .where(
      and(
        inArray(sessionRecordings.roomId, [...roomIds]),
        eq(sessionRecordings.status, "recording"),
        sql`${sessionRecordings.lastUploadAt} >= now() - ${interval(RECORDING_STALE_MS)}`,
      ),
    );
  return new Set(rows.map((r) => r.roomId));
}

/**
 * Remove the objects of recordings whose rows are gone (spec 051 AC-005): a deleted room or user takes its recordings' rows with
 * it by cascade, and this takes their media. Run after such a deletion commits. Returns how many recordings' objects went.
 */
export async function sweepOrphanObjects(db: Db = getDb(), objects = objectStore()): Promise<number> {
  const keys = await objects.list("recordings/");
  const ids = [...new Set(keys.map((k) => k.split("/")[1]).filter((id): id is string => !!id && UUID.test(id)))];
  let removed = 0;
  // In batches, so a store with many recordings never builds one enormous query.
  for (let i = 0; i < ids.length; i += 500) {
    const batch = ids.slice(i, i + 500);
    const kept = await db
      .select({ id: sessionRecordings.id })
      .from(sessionRecordings)
      .where(inArray(sessionRecordings.id, batch));
    const live = new Set(kept.map((r) => r.id));
    const gone = batch.filter((id) => !live.has(id));
    await removeObjects(gone, objects);
    removed += gone.length;
  }
  return removed;
}

/** The sweep after a deletion that has already committed: a failure is logged, never turned into the request's failure. */
export async function sweepAfterDeletion(db: Db = getDb()): Promise<void> {
  try {
    await sweepOrphanObjects(db);
    await sweepOrphanAssets(db); // spec 060: the files of the user's Claude assets
  } catch (err) {
    log.error("asset.sweep_failed", { error: err instanceof Error ? err.message.slice(0, 200) : "error" });
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ── Public reads (spec 051 AC-004; docs/plans/shiur.md D2) ─────────────────────────────────────────────────────────────

/** What anyone with a ready recording's link may know: no room, no user ids, nothing a member alone sees. */
export interface AssetDto {
  id: string;
  title: string | null;
  status: "ready";
  mime: string | null;
  startedAt: string;
  durationMs: number | null;
  leader: { name: string | null };
}

/** A ready recording by id, for anyone; 404 for one that is still recording, failed, or unknown. */
async function readyAsset(db: Db, assetId: string) {
  await finaliseStale({ recordingId: assetId }, db);
  const [row] = await db
    .select({
      id: sessionRecordings.id,
      title: sessionRecordings.title,
      status: sessionRecordings.status,
      mime: sessionRecordings.mime,
      startedAt: sessionRecordings.startedAt,
      durationMs: sessionRecordings.durationMs,
      name: userDisplay.name,
    })
    .from(sessionRecordings)
    .leftJoin(userDisplay, eq(userDisplay.userId, sessionRecordings.ownerUserId))
    .where(and(eq(sessionRecordings.id, assetId), eq(sessionRecordings.status, "ready")))
    .limit(1);
  if (!row) throw new ApiError(404, "recording.not_found");
  return row;
}

export async function getAsset(assetId: string, db: Db = getDb()): Promise<AssetDto> {
  const r = await readyAsset(db, assetId);
  return {
    id: r.id,
    title: r.title,
    status: "ready",
    mime: r.mime,
    startedAt: r.startedAt.toISOString(),
    durationMs: r.durationMs,
    leader: { name: r.name },
  };
}

export async function getAssetState(
  assetId: string,
  db: Db = getDb(),
  store: RecordingStore = postgresStore(db),
): Promise<RecordingStateDto> {
  const r = await readyAsset(db, assetId);
  const messages = (await store.stateMessages(assetId))
    .map((m) => parseStreamMessage(m))
    .filter((m): m is StreamMessage => m !== null);
  return {
    v: 1,
    startedAt: r.startedAt.toISOString(),
    duration: r.durationMs ?? Math.round(messages.at(-1)?.t ?? 0),
    client: RECORDING_CLIENT,
    messages,
  };
}

export async function getAssetMedia(
  assetId: string,
  range: string | null = null,
  db: Db = getDb(),
  store: RecordingStore = postgresStore(db),
): Promise<MediaAnswer> {
  const r = await readyAsset(db, assetId);
  return mediaOf(assetId, r.mime, range, store);
}

/** Spec 052: a ready recording's manifest once processing is done; 404 recording.not_processed until then. */
export async function getAssetManifest(assetId: string, db: Db = getDb(), objects = objectStore()): Promise<unknown> {
  await readyAsset(db, assetId);
  const bytes = await objects.get(assetKey(assetId, "manifest.json"));
  if (!bytes) throw new ApiError(404, "recording.not_processed");
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

// ── Media by byte range (spec 052 AC-004) ──────────────────────────────────────────────────────────────────────────────

/** The most one range answer carries; a player asks again for the rest. */
export const MAX_RANGE_BYTES = 8 * 1024 * 1024;

export type MediaAnswer =
  | { status: 200; bytes: Uint8Array | StreamBody; contentType: string; headers: Record<string, string> }
  | { status: 206; bytes: Uint8Array | StreamBody; contentType: string; headers: Record<string, string> };

/** One `bytes=` range of a file of `size` bytes: [start, end] inclusive, "unsatisfiable", or null (none, or not one range). */
export function parseRange(header: string | null, size: number): [number, number] | "unsatisfiable" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || start >= size || end < start) return "unsatisfiable";
  return [start, end];
}

async function mediaOf(id: string, mime: string | null, range: string | null, _store: RecordingStore): Promise<MediaAnswer> {
  const objects = objectStore();
  const key = assetKey(id, "media.webm");
  const size = await objects.size(key);
  if (size === null) return rawMedia(id, mime, objects);
  return byRange(objects, key, size, range, "video/webm");
}

/**
 * Not processed yet: the raw chunks, whole and in order, streamed one chunk at a time (spec 052 review: never the whole
 * recording in memory). A MediaRecorder file cannot be seeked, so there are no ranges here. 404 when no chunk is there.
 */
async function rawMedia(id: string, mime: string | null, objects: ObjectStore): Promise<MediaAnswer> {
  const keys = (await objects.list(`${recordingPrefix(id)}raw/`)).sort();
  const sizes = await Promise.all(keys.map((k) => objects.size(k)));
  if (keys.length === 0 || sizes.some((n) => n === null)) throw new ApiError(404, "recording.not_found");
  let next = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (next >= keys.length) return controller.close();
      const chunk = await objects.get(keys[next++]!);
      if (!chunk) return controller.error(new Error("a media chunk went missing"));
      controller.enqueue(chunk);
    },
  });
  const length = sizes.reduce<number>((a, n) => a + (n ?? 0), 0);
  return { status: 200, bytes: { stream, length }, contentType: mime ?? "application/octet-stream", headers: {} };
}

/** A stored file by byte range (at most MAX_RANGE_BYTES an answer), or whole without one; streamed either way. */
async function byRange(
  objects: ObjectStore,
  key: string,
  size: number,
  range: string | null,
  contentType: string,
): Promise<MediaAnswer> {
  const r = parseRange(range, size);
  if (r === "unsatisfiable") throw new ApiError(416, "request.range_not_satisfiable", { "content-range": `bytes */${size}` });
  if (size === 0) return { status: 200, bytes: new Uint8Array(), contentType, headers: { "accept-ranges": "bytes" } };
  const [start, end] = r === null ? [0, size - 1] : [r[0], Math.min(r[1], r[0] + MAX_RANGE_BYTES - 1)];
  const stream = await objects.stream(key, start, end);
  if (!stream) throw new ApiError(404, "recording.not_found");
  const body = { stream, length: end - start + 1 };
  if (r === null) return { status: 200, bytes: body, contentType, headers: { "accept-ranges": "bytes" } };
  return {
    status: 206,
    bytes: body,
    contentType,
    headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${size}` },
  };
}

/** Spec 054: a ready recording's transcript, once Sofer.ai has made it; 404 recording.no_transcript until then. */
export async function getAssetTranscript(assetId: string, db: Db = getDb(), objects = objectStore()): Promise<unknown> {
  await readyAsset(db, assetId);
  const bytes = await objects.get(assetKey(assetId, "transcript.json"));
  if (!bytes) throw new ApiError(404, "recording.no_transcript");
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

/** Spec 054: a processed recording's audio, by byte range; 404 recording.not_processed before processing made it. */
export async function getAssetAudio(assetId: string, range: string | null = null, db: Db = getDb()): Promise<MediaAnswer> {
  await readyAsset(db, assetId);
  const objects = objectStore();
  const key = assetKey(assetId, "audio.m4a");
  const size = await objects.size(key);
  if (size === null) throw new ApiError(404, "recording.not_processed");
  // Streamed, never read whole: this is a public read, and what Sofer.ai fetches (spec 054).
  return byRange(objects, key, size, range, "audio/mp4");
}
