// The recorder's upload queue against a server that goes away, refuses or hangs (spec 108). Time is vitest's fake timers, given
// to the uploader as its clock and its sleep, so ten minutes without the server take no real time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamMessage } from "@sefaria-social/session";
import { createRecordingApi, RecordingApiError } from "./recording-api";
import { createUploader } from "./uploader";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const MB = 1024 * 1024;

const blob = (size: number) => ({ size }) as Blob;
const batch = (seq: number) => [{ seq }] as unknown as StreamMessage[];
const answered = (status: number, code?: string) => new RecordingApiError(status, code);
const networkError = () => new TypeError("Failed to fetch");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** An uploader over a server whose next answer the test sets: `answer` returns the error it fails with, or null to store. */
function setup(answer: (name: string, tries: number) => Error | null = () => null) {
  const server = { answer };
  const tries: { name: string; at: number; timeoutMs: number | undefined }[] = [];
  const stored: string[] = [];
  const events: string[] = [];
  const t0 = Date.now();
  const at = () => Date.now() - t0;
  const attempt = async (name: string, limit?: { timeoutMs: number }) => {
    tries.push({ name, at: at(), timeoutMs: limit?.timeoutMs });
    const error = server.answer(name, tries.filter((t) => t.name === name).length);
    if (error) throw error;
    stored.push(name);
  };
  const uploader = createUploader({
    putMedia: (seq, _blob, limit) => attempt(`media ${seq}`, limit),
    putState: (messages, limit) => attempt(`state ${messages[0]!.seq}`, limit),
    finish: (durationMs, limit) => attempt(`finish ${durationMs}`, limit),
    onRetrying: () => events.push(`retrying at ${at()}`),
    onRecovered: () => events.push(`recovered at ${at()}`),
    onEnd: (reason) => events.push(`${reason} at ${at()}`),
    now: () => Date.now(),
    sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
  });
  const media = (seq: number, size = 1) => void uploader.putMedia(seq, blob(size)).catch(() => undefined);
  const state = (seq: number) => void uploader.putState(batch(seq)).catch(() => undefined);
  return { uploader, server, tries, stored, events, media, state };
}

