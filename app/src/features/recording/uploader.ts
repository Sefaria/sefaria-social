// The recorder's uploads (spec 041 AC-008; spec 108; design 4.4): one queue, so media chunks, state batches and the finish reach
// the server in the order they were made, one at a time.
//
//   a failure that may pass (no answer, a timeout, 401, 408, 429, 5xx) → the same upload again after 1, 2, 4, 8, 16, 30, 30 … s,
//   while everything made meanwhile waits behind it; onRetrying at the first failure, onRecovered at the next success
//   ten minutes with no success, or more than 60 MB of media waiting → the end, connection-lost
//   an answer that will not change (any other 4xx) → the end at once, with its reason
//
// At the end onEnd is called once, what waits is dropped (its memory is freed) and everything after is refused. What was stored
// stays: the recorder or the server finishes the recording.
import type { StreamMessage } from "@sefaria-social/session";
import { RecordingApiError, UPLOAD_TIMEOUT_MS, type UploadLimit } from "./recording-api";

/** How long uploads may fail without one success. The server finishes a recording that is silent for 12 minutes. */
export const RETRY_WINDOW_MS = 10 * 60_000;
/** The most media held in memory, the chunk being sent included. */
export const MAX_WAITING_BYTES = 60 * 1024 * 1024;
const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];

/** Why uploading ended for good. */
export type UploadEndReason =
  /** No upload succeeded for ten minutes, or too much media was waiting. */
  | "connection-lost"
  /** The server holds as much media as one recording may have. */
  | "size-limit"
  /** The recording was finished or deleted somewhere else. */
  | "ended-elsewhere"
  /** The viewer may no longer record this room. */
  | "not-allowed"
  /** The server will not take this upload, for a reason the leader can do nothing about. */
  | "refused";

export interface UploaderOptions {
  /** Each sends once, within `limit`, and throws unless the server stored it. */
  putMedia(seq: number, blob: Blob, limit: UploadLimit): Promise<void>;
  putState(messages: StreamMessage[], limit: UploadLimit): Promise<void>;
  finish(durationMs: number, limit: UploadLimit): Promise<void>;
  /** Uploads began to fail for a reason that may pass; until onRecovered, onEnd, or for good. */
  onRetrying?(): void;
  onRecovered?(): void;
  onEnd(reason: UploadEndReason): void;
  /** A clock in ms that never goes back (performance.now). */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Each resolves when the server has it, and rejects with UploaderEndedError when it never will. */
export interface Uploader {
  putMedia(seq: number, blob: Blob): Promise<void>;
  putState(messages: StreamMessage[]): Promise<void>;
  finish(durationMs: number): Promise<void>;
}

export class UploaderEndedError extends Error {
  constructor(readonly reason: UploadEndReason) {
    super(`uploads ended: ${reason}`);
    this.name = "UploaderEndedError";
  }
}

/** The reason an upload's error is final, or null when it may pass. */
function finalReason(error: unknown): UploadEndReason | null {
  if (!(error instanceof RecordingApiError)) return null; // no answer: the network, or the time ran out
  const { status, code } = error;
  // 401: the token is asked for again on every try, so a fresh one may be accepted.
  if (status < 400 || status >= 500 || status === 401 || status === 408 || status === 429) return null;
  if (status === 403) return "not-allowed";
  if (status === 404) return "ended-elsewhere";
  if (status === 409) return code === "recording.out_of_order" ? "refused" : "ended-elsewhere";
  if (status === 413 && code === "recording.too_large") return "size-limit";
  return "refused";
}

interface Upload {
  send(limit: UploadLimit): Promise<void>;
  /** The media bytes it holds. */
  bytes: number;
  /** Whether this error of a retry says that an earlier try was stored after all. */
  landed?(error: unknown): boolean;
  resolve(): void;
  reject(error: unknown): void;
}

export function createUploader(opts: UploaderOptions): Uploader {
  const now = opts.now ?? (() => performance.now());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const queue: Upload[] = [];
  let waitingBytes = 0;
  let sending = false;
  /** When the first failure since the last success was, and how many there were. */
  let failingSince: number | null = null;
  let failures = 0;

  let endReason: UploadEndReason | null = null;
  const ended = () => endReason !== null;
  const aborter = new AbortController();
  let wake: () => void = () => undefined;
  const atEnd = new Promise<void>((resolve) => (wake = resolve));

  const end = (reason: UploadEndReason) => {
    if (ended()) return;
    endReason = reason;
    const dropped = queue.splice(0);
    waitingBytes = 0;
    aborter.abort();
    wake();
    for (const upload of dropped) upload.reject(new UploaderEndedError(reason));
    opts.onEnd(reason);
  };

  const timeLeft = () => (failingSince === null ? RETRY_WINDOW_MS : failingSince + RETRY_WINDOW_MS - now());

  /** One upload until it is stored or uploading has ended. */
  const deliver = async (upload: Upload) => {
    for (let retry = false; !ended(); retry = true) {
      try {
        await upload.send({ timeoutMs: Math.min(UPLOAD_TIMEOUT_MS, timeLeft()), signal: aborter.signal });
        return;
      } catch (e) {
        if (ended() || (retry && upload.landed?.(e))) return;
        const reason = finalReason(e);
        if (reason) return end(reason);
      }
      if (failingSince === null) {
        failingSince = now();
        opts.onRetrying?.();
      }
      const wait = BACKOFF_MS[Math.min(failures++, BACKOFF_MS.length - 1)]!;
      if (timeLeft() > 0) await Promise.race([sleep(Math.min(wait, timeLeft())), atEnd]);
      if (timeLeft() <= 0) end("connection-lost");
    }
  };

  const drain = async () => {
    if (sending) return;
    sending = true;
    while (queue.length) {
      const upload = queue[0]!;
      await deliver(upload);
      if (ended()) break;
      queue.shift();
      waitingBytes -= upload.bytes;
      if (failingSince !== null) {
        failingSince = null;
        failures = 0;
        opts.onRecovered?.();
      }
      upload.resolve();
    }
    sending = false;
  };

  const enqueue = (upload: Pick<Upload, "send" | "landed">, bytes = 0): Promise<void> => {
    if (!ended() && waitingBytes + bytes > MAX_WAITING_BYTES) end("connection-lost");
    if (endReason !== null) return Promise.reject(new UploaderEndedError(endReason));
    return new Promise<void>((resolve, reject) => {
      queue.push({ ...upload, bytes, resolve, reject });
      waitingBytes += bytes;
      void drain();
    });
  };

  return {
    putMedia: (seq, blob) => enqueue({ send: (limit) => opts.putMedia(seq, blob, limit) }, blob.size),
    putState: (messages) => enqueue({ send: (limit) => opts.putState(messages, limit) }),
    finish: (durationMs) =>
      enqueue({
        send: (limit) => opts.finish(durationMs, limit),
        landed: (e) => e instanceof RecordingApiError && e.status === 409 && e.code === "recording.not_recording",
      }),
  };
}
