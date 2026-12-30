// The recorder in the owner's browser (spec 041) against a fake MediaRecorder, fake streams, a fake reader and a fake recording
// API with the real API's methods. The modules load through import.meta.glob so that, on a base without them, the first
// assertion fails instead of the import.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReaderSnapshot, ReaderStateApi, SnapshotChange, StreamMessage } from "@sefaria-social/session";
import type * as RecorderModule from "./recorder";
import type * as ControllerModule from "./recording-controller";
import { RecordingApiError } from "./recording-api";

const mods = {
  recorder: import.meta.glob<typeof RecorderModule>("./recorder.ts"),
  controller: import.meta.glob<typeof ControllerModule>("./recording-controller.ts"),
};

async function loadRecorder() {
  const mod = await mods.recorder["./recorder.ts"]?.();
  expect(mod, "app/src/features/recording/recorder.ts exists").toBeDefined();
  return mod!;
}

const track = (kind: "audio" | "video", id: string) => ({ kind, id, readyState: "live" }) as unknown as MediaStreamTrack;
const fakeStream = (tracks: MediaStreamTrack[]) =>
  ({
    tracks,
    getTracks: () => [...tracks],
    getVideoTracks: () => tracks.filter((t) => t.kind === "video"),
    getAudioTracks: () => tracks.filter((t) => t.kind === "audio"),
  }) as unknown as MediaStream & { tracks: MediaStreamTrack[] };

/** A MediaRecorder the test drives: `chunk()` is a timeslice ending; `stop()` delivers the last chunk, then `stop`. */
function fakeMediaRecorders() {
  const made: {
    stream: MediaStream & { tracks?: MediaStreamTrack[] };
    options: RecorderModule.MediaRecorderOptionsLike;
    rec: RecorderModule.MediaRecorderLike & {
      timeslice: number | null;
      stops: number;
      pauses: number;
      chunk(label: string): void;
      data(blob: Blob): void;
    };
  }[] = [];
  const create = (stream: MediaStream, options: RecorderModule.MediaRecorderOptionsLike) => {
    const rec = {
      state: "inactive" as "inactive" | "recording" | "paused",
      mimeType: options.mimeType ?? "",
      ondataavailable: null as ((e: { data: Blob }) => void) | null,
      onstop: null as (() => void) | null,
      onerror: null as ((e: unknown) => void) | null,
      timeslice: null as number | null,
      stops: 0,
      start(timeslice?: number) {
        rec.state = "recording";
        rec.timeslice = timeslice ?? null;
      },
      chunk(label: string) {
        rec.data(new Blob([label]));
      },
      data(blob: Blob) {
        rec.ondataavailable?.({ data: blob });
      },
      pauses: 0,
      pause() {
        rec.pauses++;
        rec.state = "paused";
      },
      resume() {
        rec.state = "recording";
      },
      stop() {
        rec.stops++;
        if (rec.state === "inactive") return;
        rec.state = "inactive";
        rec.chunk("last chunk");
        setTimeout(() => rec.onstop?.(), 0);
      },
    };
    made.push({ stream, options, rec });
    return rec;
  };
  return { made, create };
}

