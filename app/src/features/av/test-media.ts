// Test support: a fake MediaEngine that records every call and lets a test play the media server (participants joining,
// speaking, the connection dropping). Not production code; the panel and controller tests use it instead of WebRTC.
import {
  asPermissionError,
  MediaPermissionError,
  type CallMedia,
  type CallParticipant,
  type ConnectOptions,
  type ConnectionState,
  type DeviceKind,
  type DeviceList,
  type DisconnectReason,
  type MediaEngine,
  type Preview,
  type TrackSource,
} from "./media";

export interface FakeCall extends CallMedia {
  options: ConnectOptions;
  disconnected: boolean;
  visible: readonly string[];
  attached: { participantId: string; source: TrackSource }[];
  calls: { mic: boolean[]; camera: boolean[]; screen: boolean[]; startAudio: number };
  /** Play the server: someone joins, changes, leaves. `pending` holds their tracks back until `release(id)`. */
  setRemote(participants: (Omit<CallParticipant, "local"> & { pending?: boolean })[]): void;
  /** Their tracks arrive (subscribed). */
  release(participantId: string): void;
  /** Play the network: reconnecting, back, or gone (with the server's reason). */
  drop(state: ConnectionState, reason?: DisconnectReason): void;
  /** Spec 115: resolves once the devices the call was joined with are on, or were refused (`holdDevices`). */
  ready?: Promise<void>;
  /** Play one of the viewer's own tracks stopping by itself (the device went away). */
  stopTrack(source: "mic" | "camera"): void;
  blockAudio(blocked: boolean): void;
  /** Play the call's audio: the tracks `audioTracks()` returns from now on (spec 041). */
  setAudioTracks(tracks: MediaStreamTrack[]): void;
  /** Play the viewer's own microphone track (spec 051): what `localAudioTrack()` returns from now on. */
  setLocalAudioTrack(track: MediaStreamTrack | null): void;
  /** Play the server setting or clearing the room metadata's `recording` (spec 041). */
  setRecording(on: boolean): void;
  /** Play the owner muting one of the viewer's tracks through the server (spec 039). */
  muteByHost(source: "microphone" | "camera" | "screen_share"): void;
  /** Spec 075: the fake always has the optional device members. */
  switchDevice(kind: DeviceKind, deviceId: string): Promise<void>;
  activeDevice(kind: DeviceKind): string | null;
  /** Spec 075: the device switches asked for, in order. */
  switches: { kind: DeviceKind; deviceId: string }[];
  /** Spec 075: the device a microphone or camera came from each time it was turned on (null: the browser's default). */
  turnedOnWith: { kind: DeviceKind; deviceId: string | null }[];
  /** Spec 075: the next switch of this kind fails like the browser would. */
  failNextSwitch(kind: DeviceKind, error: Error): void;
  /**
   * Spec 075 AC-005: the browser refuses the next switch of this kind, with the error it throws (`NotAllowedError` when it
   * blocks access, `NotReadableError` when the device is busy), mapped like the LiveKit engine maps it.
   */
  refuseNextSwitch(kind: DeviceKind, how: "blocked" | "busy"): void;
  /** Spec 075 AC-004: the browser's devices changed (the call's `onDevicesChanged` listeners hear it). */
  onDevicesChanged(cb: () => void): () => void;
  devicesChanged(): void;
  /** Spec 075: LiveKit moved this kind to another device by itself (not a switch the viewer asked for). */
  moveTo(kind: DeviceKind, deviceId: string): void;
}

export interface FakeEngine extends MediaEngine {
  calls: {
    listDevices: number;
    previews: (string | null)[];
    previewsStopped: number;
    connects: ConnectOptions[];
  };
  /** The calls this engine connected, in order. */
  connections: FakeCall[];
  /** The latest connection. */
  last(): FakeCall;
  /** The next N connects fail (a network error, or permission). */
  failNextConnects(n: number, error?: Error): void;
  denyDevices(deny: boolean): void;
  /**
   * Spec 115: from the next connect, the microphone and camera joined with are not on yet (the browser is still asking), until
   * the returned function says what became of them.
   */
  holdDevices(): (how: "on" | "refused") => Promise<void>;
  devices: DeviceList;
  /**
   * Spec 075 AC-004: play unplugging: the device leaves the browser's list and every open call hears the change.
   * `switchedFirst`: like LiveKit, a call using it moves to the first device left of its kind before it hears the change.
   */
  unplug(deviceId: string, opts?: { switchedFirst?: boolean }): void;
}