describe("uploads that fail for a reason that may pass (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-001
  it("retries no connection, a timeout, 401, 408, 429 and 5xx, with waits that grow to 30 seconds and stay there", async () => {
    const passing = [
      networkError(),
      new DOMException("timed out", "TimeoutError"),
      ...[401, 408, 429, 500, 503].map((s) => answered(s)),
    ];
    for (const error of passing) {
      const { tries, events, media } = setup(() => error);
      media(0);
      await vi.advanceTimersByTimeAsync(3 * MINUTE);
      const waits = tries.slice(1).map((t, i) => t.at - tries[i]!.at);
      expect(waits, String(error)).toEqual([1, 2, 4, 8, 16, 30, 30, 30, 30].map((s) => s * SECOND));
      expect(events).toEqual(["retrying at 0"]);
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-001, 108/AC-003
  it("holds what is made during an outage and uploads it in its original order when the server answers again", async () => {
    const { server, tries, stored, events, media, state } = setup(() => networkError());
    media(0);
    state(0);
    await vi.advanceTimersByTimeAsync(MINUTE);
    media(1);
    state(3);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    media(2);
    expect(new Set(tries.map((t) => t.name)), "only the oldest upload is tried").toEqual(new Set(["media 0"]));
    server.answer = () => null;
    await vi.advanceTimersByTimeAsync(30 * SECOND);
    expect(stored).toEqual(["media 0", "state 0", "media 1", "state 3", "media 2"]);
    expect(events).toEqual(["retrying at 0", "recovered at 181000"]);
    // The next outage is a new one: it says so again, and its waits start at one second.
    server.answer = () => networkError();
    media(3);
    await vi.advanceTimersByTimeAsync(3 * SECOND);
    const again = tries.filter((t) => t.name === "media 3").map((t) => t.at);
    expect(again.map((t) => t - again[0]!)).toEqual([0, 1 * SECOND, 3 * SECOND]);
    expect(events).toEqual(["retrying at 0", "recovered at 181000", "retrying at 210000"]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-005
  it("ends with connection-lost at ten minutes of unbroken failure, not before and not at a later retry", async () => {
    const { uploader, tries, events, media } = setup(() => answered(503));
    media(0);
    media(1);
    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1);
    expect(events).toEqual(["retrying at 0"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(events).toEqual(["retrying at 0", "connection-lost at 600000"]);
    const made = tries.length;
    await expect(uploader.putMedia(2, blob(1))).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(tries.length, "nothing is tried after the end").toBe(made);
    expect(events).toHaveLength(2);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-005
  it("counts the ten minutes anew after any success", async () => {
    const { server, events, media } = setup(() => networkError());
    media(0);
    await vi.advanceTimersByTimeAsync(9 * MINUTE);
    server.answer = (name) => (name === "media 0" ? null : networkError());
    media(1);
    await vi.advanceTimersByTimeAsync(9 * MINUTE);
    expect(events).toEqual(["retrying at 0", "recovered at 541000", "retrying at 541000"]);
    await vi.advanceTimersByTimeAsync(MINUTE + SECOND);
    expect(events.at(-1)).toBe("connection-lost at 1141000");
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-005
  it("gives a try 30 seconds, and the last one only the time that is left", async () => {
    const events: string[] = [];
    const given: number[] = [];
    const t0 = Date.now();
    const uploader = createUploader({
      // A server that never answers: each try fails when its time is up.
      putMedia: (_seq, _blob, limit) => {
        given.push(limit?.timeoutMs);
        return new Promise<void>((_, reject) => setTimeout(() => reject(networkError()), limit?.timeoutMs));
      },
      putState: async () => undefined,
      finish: async () => undefined,
      onEnd: (reason) => events.push(`${reason} at ${Date.now() - t0}`),
      now: () => Date.now(),
      sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
    });
    uploader.putMedia(0, blob(1)).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(11 * MINUTE);
    // Tries end at 30 s (the first failure), then every wait + 30 s; the ten minutes run from the first failure.
    expect(events).toEqual(["connection-lost at 630000"]);
    expect(given.slice(0, -1).every((ms) => ms === 30 * SECOND)).toBe(true);
    expect(given.at(-1)).toBe(29 * SECOND);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-010
  it("ends with connection-lost when more than 60 MB of media wait, the chunk in flight included", async () => {
    const { stored, server, events, media } = setup(() => networkError());
    for (let seq = 0; seq < 15; seq++) media(seq, 4 * MB);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(events, "exactly 60 MB may wait").toEqual(["retrying at 0"]);
    media(15, 1);
    expect(events).toEqual(["retrying at 0", "connection-lost at 60000"]);
    server.answer = () => null;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(stored, "what was held is dropped").toEqual([]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-010
  it("counts only what still waits: uploaded media frees its bytes", async () => {
    const { server, stored, events, media } = setup(() => null);
    for (let seq = 0; seq < 30; seq++) {
      media(seq, 4 * MB);
      await vi.advanceTimersByTimeAsync(5 * SECOND);
    }
    expect(stored).toHaveLength(30);
    server.answer = () => networkError();
    for (let seq = 30; seq < 45; seq++) media(seq, 4 * MB);
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual(["retrying at 150000"]);
  });
});

describe("uploads the server refuses for good (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-006
  it("stops at the first answer and names its reason, for media and for state", async () => {
    const refusals: [number, string | undefined, string][] = [
      [413, "recording.too_large", "size-limit"],
      [413, "request.too_large", "refused"],
      [409, "recording.not_recording", "ended-elsewhere"],
      [409, undefined, "ended-elsewhere"],
      [409, "recording.out_of_order", "refused"],
      [404, "recording.not_found", "ended-elsewhere"],
      [403, "recording.forbidden", "not-allowed"],
      [400, "request.invalid", "refused"],
    ];
    for (const [status, code, reason] of refusals) {
      for (const kind of ["media", "state"] as const) {
        const { tries, events, media, state } = setup(() => answered(status, code));
        ({ media, state })[kind](0);
        media(1);
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(
          tries.map((t) => t.name),
          `${kind} ${status} ${code}`,
        ).toEqual([`${kind} 0`]);
        expect(events, `${kind} ${status} ${code}`).toEqual([`${reason} at 0`]);
      }
    }
  });
});

describe("finishing under the same rules (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("retries finish after everything before it, and takes 409 on a retry as an earlier try that landed", async () => {
    const { uploader, tries, stored, events, media } = setup((name, n) =>
      name.startsWith("finish") ? (n < 3 ? networkError() : answered(409, "recording.not_recording")) : null,
    );
    expect(typeof uploader.finish, "the uploader finishes the recording").toBe("function");
    media(0);
    const finished = uploader.finish(5_000);
    await vi.advanceTimersByTimeAsync(MINUTE);
    await expect(finished).resolves.toBeUndefined();
    expect(stored).toEqual(["media 0"]);
    expect(tries.map((t) => t.name)).toEqual(["media 0", "finish 5000", "finish 5000", "finish 5000"]);
    expect(events).toEqual(["retrying at 0", "recovered at 3000"]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-006
  it("takes 409 on the first finish as a recording that was ended elsewhere", async () => {
    const { uploader, tries, events } = setup(() => answered(409, "recording.not_recording"));
    expect(typeof uploader.finish, "the uploader finishes the recording").toBe("function");
    await expect(uploader.finish(5_000)).rejects.toThrow();
    expect(tries).toHaveLength(1);
    expect(events).toEqual(["ended-elsewhere at 0"]);
  });
});

describe("the recording API's uploads (spec 108)", () => {
  const api = (over: Partial<Parameters<typeof createRecordingApi>[0]>) =>
    createRecordingApi({
      apiOrigin: "https://social.test",
      getToken: async () => "t",
      fetch: async () => new Response(),
      ...over,
    });
  const uploads = (a: ReturnType<typeof api>) => [
    () => a.putMedia("rec-1", 0, new Blob(["x"])),
    () => a.putState("rec-1", batch(0)),
    () => a.finish("rec-1", 1_000),
  ];

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-001
  it("gives up on a request that hangs after 30 seconds, whether the server or the token is what hangs", async () => {
    const never = () => new Promise<never>(() => undefined);
    for (const a of [api({ fetch: never }), api({ getToken: never })]) {
      for (const upload of uploads(a)) {
        let outcome = "waiting";
        upload().catch((e: unknown) => (outcome = e instanceof RecordingApiError ? "an answer" : "no answer"));
        await vi.advanceTimersByTimeAsync(30 * SECOND - 1);
        expect(outcome).toBe("waiting");
        await vi.advanceTimersByTimeAsync(1);
        expect(outcome).toBe("no answer");
      }
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-006
  it("carries the status and the server's error code out, and the status alone when the body is something else", async () => {
    const answers: [Response, { status: number; code: string | undefined }][] = [
      [
        Response.json({ error: { code: "recording.too_large", message: "m" } }, { status: 413 }),
        { status: 413, code: "recording.too_large" },
      ],
      [new Response("<html>bad gateway</html>", { status: 502 }), { status: 502, code: undefined }],
      [Response.json({ error: { code: 7 } }, { status: 409 }), { status: 409, code: undefined }],
    ];
    for (const [response, expected] of answers) {
      for (const upload of uploads(api({ fetch: async () => response.clone() }))) {
        const error = await upload().catch((e: unknown) => e);
        const { status, code } = error as RecordingApiError;
        expect({ status, code }).toEqual(expected);
      }
    }
  });
});
