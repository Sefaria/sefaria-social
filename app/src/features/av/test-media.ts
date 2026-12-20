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
  devices: DeviceList;
  /** Spec 075 AC-004: play unplugging: the device leaves the browser's list and every open call hears the change. */
  unplug(deviceId: string): void;
}

/** Options: whether the fake browser can share the screen and (spec 075) choose a speaker. */
export interface FakeEngineOptions {
  canShareScreen?: boolean;
  canChooseSpeaker?: boolean;
  self?: { id: string; name: string };
}

export function createFakeEngine(opts: FakeEngineOptions = {}): FakeEngine {
  const self = opts.self ?? { id: "u:4242", name: "Test Learner" };
  let failures: { n: number; error: Error } = { n: 0, error: new Error("connect failed") };
  let deny = false;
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
    unplug(deviceId) {
      const keep = (list: DeviceList["audioInputs"]) => list.filter((d) => d.deviceId !== deviceId);
      const { audioInputs, videoInputs, audioOutputs } = engine.devices;
      engine.devices = {
        audioInputs: keep(audioInputs),
        videoInputs: keep(videoInputs),
        ...(audioOutputs ? { audioOutputs: keep(audioOutputs) } : {}),
      };
      connections.filter((c) => !c.disconnected).forEach((c) => c.devicesChanged());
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
        local: true,
        mic: options.mic && !deny,
        camera: options.camera && !deny,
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
      const active: Partial<Record<DeviceKind, string>> = {
        ...(options.audioDeviceId ? { audioinput: options.audioDeviceId } : {}),
        ...(options.videoDeviceId ? { videoinput: options.videoDeviceId } : {}),
        ...(options.audioOutputId ? { audiooutput: options.audioOutputId } : {}),
      };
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
      connections.push(call);
      return call;
    },
  };
  return engine;
}