/** A reader whose person moves: `move(url)` reports a change, like the room's outgoing view. */
function fakeReader() {
  let url = "/Genesis.1";
  const listeners = new Set<(c: SnapshotChange, s: ReaderSnapshot) => void>();
  const snapshot = (): ReaderSnapshot => ({ v: 1, url, nav: null, slices: {} });
  const api: ReaderStateApi = {
    getSnapshot: snapshot,
    applySnapshot: async () => ({ warnings: [] }),
    subscribe(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    onLocalInput: () => () => undefined,
    applying: false,
  };
  return {
    api,
    move(next: string) {
      url = next;
      for (const cb of listeners) cb({ url: next }, snapshot());
    },
  };
}

/** What the fake server answers an upload with: an error, or null to store it. */
type Answer = (upload: "media" | "state" | "finish", seq: number) => Error | null;

function fakeApi(opts: { failMedia?: boolean; answer?: Answer } = {}) {
  const refusal = (upload: "media" | "state" | "finish", seq: number) => {
    const error = opts.answer?.(upload, seq);
    if (error) throw error;
  };
  const log: string[] = [];
  const media: { id: string; seq: number; text: Promise<string> }[] = [];
  const state: StreamMessage[] = [];
  const finished: { id: string; durationMs: number }[] = [];
  let mediaAttempts = 0;
  return {
    log,
    media,
    state,
    finished,
    mediaAttempts: () => mediaAttempts,
    start: vi.fn(async () => ({ kind: "ok" as const, id: "rec-1" })),
    async putMedia(id: string, seq: number, blob: Blob) {
      mediaAttempts++;
      if (opts.failMedia) throw new Error("network down");
      refusal("media", seq);
      log.push(`media ${seq}`);
      media.push({ id, seq, text: blob.text() });
    },
    async putState(_id: string, messages: StreamMessage[]) {
      refusal("state", messages[0]!.seq);
      log.push(`state ${messages.length}`);
      state.push(...messages);
    },
    async finish(id: string, durationMs: number) {
      refusal("finish", 0);
      log.push("finish");
      finished.push({ id, durationMs });
    },
  };
}

/** The page's clock starts at 0 when the time of day is this. */
const TIME_OF_DAY = Date.UTC(2026, 0, 5, 18, 0, 0);

/** Let everything that waits only on settled promises run. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** Manual timers and clock: `tick()` runs the recorder's intervals once. */
function fakeTime(start = 1_000) {
  let t = start;
  const intervals = new Map<number, { cb: () => void; ms: number }>();
  let next = 1;
  return {
    now: () => t,
    advance: (ms: number) => void (t += ms),
    setInterval: (cb: () => void, ms: number) => {
      const id = next++;
      intervals.set(id, { cb, ms });
      return id;
    },
    clearInterval: (id: unknown) => void intervals.delete(id as number),
    tick: () => [...intervals.values()].forEach((i) => i.cb()),
    intervals,
  };
}

function setup(
  mod: typeof RecorderModule,
  opts: { failMedia?: boolean; answer?: Answer; supported?: string[]; fakeTimers?: boolean } = {},
) {
  const api = fakeApi(opts);
  const reader = fakeReader();
  const time = fakeTime();
  const recorders = fakeMediaRecorders();
  const video = track("video", "canvas-video");
  const audio = track("audio", "mixed-audio");
  const compositor = { stream: fakeStream([video]), start: vi.fn(), stop: vi.fn() };
  const mixer = { stream: fakeStream([audio]) };
  const statuses: string[] = [];
  const ends: unknown[] = [];
  const connection: string[] = [];
  const warnings: unknown[] = [];
  const supported = opts.supported ?? ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
  const recorder = mod.createSessionRecorder({
    api,
    recordingId: "rec-1",
    reader: reader.api,
    mixer,
    compositor,
    createMediaRecorder: recorders.create,
    isTypeSupported: (m) => supported.includes(m),
    makeStream: fakeStream,
    // Either the test's own clock, where a wait passes at once, or vitest's fake timers, where the test lets time pass.
    ...(opts.fakeTimers
      ? { now: () => Date.now() }
      : {
          now: time.now,
          setInterval: time.setInterval,
          clearInterval: time.clearInterval,
          sleep: async (ms: number) => time.advance(ms),
        }),
    timeOfDay: opts.fakeTimers ? () => Date.now() : () => TIME_OF_DAY + time.now(),
    onChange: (s, end) => {
      statuses.push(s);
      if (end) ends.push(end);
    },
    onConnection: (c) => connection.push(c),
    onLimitWarning: (w) => warnings.push(w),
  });
  return { api, reader, time, recorders, recorder, compositor, video, audio, statuses, ends, connection, warnings };
}

/** A recording controller over a fake call whose participants and tracks the test sets; what reached the mixer, compositor and API. */
async function recordingCall() {
  const mod = await loadRecorder();
  const controllerMod = (await mods.controller["./recording-controller.ts"]!())!;
  const api = fakeApi();
  const host = { report: () => undefined, ui: { interfaceLang: "english" } };
  const listeners = new Set<() => void>();
  const people = {
    me: { id: "u:1", name: "Leader", local: true, mic: true, camera: true, screen: false, speaking: false },
    guest: { id: "u:2", name: "Guest", local: false, mic: true, camera: true, screen: false, speaking: true },
  };
  let participants = [people.guest, people.me];
  let audio = [track("audio", "guest"), track("audio", "mic")];
  const media = {
    audioTracks: () => audio,
    localAudioTrack: () => audio.find((t) => t.id === "mic") ?? null,
    participants: () => participants,
    subscribe(cb: () => void) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
  const call = {
    media: () => media as never,
    subscribe: (cb: () => void) => (listeners.add(cb), () => void listeners.delete(cb)),
  };
  const mixed: string[][] = [];
  let drawn: () => readonly { id: string }[] = () => [];
  const recorders = fakeMediaRecorders();
  const time = fakeTime();
  const controller = controllerMod.createRecordingController({
    host: host as never,
    api,
    call,
    roomTitle: async () => "Daf Yomi",
    reader: () => fakeReader().api,
    createMixer: () => ({
      stream: fakeStream([track("audio", "mixed")]),
      setTracks: (ts) => void mixed.push(ts.map((t) => t.id)),
      dispose: vi.fn(),
    }),
    createCompositor: (o) => {
      drawn = o.participants;
      return { stream: fakeStream([track("video", "canvas")]), start: vi.fn(), stop: vi.fn(), draw: vi.fn() };
    },
    createRecorder: (o) =>
      mod.createSessionRecorder({
        ...o,
        createMediaRecorder: recorders.create,
        isTypeSupported: () => true,
        makeStream: fakeStream,
        now: time.now,
        setInterval: time.setInterval,
        clearInterval: time.clearInterval,
        sleep: async (ms) => time.advance(ms),
      }),
  });
  const change = (next: { participants?: typeof participants; audio?: MediaStreamTrack[] }) => {
    if (next.participants) participants = next.participants;
    if (next.audio) audio = next.audio;
    listeners.forEach((cb) => cb());
  };
  return { controller, api, mixed, drawn: () => drawn(), people, change, time, recorders };
}

describe("only the leader is recorded, with the talking head's place (spec 051)", () => {
  // @feature SHIUR-002 Only the leader is recorded, with the talking head's place
  // @ac 051/AC-001
  it("mixes only the recording person's microphone, whoever else speaks, joins or leaves", async () => {
    const r = await recordingCall();
    await r.controller.start("room-1");
    expect(r.mixed.at(-1)).toEqual(["mic"]);
    r.change({ audio: [track("audio", "guest"), track("audio", "third"), track("audio", "mic")] });
    r.change({ audio: [track("audio", "mic")] });
    expect(r.mixed.every((ids) => ids.length === 1 && ids[0] === "mic")).toBe(true);
    await r.controller.stop();
  });

  // @feature SHIUR-002 Only the leader is recorded, with the talking head's place
  // @ac 051/AC-002
  it("draws only the recording person's own camera, never another participant's", async () => {
    const r = await recordingCall();
    await r.controller.start("room-1");
    expect(r.drawn().map((p) => p.id)).toEqual(["u:1"]);
    r.change({ participants: [r.people.guest] }); // the leader's tile went (camera off, a reconnect): the title card
    expect(r.drawn()).toEqual([]);
    await r.controller.stop();
  });

  // @feature SHIUR-002 Only the leader is recorded, with the talking head's place
  // @ac 051/AC-003
  it("keeps the camera's state and the talking head's place in the timeline's social.overlay slice", async () => {
    const heads = import.meta.glob<typeof import("../av/head-place")>("../av/head-place.ts");
    const head = await heads["../av/head-place.ts"]?.();
    expect(head, "app/src/features/av/head-place.ts exists").toBeDefined();
    head!.setHeadPlace({ left: 600, top: 400, width: 200, height: 150 }, { width: 1000, height: 800 });
    const r = await recordingCall();
    await r.controller.start("room-1");
    r.time.advance(1_000);
    head!.setHeadPlace({ left: 0, top: 0, width: 200, height: 150 }, { width: 1000, height: 800 });
    r.time.advance(1_000);
    r.change({ participants: [{ ...r.people.me, camera: false }, r.people.guest] });
    await r.controller.stop();
    const overlays = r.api.state.map((m) =>
      m.type === "keyframe" ? m.snapshot.slices["social.overlay"]?.value : m.change.slices?.["social.overlay"]?.value,
    );
    expect(overlays.filter(Boolean)).toEqual([
      { camera: true, head: { x: 0.6, y: 0.5, w: 0.2, h: 0.188 } },
      { camera: true, head: { x: 0, y: 0, w: 0.2, h: 0.188 } },
      { camera: false, head: { x: 0, y: 0, w: 0.2, h: 0.188 } },
      { camera: false, head: { x: 0, y: 0, w: 0.2, h: 0.188 } },
    ]);
    head!.setHeadPlace(null);
  });
});

describe("Record on and off (spec 050)", () => {
  // @feature SESS-074 Record on and off during a session, on one clock
  // @ac 050/AC-001
  it("pauses the media and the clock, sends nothing while paused, and cuts the paused time from both tracks", async () => {
    const mod = await loadRecorder();
    const { api, reader, time, recorders, recorder } = setup(mod);
    expect(typeof recorder.pause, "the recorder can pause").toBe("function");
    recorder.start();
    const [{ rec }] = recorders.made as [(typeof recorders.made)[number]];

    time.advance(1_000);
    reader.move("/Genesis.2");
    time.advance(2_000);
    recorder.pause!();
    expect(rec.pauses).toBe(1);
    expect(recorder.paused!()).toBe(true);
    time.advance(5_000);
    reader.move("/Genesis.9"); // while paused: not recorded
    time.advance(5_000);
    recorder.resume!();
    expect(recorder.paused!()).toBe(false);
    time.advance(2_000);
    reader.move("/Genesis.3");
    time.advance(1_000);
    await recorder.stop();

    expect(api.finished).toEqual([{ id: "rec-1", durationMs: 6_000 }]);
    expect(api.state.map((m) => [m.type, m.t, m.type === "keyframe" ? m.snapshot.url : m.change.url])).toEqual([
      ["keyframe", 0, "/Genesis.1"],
      ["change", 1_000, "/Genesis.2"],
      ["keyframe", 3_000, "/Genesis.9"], // resuming says where the reader is now, at the clock's own 3 s
      ["change", 5_000, "/Genesis.3"],
      ["keyframe", 6_000, "/Genesis.3"],
    ]);
  });
});

describe("recording a session in the owner's browser (spec 041)", () => {
  // @feature SESS-064 Record a room's session (state and call media) in the owner's browser
  // @ac 041/AC-007
  it("records the composited video and mixed audio in 5 s chunks on the state's clock, and Stop uploads the last chunk, a final keyframe, then finishes", async () => {
    const mod = await loadRecorder();
    const { api, reader, time, recorders, recorder, compositor, video, audio } = setup(mod, {
      supported: ["video/webm", "video/mp4"],
    });

    recorder.start();
    const [{ stream, options, rec }] = recorders.made as [(typeof recorders.made)[number]];
    expect(stream.tracks).toEqual([video, audio]);
    expect(options).toEqual({ mimeType: "video/webm", videoBitsPerSecond: 600_000, audioBitsPerSecond: 64_000 });
    expect(rec.timeslice).toBe(5_000);
    expect(compositor.start).toHaveBeenCalledTimes(1);

    time.advance(2_000);
    reader.move("/Genesis.2");
    time.advance(3_000);
    rec.chunk("chunk 0");
    time.tick(); // the 5 s state batch
    time.advance(5_000);
    rec.chunk("chunk 1");
    time.advance(1_500);
    await recorder.stop();

    expect(api.media.map((m) => m.seq)).toEqual([0, 1, 2]);
    expect(await Promise.all(api.media.map((m) => m.text))).toEqual(["chunk 0", "chunk 1", "last chunk"]);
    expect(api.state.map((m) => [m.type, m.seq, m.t])).toEqual([
      ["keyframe", 0, 0],
      ["change", 1, 2_000],
      ["keyframe", 2, 11_500],
    ]);
    expect(api.finished).toEqual([{ id: "rec-1", durationMs: 11_500 }]);
    expect(api.log).toEqual(["media 0", "state 2", "media 1", "media 2", "state 1", "finish"]);
    expect(recorder.status()).toBe("stopped");
    expect(compositor.stop).toHaveBeenCalled();
    expect(time.intervals.size).toBe(0);
  });

  // @feature SESS-064 Record a room's session (state and call media) in the owner's browser
  // @ac 041/AC-008
  it("stops recording after uploads fail for ten minutes, keeps what was stored and does not finish", async () => {
    const mod = await loadRecorder();
    const { api, time, recorders, recorder, compositor, statuses } = setup(mod, { failMedia: true });

    recorder.start();
    const [{ rec }] = recorders.made as [(typeof recorders.made)[number]];
    time.tick(); // the opening keyframe is stored
    time.advance(5_000);
    rec.chunk("chunk 0");
    await vi.waitFor(() => expect(recorder.status()).toBe("failed"));

    expect(api.mediaAttempts()).toBe(24); // spec 108 AC-001: retried for ten minutes, where it was three times
    expect(time.now()).toBe(1_000 + 5_000 + 600_000);
    expect(statuses).toEqual(["failed"]);
    expect(rec.state).toBe("inactive");
    expect(compositor.stop).toHaveBeenCalled();
    expect(time.intervals.size).toBe(0);
    rec.chunk("chunk 1");
    await recorder.stop();
    expect(api.mediaAttempts()).toBe(24);
    expect(api.state.map((m) => m.type)).toEqual(["keyframe"]);
    expect(api.finished).toEqual([]);
  });

  // @feature SESS-064 Record a room's session (state and call media) in the owner's browser
  // Spec 051 replaced the mixing of every participant (was @ac 041/AC-008): only the recording person's microphone is fed.
  it("tells the owner when the upload failed, and feeds the mixer the owner's microphone as the call changes", async () => {
    const mod = await loadRecorder();
    const controllerMod = (await mods.controller["./recording-controller.ts"]!())!;
    const api = fakeApi({ failMedia: true });
    const reports: string[] = [];
    const host = { report: (e: { name: string }) => reports.push(e.name), ui: { interfaceLang: "english" } };
    const callListeners = new Set<() => void>();
    const mediaListeners = new Set<() => void>();
    let audioTracks = [track("audio", "mic")];
    const media = {
      audioTracks: () => audioTracks,
      localAudioTrack: () => audioTracks[0] ?? null,
      participants: () => [],
      subscribe(cb: () => void) {
        mediaListeners.add(cb);
        return () => void mediaListeners.delete(cb);
      },
    };
    const call = {
      media: () => media as never,
      subscribe(cb: () => void) {
        callListeners.add(cb);
        return () => void callListeners.delete(cb);
      },
    };
    const mixed: string[][] = [];
    const recorders = fakeMediaRecorders();
    const time = fakeTime();
    const controller = controllerMod.createRecordingController({
      host: host as never,
      api,
      call,
      roomTitle: async () => "Daf Yomi",
      reader: () => fakeReader().api,
      createMixer: () => ({
        stream: fakeStream([track("audio", "mixed")]),
        setTracks: (ts) => void mixed.push(ts.map((t) => t.id)),
        dispose: vi.fn(),
      }),
      createCompositor: () => ({ stream: fakeStream([track("video", "canvas")]), start: vi.fn(), stop: vi.fn(), draw: vi.fn() }),
      createRecorder: (o) =>
        mod.createSessionRecorder({
          ...o,
          createMediaRecorder: recorders.create,
          isTypeSupported: () => true,
          makeStream: fakeStream,
          now: time.now,
          setInterval: time.setInterval,
          clearInterval: time.clearInterval,
          sleep: async (ms) => time.advance(ms),
        }),
      now: () => 50_000,
    });

    await controller.start("room-1");
    expect(api.start).toHaveBeenCalledWith("room-1", undefined, "en"); // spec 054: the transcript's language
    expect(controller.view()).toEqual({ kind: "recording", roomId: "room-1", since: 50_000 });
    audioTracks = [track("audio", "mic"), track("audio", "guest")];
    mediaListeners.forEach((cb) => cb());
    expect(mixed).toEqual([["mic"], ["mic"]]);

    recorders.made[0]!.rec.chunk("chunk 0");
    await vi.waitFor(() =>
      expect(controller.view()).toEqual({ kind: "failed", roomId: "room-1", reason: "connection-lost", savedUntil: null }),
    );
    expect(reports).toEqual(["recording.start", "recording.error"]);
    expect(mediaListeners.size).toBe(0);
    expect(callListeners.size).toBe(0);
  });
});

describe("a recording through a loss of the server (spec 108)", () => {
  afterEach(() => void vi.useRealTimers());

  const down = () => new TypeError("Failed to fetch");

  /** A recording on vitest's fake timers whose server the test takes away; `record(n)` records n timeslices of 5 seconds. */
  async function recording(answer: Answer = () => null) {
    vi.useFakeTimers({ now: TIME_OF_DAY });
    const server = { answer };
    const mod = await loadRecorder();
    const r = setup(mod, { fakeTimers: true, answer: (upload, seq) => server.answer(upload, seq) });
    r.recorder.start();
    const { rec } = r.recorders.made[0]!;
    const record = async (timeslices: number) => {
      for (let i = 0; i < timeslices; i++) {
        await vi.advanceTimersByTimeAsync(5_000);
        rec.chunk("chunk");
      }
      await vi.advanceTimersByTimeAsync(0);
    };
    return { ...r, rec, server, record };
  }

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-001, 108/AC-003
  it("goes on recording through three minutes without the server, and every chunk and move arrives in order", async () => {
    const r = await recording();
    await r.record(2);
    r.server.answer = down;
    await r.record(18);
    r.reader.move("/Genesis.2");
    await r.record(18);
    expect(r.recorder.status()).toBe("recording");
    expect(r.connection).toEqual(["retrying"]);
    expect(r.api.media.map((m) => m.seq)).toEqual([0, 1]);
    r.server.answer = () => null;
    await r.record(6);
    expect(r.connection).toEqual(["retrying", "recovered"]);
    expect(r.api.media.map((m) => m.seq)).toEqual(Array.from({ length: 44 }, (_, i) => i));
    void r.recorder.stop();
    await vi.advanceTimersByTimeAsync(1);
    expect(r.api.state.map((m) => [m.type, m.seq, m.t])).toEqual([
      ["keyframe", 0, 0],
      ["keyframe", 1, 100_000], // the writer sends a whole keyframe for the first move after a quiet minute
      ["keyframe", 2, 220_000],
    ]);
    expect(r.api.finished).toEqual([{ id: "rec-1", durationMs: 220_000 }]);
    expect(r.recorder.status()).toBe("stopped");
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-005
  it("stops after ten minutes without the server, saying when the last stored chunk was made", async () => {
    const r = await recording();
    await r.record(4);
    r.server.answer = down;
    await r.record(120);
    expect(r.recorder.status()).toBe("recording");
    await r.record(1);
    expect(r.statuses).toEqual(["failed"]);
    expect(r.ends).toEqual([{ reason: "connection-lost", savedUntil: TIME_OF_DAY + 20_000 }]);
    expect(r.rec.state).toBe("inactive");
    r.server.answer = () => null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.api.finished, "the server finishes it").toEqual([]);
    expect(r.api.media).toHaveLength(4);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-006, 108/AC-007
  it("finishes a refused recording with the stored length, where the server would still take it", async () => {
    const cases: [number, string, string, { id: string; durationMs: number }[]][] = [
      [413, "recording.too_large", "size-limit", [{ id: "rec-1", durationMs: 10_000 }]],
      [409, "recording.out_of_order", "refused", [{ id: "rec-1", durationMs: 10_000 }]],
      [409, "recording.not_recording", "ended-elsewhere", []],
      [404, "recording.not_found", "ended-elsewhere", []],
      [403, "recording.forbidden", "not-allowed", []],
    ];
    for (const [status, code, reason, finished] of cases) {
      const r = await recording((upload, seq) => (upload === "media" && seq === 2 ? new RecordingApiError(status, code) : null));
      await r.record(5);
      expect(r.ends, code).toEqual([{ reason, savedUntil: TIME_OF_DAY + 10_000 }]);
      expect(r.statuses, code).toEqual(["failed"]);
      expect(r.api.mediaAttempts(), code).toBe(3);
      expect(r.api.finished, code).toEqual(finished);
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("retries the finish of a refused recording without telling the leader it is reconnecting", async () => {
    let finishes = 0;
    const r = await recording((upload, seq) => {
      if (upload === "media" && seq === 1) return new RecordingApiError(413, "recording.too_large");
      return upload === "finish" && ++finishes < 3 ? down() : null;
    });
    await r.record(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(r.api.finished).toEqual([{ id: "rec-1", durationMs: 5_000 }]);
    expect(finishes).toBe(3);
    expect(r.connection).toEqual([]);
    expect(r.statuses).toEqual(["failed"]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-006
  it("does not finish a recording of which no media was stored", async () => {
    const r = await recording((upload) => (upload === "media" ? new RecordingApiError(400, "request.invalid") : null));
    await r.record(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(r.ends).toEqual([{ reason: "refused", savedUntil: null }]);
    expect(r.api.finished).toEqual([]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("stays stopping when Stop is pressed during an outage, then uploads what is held and finishes", async () => {
    const r = await recording();
    await r.record(2);
    r.server.answer = down;
    await r.record(2);
    void r.recorder.stop();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.recorder.status()).toBe("stopping");
    r.server.answer = () => null;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(r.recorder.status()).toBe("stopped");
    expect(r.api.media.map((m) => m.seq)).toEqual([0, 1, 2, 3, 4]);
    expect(r.api.log.at(-1)).toBe("finish");
    expect(r.api.finished).toEqual([{ id: "rec-1", durationMs: 20_000 }]);
    expect(r.statuses).toEqual(["stopping", "stopped"]);
    expect(r.ends, "the leader stopped it").toEqual([]);
  });
});

describe("the limits of one recording (spec 108)", () => {
  const MiB = 1024 * 1024;
  const MINUTE = 60_000;
  const media = (size: number) => ({ size, text: async () => "" }) as unknown as Blob;

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-008
  it("warns once at 90% of two hours, and stops cleanly one timeslice before them; paused time counts for neither", async () => {
    const mod = await loadRecorder();
    const { api, time, recorders, recorder, statuses, ends, warnings } = setup(mod);
    recorder.start();
    const { rec } = recorders.made[0]!;
    time.advance(60 * MINUTE);
    recorder.pause!();
    time.advance(60 * MINUTE);
    time.tick();
    recorder.resume!();
    time.advance(48 * MINUTE - 1);
    time.tick();
    expect(warnings).toEqual([]);
    time.advance(1);
    time.tick();
    expect(warnings).toEqual([{ limit: "length", minutesLeft: 12 }]);
    time.advance(12 * MINUTE - 5_001);
    time.tick();
    expect(recorder.status()).toBe("recording");
    time.advance(1);
    rec.chunk("the chunk before the limit");
    await vi.waitFor(() => expect(recorder.status()).toBe("stopped"));
    expect(warnings).toHaveLength(1);
    expect(statuses).toEqual(["stopping", "stopped"]);
    expect(ends).toEqual([{ reason: "length-limit", savedUntil: TIME_OF_DAY + 1_000 + 180 * MINUTE - 5_000 }]);
    expect(await Promise.all(api.media.map((m) => m.text))).toEqual(["the chunk before the limit", "last chunk"]);
    expect(api.state.at(-1)).toMatchObject({ type: "keyframe", t: 120 * MINUTE - 5_000 });
    expect(api.log.at(-1)).toBe("finish");
    expect(api.finished).toEqual([{ id: "rec-1", durationMs: 120 * MINUTE - 5_000 }]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-008
  it("never finishes with more than two hours, however late the clock is read", async () => {
    const mod = await loadRecorder();
    const { api, time, recorder, ends } = setup(mod);
    recorder.start();
    time.advance(125 * MINUTE); // the computer slept
    time.tick();
    await vi.waitFor(() => expect(recorder.status()).toBe("stopped"));
    expect(ends).toMatchObject([{ reason: "length-limit" }]);
    expect(api.finished).toEqual([{ id: "rec-1", durationMs: 120 * MINUTE }]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-008
  it("warns once at 90% of 700 MB, with the minutes left at the rate so far, and stops cleanly before them", async () => {
    const mod = await loadRecorder();
    const { api, time, recorders, recorder, ends, warnings } = setup(mod);
    recorder.start();
    const { rec } = recorders.made[0]!;
    const record = async (chunks: number) => {
      for (let i = 0; i < chunks; i++) {
        time.advance(20_000);
        rec.data(media(3.5 * MiB));
        await settle();
      }
    };
    await record(179);
    expect(warnings).toEqual([]);
    await record(1); // 630 MB in 60 minutes: the last 70 MB are 6.7 minutes
    expect(warnings).toEqual([{ limit: "size", minutesLeft: 7 }]);
    await record(17);
    expect(recorder.status()).toBe("recording");
    await record(1); // 693 MB: after this there is room for the last chunk, not for another whole one and a last one
    await vi.waitFor(() => expect(recorder.status()).toBe("stopped"));
    expect(warnings).toHaveLength(1);
    expect(ends).toMatchObject([{ reason: "size-limit" }]);
    expect(api.media).toHaveLength(199);
    expect(api.finished).toEqual([{ id: "rec-1", durationMs: 198 * 20_000 }]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-008
  it("warns once in all, naming the limit that will be reached first", async () => {
    const mod = await loadRecorder();
    const warningsOf = async (chunks: number, everyMs: number, size: number) => {
      const { time, recorders, recorder, warnings } = setup(mod);
      recorder.start();
      for (let i = 0; i < chunks; i++) {
        time.advance(everyMs);
        recorders.made[0]!.rec.data(media(size));
        await settle();
      }
      expect(recorder.status()).toBe("recording");
      return warnings;
    };
    // Two hours come first; 90% of the size passes later and says nothing more.
    expect(await warningsOf(181, 39_000, 3.5 * MiB)).toEqual([{ limit: "length", minutesLeft: 11 }]);
    // Both pass 90% with the same chunk, the size a little further on.
    expect(await warningsOf(162, 40_000, 3.9 * MiB)).toEqual([{ limit: "size", minutesLeft: 12 }]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-008
  it("lets the controller go and names the limit when the recorder stopped itself, also with Stop pressed meanwhile", async () => {
    for (const pressStop of [false, true]) {
      const r = await recordingCall();
      await r.controller.start("room-1");
      const views: string[] = [];
      r.controller.subscribe(() => views.push(r.controller.view().kind));
      r.time.advance(120 * MINUTE - 5_000);
      r.time.tick();
      const stopped = pressStop ? r.controller.stop() : null;
      await vi.waitFor(() => expect(r.controller.view()).toEqual({ kind: "stopped", roomId: "room-1", reason: "length-limit" }));
      await stopped;
      expect(views).toEqual(["stopping", "stopped"]);
      expect(r.api.finished).toEqual([{ id: "rec-1", durationMs: 120 * MINUTE - 5_000 }]);
      await r.controller.start("room-1");
      expect(r.controller.view().kind, "the next recording starts").toBe("recording");
      await r.controller.stop();
    }
  });
});
