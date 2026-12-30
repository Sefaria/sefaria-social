// The session recorder in the owner's browser (spec 041 AC-007, AC-008; spec 108; design docs/design/session-recording-and-broadcast.md
// 4.2–4.4). One clock: t0 is the moment the MediaRecorder starts, and the state writer's `now` is performance.now() - t0, so a
// state message's `t` and the media's currentTime * 1000 are the same timeline.
//
//   start → MediaRecorder(compositor video + mixed audio).start(5 s) → t0 → state writer starts (keyframe at t 0)
//   every 5 s: a media chunk → PUT media/:seq;  state messages so far → POST state (≤ 256 KB a batch)
//   stop → MediaRecorder stops (its last chunk) → final keyframe → last state batch → queue drained → finish { durationMs }
//   uploads failing → recording goes on and they are retried (uploader.ts); the leader may still stop: status stays stopping
//   until what is held is stored and the recording finished
//   uploads ended for good → everything stops, status failed with the reason and the time saved until; finished here with the
//   length that was stored when the server would still take that, otherwise by the server
//   90% of the length or size limit → one warning; one timeslice before either → a normal stop that names the limit
//   pause → MediaRecorder pauses and the shared clock stops (spec 050 AC-001); nothing is sent while paused; resume → the clock
//   goes on from where it stopped and a keyframe says where the reader is now. Paused time is cut from both tracks.
import { createStreamWriter, type ReaderStateApi, type StreamMessage } from "@sefaria-social/session";
import type { RecordingApi, UploadLimit } from "./recording-api";
import { MAX_DURATION_MS, MAX_MEDIA_BYTES } from "~/lib/recording-limits";
import { createUploader, type UploadEndReason } from "./uploader";

export const TIMESLICE_MS = 5_000;
export const STATE_BATCH_MS = 5_000;
export const STATE_BATCH_BYTES = 256 * 1024;
/** How much of a limit is used when the leader is warned of it (spec 108 AC-008). */
const WARN_AT = 0.9;
export const MIME_TYPES = ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"] as const;
/** The first media type this browser can record (the same choice the recorder makes), or undefined when none is supported. */
export function pickMimeType(
  isTypeSupported: (mime: string) => boolean = (m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m),
): string | undefined {
  return MIME_TYPES.find((m) => {
    try {
      return isTypeSupported(m);
    } catch {
      return false;
    }
  });
}
export const VIDEO_BITS_PER_SECOND = 600_000;
export const AUDIO_BITS_PER_SECOND = 64_000;

/** The parts of MediaRecorder the recorder uses (a fake in tests). */
export interface MediaRecorderLike {
  readonly state: "inactive" | "recording" | "paused";
  readonly mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((e: unknown) => void) | null;
  start(timeslice?: number): void;
  stop(): void;
  pause?(): void;
  resume?(): void;
}

export interface MediaRecorderOptionsLike {
  mimeType?: string;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
}

export type RecorderStatus = "recording" | "stopping" | "stopped" | "failed";

/**
 * Why a recording ended without the leader stopping it. With status stopped: `length-limit` or `size-limit`, a clean stop at
 * that limit. With status failed: why uploading ended (`size-limit` when the server refused more), or `recorder` when the
 * browser's MediaRecorder failed.
 */
export type RecorderEndReason = UploadEndReason | "length-limit" | "recorder";

export interface RecorderEnd {
  reason: RecorderEndReason;
  /** The time of day (epoch ms) at which the last stored chunk was made: everything up to it was saved. Null: nothing was. */
  savedUntil: number | null;
}

export interface LimitWarning {
  /** The limit that will be reached first. */
  limit: "length" | "size";
  /** Whole minutes left, at least 1; for the size an estimate from the rate so far. */
  minutesLeft: number;
}