/** Options: whether the fake browser can share the screen and (spec 075) choose a speaker. */
export interface FakeEngineOptions {
  canShareScreen?: boolean;
  canChooseSpeaker?: boolean;
  /**
   * Spec 075: a call joined without a chosen device reports the first listed of each kind as in use, as LiveKit does where
   * the browser lists no "default" device; without it the fake reports null (the browser's default).
   */
  activeFirst?: boolean;
  self?: { id: string; name: string; picture?: string | null };
}

export function createFakeEngine(opts: FakeEngineOptions = {}): FakeEngine {
  const self = opts.self ?? { id: "u:4242", name: "Test Learner" };
  let failures: { n: number; error: Error } = { n: 0, error: new Error("connect failed") };
  let deny = false;
  let held: { ready: Promise<void>; settled: (() => void)[] } | null = null;
  const connections: FakeCall[] = [];
  const engine: FakeEngine = {
    calls: { listDevices: 0, previews: [], previewsStopped: 0, connects: [] },
    connections,
    devices: {
      audioInputs: [
        { deviceId: "mic-1", label: "Built-in microphone" },
        { deviceId: "mic-2", label: "Headset" },
      ],
      videoInputs: [
        { deviceId: "cam-1", label: "Built-in camera" },
        { deviceId: "cam-2", label: "USB camera" },
      ],
      ...(opts.canChooseSpeaker
        ? {
            audioOutputs: [
              { deviceId: "spk-1", label: "Built-in speakers" },
              { deviceId: "spk-2", label: "Headphones" },
            ],
          }
        : {}),
    },
    last() {
      const c = connections.at(-1);
      if (!c) throw new Error("no connection yet");
      return c;
    },
    failNextConnects(n, error = new Error("connect failed")) {
      failures = { n, error };
    },
    denyDevices(d) {
      deny = d;
    },
    holdDevices() {
      let resolve = () => {};
      const hold = { ready: new Promise<void>((r) => (resolve = r)), settled: [] as (() => void)[] };
      held = hold;
      return async (how) => {
        held = null;
        if (how === "on") hold.settled.forEach((turnOn) => turnOn());
        resolve();
        await hold.ready;
      };
    },
    unplug(deviceId, { switchedFirst = false } = {}) {
      const keep = (list: DeviceList["audioInputs"]) => list.filter((d) => d.deviceId !== deviceId);
      const { audioInputs, videoInputs, audioOutputs } = engine.devices;
      engine.devices = {
        audioInputs: keep(audioInputs),
        videoInputs: keep(videoInputs),
        ...(audioOutputs ? { audioOutputs: keep(audioOutputs) } : {}),
      };
      const firsts: [DeviceKind, string | undefined][] = [
        ["audioinput", engine.devices.audioInputs[0]?.deviceId],
        ["videoinput", engine.devices.videoInputs[0]?.deviceId],
        ["audiooutput", engine.devices.audioOutputs?.[0]?.deviceId],
      ];
      for (const c of connections.filter((c) => !c.disconnected)) {
        if (switchedFirst)
          for (const [kind, first] of firsts) if (c.activeDevice(kind) === deviceId && first) c.moveTo(kind, first);
        c.devicesChanged();
      }
    },
    async listDevices() {
      engine.calls.listDevices++;
      return engine.devices;
    },
    async preview(deviceId): Promise<Preview> {
      engine.calls.previews.push(deviceId);
      if (deny) throw new MediaPermissionError("denied");
      return {
        attach: () => () => undefined,
        stop: () => void engine.calls.previewsStopped++,
      };
    },
    canShareScreen: () => opts.canShareScreen ?? true,
    canChooseSpeaker: () => opts.canChooseSpeaker ?? false,
    async connect(options) {
      engine.calls.connects.push(options);
      if (failures.n > 0) {
        failures.n--;
        throw failures.error;
      }
      const local: CallParticipant = {
        ...self,
        picture: self.picture ?? null,
        local: true,
        mic: options.mic && !deny && !held,
        camera: options.camera && !deny && !held,
        screen: false,
        speaking: false,
      };
      let remote: CallParticipant[] = [];
      const pending = new Set<string>();
      let audioBlocked = false;
      let audio: MediaStreamTrack[] = [];
      let localAudio: MediaStreamTrack | null = null;
      let recording = false;
      const listeners = new Set<() => void>();
      const connListeners = new Set<(s: ConnectionState, r?: DisconnectReason) => void>();
      const hostMuteListeners = new Set<(s: "microphone" | "camera" | "screen_share") => void>();
      // Spec 075: the devices in use, like LiveKit's: the ones connected with, then the ones switched to.
      const first = (list: DeviceList["audioInputs"] | undefined) =>
        opts.activeFirst && list?.[0] ? list[0].deviceId : undefined;
      const inUse = {
        audioinput: options.audioDeviceId ?? first(engine.devices.audioInputs),
        videoinput: options.videoDeviceId ?? first(engine.devices.videoInputs),
        audiooutput: options.audioOutputId ?? first(engine.devices.audioOutputs),
      };
      const active: Partial<Record<DeviceKind, string>> = Object.fromEntries(
        Object.entries(inUse).filter(([, id]) => id !== undefined),
      );
      const switchFailures = new Map<DeviceKind, Error>();
      const deviceListeners = new Set<() => void>();
      const emit = () => [...listeners].forEach((cb) => cb());
      const call: FakeCall = {
        options,
        disconnected: false,
        visible: [],
        attached: [],
        calls: { mic: [], camera: [], screen: [], startAudio: 0 },
        switches: [],
        turnedOnWith: [],
        async switchDevice(kind, deviceId) {
          call.switches.push({ kind, deviceId });
          const failure = switchFailures.get(kind);
          if (failure) {
            switchFailures.delete(kind);
            throw failure;
          }
          active[kind] = deviceId;
          emit();
        },
        activeDevice: (kind) => active[kind] ?? null,
        failNextSwitch(kind, error) {
          switchFailures.set(kind, error);
        },
        refuseNextSwitch(kind, how) {
          const browserError = Object.assign(new Error(how), {
            name: how === "blocked" ? "NotAllowedError" : "NotReadableError",
          });
          switchFailures.set(kind, asPermissionError(browserError) as Error);
        },
        onDevicesChanged(cb) {
          deviceListeners.add(cb);
          return () => void deviceListeners.delete(cb);
        },
        devicesChanged() {
          [...deviceListeners].forEach((cb) => cb());
        },
        moveTo(kind, deviceId) {
          active[kind] = deviceId;
        },
        participants: () => [{ ...local }, ...remote.map((p) => ({ ...p }))],
        subscribe(cb) {
          listeners.add(cb);
          return () => void listeners.delete(cb);
        },
        onConnection(cb) {
          connListeners.add(cb);
          return () => void connListeners.delete(cb);
        },
        onMutedByHost(cb) {
          hostMuteListeners.add(cb);
          return () => void hostMuteListeners.delete(cb);
        },
        muteByHost(source) {
          if (source === "microphone") local.mic = false;
          else if (source === "camera") local.camera = false;
          else local.screen = false;
          [...hostMuteListeners].forEach((cb) => cb(source));
          emit();
        },
        ...(held ? { ready: held.ready } : {}),
        stopTrack(source) {
          local[source] = false;
          emit();
        },
        async setMicrophone(on) {
          call.calls.mic.push(on);
          if (on) call.turnedOnWith.push({ kind: "audioinput", deviceId: active.audioinput ?? null });
          local.mic = on;
          emit();
        },
        async setCamera(on) {
          call.calls.camera.push(on);
          if (on && deny) throw new MediaPermissionError("denied");
          if (on) call.turnedOnWith.push({ kind: "videoinput", deviceId: active.videoinput ?? null });
          local.camera = on;
          emit();
        },
        async setScreenShare(on) {
          call.calls.screen.push(on);
          local.screen = on;
          emit();
        },
        attach(participantId, source) {
          if (pending.has(participantId)) return null;
          const entry = { participantId, source };
          call.attached.push(entry);
          return () => {
            call.attached = call.attached.filter((a) => a !== entry);
          };
        },
        setVisible(ids) {
          call.visible = [...ids];
        },
        audioTracks: () => [...audio],
        localAudioTrack: () => localAudio,
        setLocalAudioTrack(track) {
          localAudio = track;
          emit();
        },
        recording: () => recording,
        setAudioTracks(tracks) {
          audio = [...tracks];
          emit();
        },
        setRecording(on) {
          recording = on;
          emit();
        },
        audioBlocked: () => audioBlocked,
        async startAudio() {
          call.calls.startAudio++;
          audioBlocked = false;
          emit();
        },
        async disconnect() {
          call.disconnected = true;
          local.mic = false;
          local.camera = false;
          local.screen = false;
        },
        setRemote(ps) {
          remote = ps.map(({ pending: held, ...p }) => {
            if (held) pending.add(p.id);
            return { ...p, local: false };
          });
          emit();
        },
        release(participantId) {
          pending.delete(participantId);
          emit();
        },
        drop(state, reason) {
          if (state === "disconnected") call.disconnected = true;
          [...connListeners].forEach((cb) => cb(state, reason));
        },
        blockAudio(b) {
          audioBlocked = b;
          emit();
        },
      };
      held?.settled.push(() => {
        local.mic = options.mic;
        local.camera = options.camera;
        emit();
      });
      connections.push(call);
      return call;
    },
  };
  return engine;
}
