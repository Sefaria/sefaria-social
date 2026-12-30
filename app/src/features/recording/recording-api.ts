// The recording calls the owner's browser makes (spec 041; design docs/design/session-recording-and-broadcast.md 4.5). Plain
// fetch against host.config.apiOrigin with the viewer's identity token as a bearer, like the generated client does for the
// rooms API; the token comes from the host each time and is never stored, logged or put in a URL.
import { z } from "zod";
import type { SurfaceHost } from "@sefaria-social/host-contract";
import type { StreamMessage } from "@sefaria-social/session";
import { documentHostFor } from "~/features/host/document-host";

/** Spec 054: the transcript languages Sofer.ai offers. */
export const TRANSCRIPT_LANGUAGES = ["en", "he", "yi", "fr"] as const;
export type TranscriptLanguage = (typeof TRANSCRIPT_LANGUAGES)[number];
const LANGUAGE_KEY = "social.transcriptLanguage";

/** The leader's last choice in this browser; English (Hebrew words in Hebrew letters) the first time (D10). */
export function rememberedLanguage(): TranscriptLanguage {
  try {
    const v = localStorage.getItem(LANGUAGE_KEY);
    return (TRANSCRIPT_LANGUAGES as readonly string[]).includes(v ?? "") ? (v as TranscriptLanguage) : "en";
  } catch {
    return "en";
  }
}

export function rememberLanguage(language: TranscriptLanguage): void {
  try {
    localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    // the choice lasts for this page
  }
}

export type StartResult =
  { kind: "ok"; id: string } | { kind: "already-recording" } | { kind: "forbidden" } | { kind: "unavailable" };

export interface RecordingApi {
  /** Spec 054: `transcriptLanguage` is the language the leader chose for the transcript (D10). */
  start(roomId: string, mime?: string, transcriptLanguage?: TranscriptLanguage): Promise<StartResult>;
  /**
   * The uploads send once and throw unless the server stored it: a RecordingApiError for an answer, anything else when there
   * was none in time. The uploader decides what is tried again.
   */
  putMedia(recordingId: string, seq: number, blob: Blob, limit?: UploadLimit): Promise<void>;
  putState(recordingId: string, messages: StreamMessage[], limit?: UploadLimit): Promise<void>;
  finish(recordingId: string, durationMs: number, limit?: UploadLimit): Promise<void>;
}

/** How long one upload may take, the token included (spec 108): a request that hangs fails like one without an answer. */
export const UPLOAD_TIMEOUT_MS = 30_000;

export interface UploadLimit {
  timeoutMs: number;
  /** Gives the upload up early. */
  signal: AbortSignal;
}

export class RecordingApiError extends Error {
  constructor(
    readonly status: number,
    /** The server's error code (server/http/errors.ts), when the answer carried one. */
    readonly code?: string,
  ) {
    super(`social API answered ${status}`);
    this.name = "RecordingApiError";
  }
}

const Started = z.object({ id: z.string().min(1) });
const Refused = z.object({ error: z.object({ code: z.string() }) });

/** `work` within `limit`: past it the request is aborted and this rejects, whatever `work` is waiting for. */
async function within(limit: UploadLimit | undefined, work: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const aborter = new AbortController();
  let giveUp: () => void = () => undefined;
  const gaveUp = new Promise<never>((_, reject) => {
    giveUp = () => {
      aborter.abort();
      reject(new Error("the upload was given up"));
    };
  });
  const timer = setTimeout(giveUp, limit?.timeoutMs ?? UPLOAD_TIMEOUT_MS);
  limit?.signal.addEventListener("abort", giveUp, { once: true });
  try {
    await Promise.race([work(aborter.signal), gaveUp]);
  } finally {
    clearTimeout(timer);
    limit?.signal.removeEventListener("abort", giveUp);
  }
}

export interface RecordingApiOptions {
  apiOrigin: string;
  getToken: () => Promise<string | null>;
  fetch?: typeof fetch;
}

export function createRecordingApi({ apiOrigin, getToken, fetch: f = (...a) => fetch(...a) }: RecordingApiOptions): RecordingApi {
  const base = apiOrigin.replace(/\/+$/, "");
  const call = async (method: string, path: string, body?: { json: unknown } | { bytes: Blob }, signal?: AbortSignal) => {
    const headers = new Headers({ "x-correlation-id": crypto.randomUUID() });
    const token = await getToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
    let payload: BodyInit | undefined;
    if (body && "json" in body) {
      headers.set("content-type", "application/json");
      payload = JSON.stringify(body.json);
    } else if (body) {
      headers.set("content-type", "application/octet-stream");
      payload = body.bytes;
    }
    return f(`${base}${path}`, { method, headers, body: payload, signal });
  };
  const upload = (limit: UploadLimit | undefined, ...[method, path, body]: Parameters<typeof call>) =>
    within(limit, async (signal) => {
      const r = await call(method, path, body, signal);
      if (r.ok) return;
      const refused = Refused.safeParse(await r.json().catch(() => null));
      throw new RecordingApiError(r.status, refused.data?.error.code);
    });
  const id = encodeURIComponent;
  return {
    async start(roomId, mime, transcriptLanguage) {
      // the server keeps the media type with the recording (chunks arrive as octet-stream)
      const r = await call("POST", `/api/v1/rooms/${id(roomId)}/recordings`, {
        json: { ...(mime ? { mime } : {}), ...(transcriptLanguage ? { transcriptLanguage } : {}) },
      });
      if (r.status === 201 || r.status === 200) {
        const parsed = Started.safeParse(await r.json().catch(() => null));
        if (parsed.success) return { kind: "ok", id: parsed.data.id };
        throw new RecordingApiError(r.status);
      }
      if (r.status === 409) return { kind: "already-recording" };
      if (r.status === 403 || r.status === 404) return { kind: "forbidden" };
      if (r.status === 503) return { kind: "unavailable" };
      throw new RecordingApiError(r.status);
    },
    putMedia: (recordingId, seq, blob, limit) =>
      upload(limit, "PUT", `/api/v1/recordings/${id(recordingId)}/media/${seq}`, { bytes: blob }),
    putState: (recordingId, messages, limit) =>
      upload(limit, "POST", `/api/v1/recordings/${id(recordingId)}/state`, { json: { messages } }),
    finish: (recordingId, durationMs, limit) =>
      upload(limit, "POST", `/api/v1/recordings/${id(recordingId)}/finish`, { json: { durationMs: Math.round(durationMs) } }),
  };
}

const built = new WeakMap<SurfaceHost, RecordingApi>();

/** The recording API built from this host (one per host). */
export function recordingApiFor(rawHost: SurfaceHost): RecordingApi {
  const host = documentHostFor(rawHost); // one per page, whichever mount asks (features/host/document-host.ts)
  let api = built.get(host);
  if (!api) {
    api = createRecordingApi({
      apiOrigin: host.config.apiOrigin,
      getToken: async () => (host.viewer.get() ? host.viewer.identityToken().catch(() => null) : null),
    });
    built.set(host, api);
  }
  return api;
}