export interface SessionRecorderOptions {
  api: Pick<RecordingApi, "putMedia" | "putState" | "finish">;
  recordingId: string;
  /** The room's outgoing reader view (features/session/room-reader.ts): moment slices only, no ctx. */
  reader: ReaderStateApi;
  mixer: { stream: MediaStream };
  compositor: { stream: MediaStream; start(): void; stop(): void };
  createMediaRecorder?: (stream: MediaStream, options: MediaRecorderOptionsLike) => MediaRecorderLike;
  isTypeSupported?: (mime: string) => boolean;
  makeStream?: (tracks: MediaStreamTrack[]) => MediaStream;
  /** The page's clock in ms (performance.now). */
  now?: () => number;
  setInterval?: (cb: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  sleep?: (ms: number) => Promise<void>;
  /** The time of day in epoch ms (Date.now). */
  timeOfDay?: () => number;
  /** Status changes: recording → stopping → stopped, or → failed. `end` says why, unless the leader stopped it. */
  onChange?: (status: RecorderStatus, end?: RecorderEnd) => void;
  /** Uploads began to fail and are retried, and later that they work again. A recording that ends says so by onChange alone. */
  onConnection?: (state: "retrying" | "recovered") => void;
  /** Once per recording, at 90% of its length or size limit. */
  onLimitWarning?: (warning: LimitWarning) => void;
}

export interface SessionRecorder {
  start(): void;
  /** Stop, upload what is left, finish. Resolves when done (or when the recording failed), also when it was stopping already. */
  stop(): Promise<void>;
  status(): RecorderStatus;
  /** The recording's elapsed time in ms (the shared clock). */
  elapsed(): number;
  /** The mime type the MediaRecorder chose. */
  mimeType(): string;
  /** Spec 050 AC-001: stop the media and the clock; nothing is sent until resume(). (Optional for older test doubles.) */
  pause?(): void;
  /** Go on from where pause() stopped, with a keyframe of where the reader is now. */
  resume?(): void;
  paused?(): boolean;
}

/** The first mime type this browser records, or undefined to let it choose. */
export function chooseMimeType(isTypeSupported: (mime: string) => boolean): string | undefined {
  return MIME_TYPES.find((m) => {
    try {
      return isTypeSupported(m);
    } catch {
      return false;
    }
  });
}

const encoder = new TextEncoder();
const size = (m: StreamMessage) => encoder.encode(JSON.stringify(m)).length + 1; // the comma between messages

/** Messages in order, split so each batch's body stays within `limit` bytes (a single larger message goes alone). */
export function batches(messages: readonly StreamMessage[], limit = STATE_BATCH_BYTES): StreamMessage[][] {
  const out: StreamMessage[][] = [];
  const envelope = encoder.encode('{"messages":[]}').length;
  let current: StreamMessage[] = [];
  let bytes = envelope;
  for (const m of messages) {
    const s = size(m);
    if (current.length && bytes + s > limit) {
      out.push(current);
      current = [];
      bytes = envelope;
    }
    current.push(m);
    bytes += s;
  }
  if (current.length) out.push(current);
  return out;
}

export function createSessionRecorder(opts: SessionRecorderOptions): SessionRecorder {
  const clock = opts.now ?? (() => performance.now());
  const timeOfDay = opts.timeOfDay ?? (() => Date.now());
  const set = opts.setInterval ?? ((cb: () => void, ms: number) => setInterval(cb, ms));
  const clear = opts.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>));
  const makeStream = opts.makeStream ?? ((tracks: MediaStreamTrack[]) => new MediaStream(tracks));
  const isTypeSupported =
    opts.isTypeSupported ?? ((m: string) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m));
  const createMediaRecorder =
    opts.createMediaRecorder ??
    ((stream: MediaStream, o: MediaRecorderOptionsLike) => new MediaRecorder(stream, o) as unknown as MediaRecorderLike);

  let status: RecorderStatus = "recording";
  let t0 = 0;
  let stoppedAt: number | null = null;
  let seq = 0;
  let pending: StreamMessage[] = [];
  let batchTimer: unknown = null;
  let mediaRecorder: MediaRecorderLike | null = null;
  let mediaStopped: Promise<void> = Promise.resolve();
  let started = false;
  let stopping: Promise<void> | null = null;

  /** The last media chunk the server has: the recording's length up to its end, and the time of day then. */
  let stored: { length: number; at: number } | null = null;
  /** The media made so far, whether stored or waiting, and the recording's length at its end. */
  let made = { bytes: 0, length: 0 };
  let largestChunk = 0;
  let warned = false;

  /** While paused the clock stands at the moment it paused; time spent paused is cut (spec 050 AC-001). */
  let pausedAt: number | null = null;
  let pausedTotal = 0;
  const mediaTime = (at: number) => at - t0 - pausedTotal;
  const elapsed = () => Math.max(0, mediaTime(stoppedAt ?? pausedAt ?? clock()));
  const writer = createStreamWriter(opts.reader, { now: () => mediaTime(pausedAt ?? clock()) });

  const current = (): RecorderStatus => status;
  const setStatus = (next: RecorderStatus, reason?: RecorderEndReason) => {
    if (status === next) return;
    status = next;
    opts.onChange?.(next, reason && { reason, savedUntil: stored?.at ?? null });
  };
  const running = () => status === "recording" || status === "stopping";

  const uploads = {
    putMedia: (n: number, blob: Blob, limit: UploadLimit) => opts.api.putMedia(opts.recordingId, n, blob, limit),
    putState: (messages: StreamMessage[], limit: UploadLimit) => opts.api.putState(opts.recordingId, messages, limit),
    finish: (durationMs: number, limit: UploadLimit) => opts.api.finish(opts.recordingId, durationMs, limit),
    now: clock,
    ...(opts.sleep ? { sleep: opts.sleep } : {}),
  };
  const uploader = createUploader({
    ...uploads,
    onRetrying: () => running() && opts.onConnection?.("retrying"),
    onRecovered: () => running() && opts.onConnection?.("recovered"),
    onEnd: (reason) => fail(reason),
  });

  const flushState = () => {
    if (!pending.length) return;
    const messages = pending;
    pending = [];
    for (const batch of batches(messages)) uploader.putState(batch).catch(() => undefined);
  };

  const halt = () => {
    if (batchTimer !== null) clear(batchTimer);
    batchTimer = null;
    writer.stop();
    opts.compositor.stop();
  };

  function fail(reason: RecorderEndReason) {
    if (!running()) return;
    halt();
    pending = [];
    setStatus("failed", reason);
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch {
        // already stopping
      }
    }
    // The server still takes a finish after these; after the others it finishes the recording itself. With no media stored
    // there is nothing to play, and a finish would make an empty shiur of it.
    if ((reason === "size-limit" || reason === "refused") && stored) {
      const closing = createUploader({ ...uploads, onEnd: () => undefined });
      closing.finish(Math.min(stored.length, MAX_DURATION_MS)).catch(() => undefined);
    }
  }

  const keepChunk = (blob: Blob) => {
    const chunk = { length: elapsed(), at: timeOfDay() };
    made = { bytes: made.bytes + blob.size, length: chunk.length };
    largestChunk = Math.max(largestChunk, blob.size);
    uploader.putMedia(seq++, blob).then(
      () => void (stored = chunk),
      () => undefined,
    );
  };

  /** Spec 108 AC-008. Runs with every chunk and every state batch, so at least once a timeslice. */
  const checkLimits = () => {
    if (status !== "recording") return;
    const length = elapsed();
    const lengthLeft = MAX_DURATION_MS - length;
    const bytesLeft = MAX_MEDIA_BYTES - made.bytes;
    // Stopping makes one more chunk. Room for two: the next check comes a whole chunk later, and that last one must still fit.
    const limit = lengthLeft <= TIMESLICE_MS ? "length-limit" : bytesLeft <= 2 * largestChunk ? "size-limit" : null;
    if (limit) {
      stop(limit).catch(() => fail("recorder"));
      return;
    }
    const sizeWarns = made.length > 0 && made.bytes >= WARN_AT * MAX_MEDIA_BYTES;
    if (warned || (length < WARN_AT * MAX_DURATION_MS && !sizeWarns)) return;
    warned = true;
    const sizeLeft = made.bytes > 0 && made.length > 0 ? bytesLeft / (made.bytes / made.length) : Infinity;
    opts.onLimitWarning?.({
      limit: sizeLeft < lengthLeft ? "size" : "length",
      minutesLeft: Math.max(1, Math.round(Math.min(sizeLeft, lengthLeft) / 60_000)),
    });
  };

  /** The normal stop; `reason` when a limit and not the leader asked for it. */
  const finishUp = async (mr: MediaRecorderLike, reason?: RecorderEndReason) => {
    setStatus("stopping");
    stoppedAt = pausedAt ?? clock();
    if (mr.state !== "inactive") mr.stop();
    await mediaStopped; // the last chunk has arrived (dataavailable fires before stop)
    // A failure while waiting (status is changed by callbacks, so read it again).
    if (current() !== "stopping") return;
    writer.keyframe(); // the final keyframe
    halt();
    flushState();
    try {
      await uploader.finish(Math.min(elapsed(), MAX_DURATION_MS)); // behind everything that still waits
    } catch {
      return; // uploads ended: onEnd has said why
    }
    if (current() === "stopping") setStatus("stopped", reason);
  };

  const stop = (reason?: RecorderEndReason): Promise<void> => {
    if (status === "recording" && mediaRecorder) stopping ??= finishUp(mediaRecorder, reason);
    return stopping ?? Promise.resolve();
  };

  return {
    start() {
      if (started) return;
      started = true;
      opts.compositor.start();
      const stream = makeStream([...opts.compositor.stream.getVideoTracks(), ...opts.mixer.stream.getAudioTracks()]);
      const mimeType = chooseMimeType(isTypeSupported);
      const mr = createMediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      });
      mediaRecorder = mr;
      mediaStopped = new Promise<void>((resolve) => {
        mr.onstop = () => resolve();
      });
      mr.ondataavailable = (e) => {
        if (status === "failed" || !e.data || e.data.size === 0) return;
        keepChunk(e.data);
        checkLimits();
      };
      mr.onerror = () => fail("recorder");
      mr.start(TIMESLICE_MS);
      // The clock starts with the media: the writer's keyframe at start has t 0.
      t0 = clock();
      writer.start((m) => {
        if (pausedAt === null) pending.push(m);
      });
      batchTimer = set(() => {
        flushState();
        checkLimits();
      }, STATE_BATCH_MS);
    },

    stop: () => stop(),

    pause() {
      if (status !== "recording" || !mediaRecorder || pausedAt !== null) return;
      try {
        mediaRecorder.pause?.();
      } catch {
        return;
      }
      pausedAt = clock();
    },

    resume() {
      if (status !== "recording" || !mediaRecorder || pausedAt === null) return;
      try {
        mediaRecorder.resume?.();
      } catch {
        return;
      }
      pausedTotal += clock() - pausedAt;
      pausedAt = null;
      writer.keyframe();
    },

    paused: () => pausedAt !== null,
    status: () => status,
    elapsed,
    mimeType: () => mediaRecorder?.mimeType ?? "",
  };
}
