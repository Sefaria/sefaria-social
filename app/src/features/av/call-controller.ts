// The call controller (spec 034; design docs/design/audio-video.md section 4). One per host, like the room controller. It
// drives the call machine (./machine.ts), loads the media engine only when the pre-join step opens (AC-003), and ties the call
// to the room: the call holds the room's session ("call") so it survives every navigation (AV1, AV3), and leaving the room
// ends the call first (AC-007). It never touches the reader's state, URL or snapshots (AV6).
//
//   open → (engine loaded, devices listed) prejoin → join → token from the API → connect → in-call
//   connection lost → reconnecting → fresh token, new connection, backoff 1, 2, 4, 8 s … → in-call, or after 30 s: ended
//   leave → disconnect (every local track stops) → release the hold → off
//
// Reports carry counts, durations and error kinds only: never names, identities, device labels or tokens (AC-012).
import type { SurfaceHost } from "@sefaria-social/host-contract";
import { roomsApiFor, type CallTokenResult } from "~/features/api/rooms-api";
import { roomControllerFor } from "~/features/session/controller";
import { roomSessionsFor } from "~/features/session/sessions";
import { loadLiveKit } from "./load-livekit";
import { INITIAL_CALL, callRoom, transition, type CallEvent, type CallView, type DeviceChoice } from "./machine";
import {
  MediaPermissionError,
  type CallMedia,
  type DeviceKind,
  type DeviceList,
  type LoadEngine,
  type MediaEngine,
  type Preview,
} from "./media";
import { documentHostFor } from "~/features/host/document-host";
import { callRecord, forgetCalls, recordInCall, recordLeft, type RoomCallRecord } from "./call-record";
import { rememberChoice, rememberDevice, rememberedDevices, type CallChoice } from "./device-memory";

/** Spec 075 AC-003: each remembered device that the browser still lists, and null (the default) for one it does not. */
function rememberedIn(list: DeviceList | null) {
  const r = rememberedDevices();
  const listed = (devices: { deviceId: string }[] | undefined, id: string | undefined) =>
    id !== undefined && devices?.some((d) => d.deviceId === id) ? id : null;
  return {
    audioDeviceId: listed(list?.audioInputs, r.audioinput),
    videoDeviceId: listed(list?.videoInputs, r.videoinput),
    audioOutputId: listed(list?.audioOutputs, r.audiooutput),
  };
}

/**
 * Spec 075: what last happened to a device, for the viewer. `unplugged`: the one in use went away and the default took over
 * (AC-004); `lost`: it went away and no other device of its kind could be used; `denied`: the browser blocks that kind of device; `unavailable`: the device picked could not be opened, busy or
 * gone (AC-005). In both failures the device in use stays.
 */
export interface DeviceNotice {
  kind: DeviceKind;
  reason: "unplugged" | "lost" | "denied" | "unavailable";
}

/** How long a lost call keeps trying before it ends with Rejoin (AC-011). */
export const RECONNECT_GIVE_UP_MS = 30_000;
const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000];

export interface CallDeps {
  host: SurfaceHost;
  api: {
    getCallToken?(roomId: string): Promise<CallTokenResult>;
    moderate?(
      roomId: string,
      action: "mute" | "remove",
      participant: string,
      source?: "microphone" | "camera" | "screen_share",
    ): Promise<"ok" | "not-in-call" | "forbidden" | "unavailable">;
  };
  loadEngine: LoadEngine;
  sessions: { acquire(roomId: string, hold: "call"): () => void };
  rooms: { onLeave(cb: (roomId: string) => void): () => void };
}

/**
 * A call that is not a room's (a broadcast's, spec 043): where its token comes from instead of the room's call-token endpoint.
 * Such a call holds no room session (its owner keeps its own connection). `viewer`: view only, joined with `joinWith`: no
 * pre-join, no devices, nothing published; the window shows the others with Leave only.
 */
export interface CallSource {
  tokenSource: () => Promise<CallTokenResult>;
  viewer?: boolean;
}

/** What kind of call this is: a room's, a broadcast's host's, or a broadcast's view-only viewer's. */
export type CallMode = "room" | "broadcast" | "viewer";

export interface CallController {
  view(): CallView;
  subscribe(cb: () => void): () => void;
  /** The pre-join step's choices (all off outside it). */
  devices(): DeviceChoice;
  /** The devices the engine listed, once the pre-join step has loaded it. */
  deviceList(): DeviceList | null;
  /** The camera preview in the pre-join step, when the camera is on there. */
  preview(): Preview | null;
  canShareScreen(): boolean;
  /** The connected call, for tiles and controls. */
  media(): CallMedia | null;
  /** The viewer's role in the call, from the token's metadata (display only; the server checks every action). */
  role(): "owner" | "member" | null;
  /** A notice for the viewer: the owner muted them (spec 039), cleared when they turn the microphone on. */
  notice(): "muted-by-host" | null;
  /** The owner mutes a participant's track or removes them from the call (spec 039). */
  moderate(action: "mute" | "remove", participant: string, source?: "microphone" | "camera" | "screen_share"): Promise<void>;
  /** Opens the pre-join step for a room's call, or (with `source`) another call such as a broadcast's. */
  open(roomId: string, source?: CallSource): Promise<void>;
  /**
   * Spec 049: straight into a room's call with this microphone and camera, without the pre-join step (entering a room joins its
   * call). Leaves any other call first; nothing happens if the viewer is already in this room's call, or on their way into it.
   */
  enter(roomId: string, choice: CallChoice): Promise<void>;
  /** The room whose call the person is on their way into, before it connects (`enter` lists the devices first); null: none. */
  entering(): string | null;
  /** Spec 115: what this tab knows of the person and this room's call (in it, or left it), also after a reload. */
  record(roomId: string): RoomCallRecord | null;
  /** Spec 115: the person is out of these rooms; what they did with the call there no longer counts. */
  forget(gone: (roomId: string) => boolean): void;
  /** Joins `key`'s call view only, straight through the pre-join step with every device off (a broadcast's viewer). */
  joinWith(key: string, source: CallSource): Promise<void>;
  mode(): CallMode;
  choose(devices: DeviceChoice): void;
  cancel(): void;
  join(): Promise<void>;
  /** The person leaves the call. Coming into the room again does not put them back while they stay in it (spec 115 AC-004). */
  leave(): Promise<void>;
  setMic(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  setScreen(on: boolean): Promise<void>;
  /** Spec 075: whether the call can be played through a chosen speaker (once the engine is loaded). */
  canChooseSpeaker(): boolean;
  /** Spec 075: the device of that kind the call uses (null: the browser's default, or not known). */
  activeDevice(kind: DeviceKind): string | null;
  /** Spec 075: list the browser's devices again (the Devices panel opening; a view-only viewer's first listing). */
  refreshDevices(): Promise<void>;
  /**
   * Spec 075 AC-002: use this device from now on without leaving the call, and remember it for the next call and for a
   * reconnect. A switch that fails keeps the call and the device in use.
   */
  switchDevice(kind: DeviceKind, deviceId: string): Promise<void>;
  /** Spec 075 AC-004, AC-005: what last happened to a device in this call (null: nothing to say). */
  deviceNotice(): DeviceNotice | null;
  confirmSwitch(): Promise<void>;
  cancelSwitch(): void;
  dismiss(): void;
  dispose(): void;
}

/** The role the server wrote into the call token's metadata (spec 033); null if it cannot be read. Not a security check. */
function roleOf(token: string): "owner" | "member" | null {
  try {
    const part = token.split(".")[1] ?? "";
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const meta = JSON.parse((JSON.parse(json) as { metadata?: string }).metadata ?? "{}") as { role?: unknown };
    return meta.role === "owner" || meta.role === "member" ? meta.role : null;
  } catch {
    return null;
  }
}

const ALL_OFF: DeviceChoice = { mic: false, camera: false, audioDeviceId: null, videoDeviceId: null, permission: "unknown" };

export function createCallController({ host, api, loadEngine, sessions, rooms }: CallDeps): CallController {
  let view: CallView = INITIAL_CALL;
  const listeners = new Set<() => void>();
  let engine: MediaEngine | null = null;
  let deviceList: DeviceList | null = null;
  let preview: Preview | null = null;
  let previewFor: string | null | undefined; // the device the preview shows (undefined: none)
  let media: CallMedia | null = null;
  let offMedia: (() => void)[] = [];
  let release: (() => void) | null = null;
  let leaving = false;
  let startedAt = 0;
  let peak = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let deadline: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let generation = 0; // bumps on every leave or switch, so a late connect from an old attempt is dropped
  let role: "owner" | "member" | null = null;
  let notice: "muted-by-host" | null = null;
  // Spec 075: a room entered directly whose devices are still being listed. Leaving that room, any change to the call
  // (opening, cancelling, another entry) and disposing drop the entry.
  let entering: { roomId: string } | null = null;
  const sources = new Map<string, CallSource>();

  const emit = () => [...listeners].forEach((cb) => cb());
  const step = (event: CallEvent) => {
    const r = transition(view, event);
    if (!r.ok) return false;
    entering = null; // the viewer did something else with the call while a direct entry listed its devices
    const was = recorded(view);
    view = r.state;
    // Spec 115: the record says "in" exactly while the view is an active call of the room. This is the only place it starts
    // and ends, so however a call ends no later reload finds a microphone to turn on. A page that goes away ends no call
    // here, which is how a reload finds it; "left" is written before the step and stays.
    const now = recorded(view);
    if (was && was !== now && callRecord(was)?.state === "in") forgetCalls((roomId) => roomId === was);
    if (now && now !== was && view.kind === "connecting") recordInCall(now, { mic: view.mic, camera: view.camera });
    emit();
    return true;
  };
  /** The room whose call this view is in, connecting to or reconnecting to; null for none, or a call that is no room's. */
  const recorded = (v: CallView) =>
    (v.kind === "connecting" || v.kind === "in-call" || v.kind === "reconnecting") && !sources.has(v.roomId) ? v.roomId : null;
  const recordDevices = (devices: { mic?: boolean; camera?: boolean }) => {
    const roomId = recorded(view);
    if (roomId) recordInCall(roomId, devices);
  };
  // LiveKit closes the call as the page goes away (on either event), which turns the devices off: that is not what the reload
  // should find. The page may stay after all, or come back; that call is closed for good, so the next one starts afresh.
  let unloading = false;
  const onUnload = () => void (unloading = true);
  if (typeof window !== "undefined")
    for (const type of ["beforeunload", "pagehide"]) window.addEventListener(type, onUnload, { capture: true });
  const report = (name: string, data: Record<string, string | number | boolean> = {}) =>
    host.report({ kind: name === "av.error" ? "error" : "event", name, data });

  async function ensureEngine(): Promise<MediaEngine> {
    if (!engine) engine = await loadEngine();
    return engine;
  }

  function stopPreview() {
    preview?.stop();
    preview = null;
    previewFor = undefined;
  }

  function clearTimers() {
    if (retry) clearTimeout(retry);
    if (deadline) clearTimeout(deadline);
    retry = deadline = null;
  }

  /** Close the current connection and give back the room hold. Synchronous up to the disconnect call (AC-007's order). */
  function teardown(): Promise<void> {
    generation++;
    clearTimers();
    switching.clear(); // a new call never waits behind the old one's device switches
    deviceNotice = null;
    offMedia.forEach((off) => off());
    offMedia = [];
    const m = media;
    media = null;
    const done = m ? m.disconnect().catch(() => undefined) : Promise.resolve();
    release?.();
    release = null;
    return done;
  }

  async function token(roomId: string): Promise<CallTokenResult | { kind: "network" }> {
    const source = sources.get(roomId);
    if (!source && !api.getCallToken) return { kind: "unavailable" };
    try {
      return source ? await source.tokenSource() : await api.getCallToken!(roomId);
    } catch {
      return { kind: "network" };
    }
  }

  function watch(m: CallMedia, roomId: string) {
    seen = {};
    lostFrom = {};
    unloading = false;
    let ready = !m.ready; // the devices joined with are on, or were refused; before that, off only means not yet
    void m.ready?.then(() => {
      ready = true;
      if (media === m) count();
    });
    const count = () => {
      learnDevices();
      peak = Math.max(peak, m.participants().length);
      const self = m.participants().find((p) => p.local);
      if (self && ready && !unloading) recordDevices({ mic: self.mic, camera: self.camera });
      if (
        self &&
        view.kind === "in-call" &&
        (self.mic !== view.mic || self.camera !== view.camera || self.screen !== view.screen)
      )
        step({ type: "toggle", mic: self.mic, camera: self.camera, screen: self.screen });
      else emit();
    };
    offMedia.push(m.subscribe(count));
    offMedia.push(
      m.onMutedByHost((source) => {
        if (source === "microphone") {
          recordDevices({ mic: false });
          notice = "muted-by-host";
          emit();
        }
      }),
    );
    offMedia.push(
      m.onConnection((state, reason) => {
        if (leaving || media !== m) return;
        if (state === "reconnecting") step({ type: "connectionLost", at: Date.now() });
        else if (state === "connected") step({ type: "connected" });
        else if (reason === "removed") {
          if (!sources.has(roomId)) recordLeft(roomId);
          void teardown();
          step({ type: "removed" });
          report("av.leave", { durationS: seconds(), peakParticipants: peak, reason: "removed" });
        } else if (reason === "elsewhere") {
          // Spec 115 AC-005: reconnecting would push the newer connection out, and it would do the same to this one.
          if (!sources.has(roomId)) recordLeft(roomId);
          void teardown();
          step({ type: "movedElsewhere" });
          report("av.leave", { durationS: seconds(), peakParticipants: peak, reason: "elsewhere" });
        } else if (reason === "room-closed") {
          void teardown();
          step({ type: "roomClosed" });
          report("av.leave", { durationS: seconds(), peakParticipants: peak, reason: "room-closed" });
        } else if (reason !== "left") reconnect(roomId);
      }),
    );
    if (m.onDevicesChanged) offMedia.push(m.onDevicesChanged(() => void devicesChanged(m)));
    count();
  }

  const seconds = () => Math.round((Date.now() - startedAt) / 1000);

  async function connect(roomId: string, opts: { mic: boolean; camera: boolean }, devices: DeviceChoice) {
    const gen = generation;
    const t = await token(roomId);
    if (gen !== generation) return "stale" as const;
    if (t.kind !== "ok") return t.kind;
    role = roleOf(t.token);
    try {
      const e = await ensureEngine();
      const m = await e.connect({
        url: t.url,
        token: t.token,
        mic: opts.mic,
        camera: opts.camera,
        audioDeviceId: devices.audioDeviceId,
        videoDeviceId: devices.videoDeviceId,
        audioOutputId: speaker,
      });
      if (gen !== generation) {
        void m.disconnect();
        return "stale" as const;
      }
      media = m;
      watch(m, roomId);
      return "ok" as const;
    } catch (e) {
      return e instanceof MediaPermissionError ? ("permission" as const) : ("connect" as const);
    }
  }

  // The devices the call uses, for a reconnect and for the Devices panel: what it joined with, then what was switched to
  // (spec 075 AC-002). null: the browser's default.
  let lastDevices: DeviceChoice = ALL_OFF;
  let speaker: string | null = null;
  const switching = new Map<DeviceKind, Promise<void>>(); // the latest switch of each kind, settled or not
  let deviceNotice: DeviceNotice | null = null;
  // Spec 075 AC-004: the device of each kind this call is known to use, learned from the call and set by the switches made
  // here, never by LiveKit moving on its own, so an unplug is noticed even after LiveKit has already moved off the device.
  let seen: Partial<Record<DeviceKind, string>> = {};

  // The device a "lost" notice was given for, so later changes with still nothing to use do not say it again.
  let lostFrom: Partial<Record<DeviceKind, string>> = {};

  /**
   * Learn the device of each kind not yet known (a call joined on the defaults reports its devices once they open). LiveKit
   * may first report the "default" placeholder and the device the track opened on later, so "default" is learned over.
   */
  function learnDevices() {
    for (const kind of ["audioinput", "videoinput", "audiooutput"] as const) {
      if (seen[kind] !== undefined && seen[kind] !== "default") continue;
      const active = controller.activeDevice(kind);
      if (active !== null) seen[kind] = active;
    }
  }

  const devicesOf = (list: DeviceList | null, kind: DeviceKind) =>
    kind === "audioinput" ? list?.audioInputs : kind === "videoinput" ? list?.videoInputs : list?.audioOutputs;

  /** One switch of a kind at a time, through any going back after a failure, so the last one asked for is the one in use. */
  function enqueue(kind: DeviceKind, work: () => Promise<void>): Promise<void> {
    const run = (switching.get(kind) ?? Promise.resolve()).then(work);
    switching.set(
      kind,
      run.catch(() => undefined),
    );
    return run;
  }

  /** The device of this kind the call uses from now on (null: the browser's default), for a reconnect and the panel. */
  function using(kind: DeviceKind, deviceId: string | null) {
    if (kind === "audioinput") lastDevices = { ...lastDevices, audioDeviceId: deviceId };
    else if (kind === "videoinput") lastDevices = { ...lastDevices, videoDeviceId: deviceId };
    else speaker = deviceId;
  }

  /** Spec 075 AC-002, AC-005: one switch. A failed one keeps the call and the device in use, and says why (never rejects). */
  async function switchNow(m: CallMedia, kind: DeviceKind, deviceId: string) {
    // `m` is the call the device was picked in: a switch queued behind another is dropped once that call has ended.
    if (media !== m || view.kind !== "in-call" || !m.switchDevice) return;
    try {
      await m.switchDevice(kind, deviceId);
    } catch (e) {
      if (media === m) {
        const reason = e instanceof MediaPermissionError && e.kind === "denied" ? "denied" : "unavailable";
        deviceNotice = { kind, reason };
        // AC-008: the kind of device and of failure only; never the device's name or id, never the browser's message.
        report("av.error", { kind: `device_${kind}_${reason}` });
      }
      // The select shows the device in use again.
      emit();
      return;
    }
    if (media !== m) return; // the call ended or reconnected meanwhile
    using(kind, deviceId);
    seen[kind] = deviceId;
    rememberDevice(kind, deviceId);
    if (deviceNotice?.kind === kind) deviceNotice = null;
    emit();
  }

  /**
   * Spec 075 AC-004: the browser's devices changed. List them again (the choosers follow); a device in use that is no longer
   * listed gives way to the browser's default of its kind (Chromium lists it as "default"), or else the first listed.
   */
  async function devicesChanged(m: CallMedia) {
    if (!engine || media !== m) return;
    let list: DeviceList;
    try {
      list = await engine.listDevices();
    } catch {
      report("av.error", { kind: "device_list" });
      return;
    }
    if (media !== m) return;
    deviceList = list;
    // Each kind is checked in its turn with the viewer's switches, against the list as it is then.
    for (const kind of ["audioinput", "videoinput", "audiooutput"] as const) void enqueue(kind, () => recover(m, kind));
    emit();
  }

  /**
   * If the device of this kind in use is no longer listed, use the default (not remembered: the one picked is still the one
   * for next time). "In use" is the device known before the change: LiveKit may already have moved off one that went away
   * (`selectDefaultDevices` runs before it emits `MediaDevicesChanged`). The browser's "default" follows whatever is plugged
   * in, until nothing of its kind is left. Only a switch that worked is announced as "using the default"; with nothing left
   * to use, or a default that cannot be opened, the notice says so and the report names the kind of device only.
   */
  async function recover(m: CallMedia, kind: DeviceKind): Promise<void> {
    const devices = devicesOf(deviceList, kind);
    const inUse = seen[kind] ?? controller.activeDevice(kind);
    if (media !== m || !devices || inUse === null) return;
    if (devices.length > 0 && (inUse === "default" || devices.some((d) => d.deviceId === inUse))) return;
    if (devices.length === 0 && lostFrom[kind] === inUse) return; // already said
    const fallback = devices.find((d) => d.deviceId === "default")?.deviceId ?? devices[0]?.deviceId ?? null;
    let switched = false;
    if (fallback !== null && m.switchDevice)
      switched = await m.switchDevice(kind, fallback).then(
        () => true,
        () => false,
      );
    if (media !== m) return;
    using(kind, null);
    if (switched && fallback !== null) {
      seen[kind] = fallback;
      delete lostFrom[kind];
      deviceNotice = { kind, reason: "unplugged" };
    } else {
      seen[kind] = lostFrom[kind] = inUse;
      deviceNotice = { kind, reason: "lost" };
      report("av.error", { kind: `device_${kind}_lost` }); // AC-008: the kind only
    }
    emit();
    // A change that came while switching (the device fallen back to unplugged too) queued its own check behind this one.
  }

  function reconnect(roomId: string) {
    offMedia.forEach((off) => off());
    offMedia = [];
    media = null;
    if (view.kind === "in-call") step({ type: "connectionLost", at: Date.now() });
    if (view.kind !== "reconnecting" || retry) return;
    attempt = 0;
    const since = view.since;
    deadline = setTimeout(() => giveUp(), Math.max(0, since + RECONNECT_GIVE_UP_MS - Date.now()));
    const tryOnce = () => {
      retry = null;
      if (view.kind !== "reconnecting") return;
      const { mic, camera } = view;
      void connect(roomId, { mic, camera }, lastDevices).then((r) => {
        if (r === "stale" || view.kind !== "reconnecting") return;
        if (r === "ok") {
          clearTimers();
          step({ type: "connected" });
          report("av.reconnect", { attempt: attempt + 1 });
          return;
        }
        attempt++;
        retry = setTimeout(tryOnce, BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
      });
    };
    retry = setTimeout(tryOnce, BACKOFF_MS[0]);
  }

  function giveUp() {
    if (view.kind !== "reconnecting") return;
    void teardown();
    step({ type: "failed" });
    report("av.error", { kind: "reconnect_timeout" });
  }

  const offRooms = rooms.onLeave((roomId) => {
    if (entering?.roomId === roomId) entering = null;
    if (callRoom(view) !== roomId) return;
    if (view.kind === "prejoin") {
      stopPreview();
      step({ type: "cancel" });
    } else void drop();
  });

  /** Spec 075 AC-003: the pre-join step of this room starts from the devices picked last time that the browser still lists. */
  function preselectRemembered(roomId: string) {
    if (view.kind !== "prejoin" || view.roomId !== roomId) return;
    const r = rememberedIn(deviceList);
    if (!r.audioDeviceId && !r.videoDeviceId) return;
    const devices = {
      ...view.devices,
      audioDeviceId: view.devices.audioDeviceId ?? r.audioDeviceId,
      videoDeviceId: view.devices.videoDeviceId ?? r.videoDeviceId,
    };
    if (!step({ type: "choose", devices })) return;
    // A camera turned on before the devices were listed previews the camera it will join with.
    if (devices.camera) void startPreview(devices.videoDeviceId);
  }

  async function startPreview(deviceId: string | null) {
    if (previewFor === deviceId && preview) return;
    stopPreview();
    previewFor = deviceId;
    try {
      const e = await ensureEngine();
      const p = await e.preview(deviceId);
      if (view.kind !== "prejoin" || !view.devices.camera || previewFor !== deviceId) {
        p.stop();
        return;
      }
      preview = p;
      if (view.devices.permission !== "granted") step({ type: "choose", devices: { ...view.devices, permission: "granted" } });
      else emit();
    } catch (e) {
      previewFor = undefined;
      if (view.kind !== "prejoin") return;
      if (e instanceof MediaPermissionError) {
        step({ type: "choose", devices: { ...view.devices, camera: false, permission: "denied" } });
        report("av.error", { kind: `camera_${e.kind}` });
      }
    }
  }

  /** Out of the call. Not a choice to leave it by itself: leaving the room or going to another call ends here too. */
  async function drop(): Promise<void> {
    if (view.kind === "prejoin") return controller.cancel();
    if (view.kind !== "connecting" && view.kind !== "in-call" && view.kind !== "reconnecting") return;
    leaving = true;
    const done = teardown(); // disconnects before anything else (AC-007)
    report("av.leave", { durationS: seconds(), peakParticipants: peak });
    step({ type: "leave" });
    await done;
    leaving = false;
  }

  /** From `connecting`: hold the room (a room's call only), connect, and settle. */
  async function joined(roomId: string, devices: DeviceChoice) {
    leaving = false;
    lastDevices = devices;
    // The remembered speaker, where the devices were listed (a view-only viewer's are not when it joins, spec 043).
    speaker = rememberedIn(deviceList).audioOutputId;
    startedAt = Date.now();
    peak = 0;
    release = sources.has(roomId) ? null : sessions.acquire(roomId, "call");
    const r = await connect(roomId, { mic: devices.mic, camera: devices.camera }, devices);
    if (r === "stale" || controller.view().kind !== "connecting") return;
    if (r === "ok") {
      step({ type: "connected" });
      report("av.join", { participants: media?.participants().length ?? 1 });
      return;
    }
    void teardown();
    step({ type: "failed" });
    report("av.error", { kind: `join_${r}` });
  }

  const controller: CallController = {
    view: () => view,
    subscribe(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    devices: () => (view.kind === "prejoin" ? view.devices : ALL_OFF),
    deviceList: () => deviceList,
    preview: () => preview,
    canShareScreen: () => engine?.canShareScreen() ?? false,
    media: () => media,
    role: () => role,
    notice: () => notice,
    async moderate(action, participant, source) {
      const roomId = callRoom(view);
      if (!roomId || !api.moderate) return;
      const r = await api.moderate(roomId, action, participant, source).catch(() => "error" as const);
      if (r !== "ok" && r !== "not-in-call") report("av.error", { kind: `moderate_${r}` });
    },

    async open(roomId, source) {
      if (callRoom(view) !== roomId) {
        if (source) sources.set(roomId, source);
        else sources.delete(roomId);
      }
      if (!step({ type: "open", roomId })) return;
      if (view.kind !== "prejoin") return; // a switch is waiting for confirmation
      try {
        const e = await ensureEngine();
        deviceList = await e.listDevices();
        preselectRemembered(roomId);
        emit();
      } catch {
        report("av.error", { kind: "engine_load" });
      }
    },

    choose(devices) {
      if (view.kind !== "prejoin") return;
      const before = view.devices;
      if (!step({ type: "choose", devices })) return;
      // Spec 075 AC-003: a device picked here is the one for the next call too.
      if (devices.audioDeviceId && devices.audioDeviceId !== before.audioDeviceId)
        rememberDevice("audioinput", devices.audioDeviceId);
      if (devices.videoDeviceId && devices.videoDeviceId !== before.videoDeviceId)
        rememberDevice("videoinput", devices.videoDeviceId);
      if (devices.camera) void startPreview(devices.videoDeviceId);
      else if (preview) {
        stopPreview();
        emit();
      }
    },

    cancel() {
      stopPreview();
      step({ type: "cancel" });
    },

    async join() {
      if (view.kind !== "prejoin") return;
      const devices = view.devices;
      const roomId = view.roomId;
      stopPreview();
      if (!step({ type: "join" })) return;
      await joined(roomId, devices);
    },

    async enter(roomId, choice) {
      if (callRoom(view) === roomId && view.kind !== "ended" && view.kind !== "prejoin") return;
      if (entering?.roomId === roomId) return;
      if (view.kind === "ended") step({ type: "dismiss" });
      else if (view.kind === "prejoin") controller.cancel();
      else if (view.kind !== "off") await drop();
      sources.delete(roomId);
      // Spec 075 AC-003: entering joins directly, with each remembered device the browser still lists. While they are
      // listed the room may be left, or another call started: then this entry is dropped.
      const entry = { roomId };
      entering = entry;
      try {
        deviceList = await (await ensureEngine()).listDevices();
      } catch {
        deviceList = null;
      }
      if (entering !== entry || view.kind !== "off") return;
      entering = null;
      const r = rememberedIn(deviceList);
      const devices: DeviceChoice = {
        ...ALL_OFF,
        mic: choice.mic,
        camera: choice.camera,
        audioDeviceId: r.audioDeviceId,
        videoDeviceId: r.videoDeviceId,
      };
      if (!step({ type: "open", roomId }) || !step({ type: "choose", devices }) || !step({ type: "join" })) return;
      await joined(roomId, devices);
    },

    entering: () => entering?.roomId ?? null,
    record: callRecord,
    forget: forgetCalls,

    async joinWith(key, source) {
      if (callRoom(view) === key && view.kind !== "ended") return;
      if (view.kind === "ended") step({ type: "dismiss" });
      else if (view.kind !== "off") await drop();
      sources.set(key, { ...source, viewer: true });
      // Straight through the pre-join step: nothing to choose, and no device is ever asked for.
      if (!step({ type: "open", roomId: key }) || !step({ type: "join" })) return;
      await joined(key, ALL_OFF);
    },

    mode() {
      const key = callRoom(view);
      const source = key ? sources.get(key) : undefined;
      return !source ? "room" : source.viewer ? "viewer" : "broadcast";
    },

    async leave() {
      const roomId = callRoom(view);
      if (roomId && !sources.has(roomId) && view.kind !== "prejoin" && view.kind !== "ended") recordLeft(roomId);
      await drop();
    },

    async setMic(on) {
      if (view.kind !== "in-call" || !media) return;
      if (on && notice) {
        notice = null;
        emit();
      }
      await media.setMicrophone(on).catch(() => report("av.error", { kind: "microphone" }));
      if (view.kind === "in-call" && media) {
        const self = media.participants().find((p) => p.local);
        step({ type: "toggle", mic: self?.mic ?? on });
        recordDevices({ mic: self?.mic ?? on });
        if (role === "owner") rememberChoice({ mic: self?.mic ?? on }); // spec 049 AC-006
      }
    },
    async setCamera(on) {
      if (view.kind !== "in-call" || !media) return;
      await media.setCamera(on).catch(() => report("av.error", { kind: "camera" }));
      if (view.kind === "in-call" && media) {
        const self = media.participants().find((p) => p.local);
        step({ type: "toggle", camera: self?.camera ?? on });
        recordDevices({ camera: self?.camera ?? on });
        if (role === "owner") rememberChoice({ camera: self?.camera ?? on }); // spec 049 AC-006
      }
    },
    async setScreen(on) {
      if (view.kind !== "in-call" || !media) return;
      await media.setScreenShare(on).catch(() => report("av.error", { kind: "screen_share" }));
      if (view.kind === "in-call" && media) {
        const self = media.participants().find((p) => p.local);
        step({ type: "toggle", screen: self?.screen ?? on });
      }
    },

    canChooseSpeaker: () => engine?.canChooseSpeaker?.() ?? false,
    activeDevice(kind) {
      const chosen =
        kind === "audioinput" ? lastDevices.audioDeviceId : kind === "videoinput" ? lastDevices.videoDeviceId : speaker;
      return chosen ?? media?.activeDevice?.(kind) ?? null;
    },
    async refreshDevices() {
      try {
        deviceList = await (await ensureEngine()).listDevices();
        emit();
      } catch {
        report("av.error", { kind: "device_list" });
      }
    },
    switchDevice(kind, deviceId) {
      const m = media;
      if (!m) return Promise.resolve();
      return enqueue(kind, () => switchNow(m, kind, deviceId));
    },
    deviceNotice: () => deviceNotice,

    async confirmSwitch() {
      if (view.kind !== "in-call" || !view.switchTo) return;
      leaving = true;
      const done = teardown();
      report("av.leave", { durationS: seconds(), peakParticipants: peak });
      step({ type: "confirmSwitch" });
      await done;
      leaving = false;
      const roomId = callRoom(controller.view());
      if (controller.view().kind === "prejoin" && roomId) {
        try {
          deviceList = await (await ensureEngine()).listDevices();
          preselectRemembered(roomId);
          emit();
        } catch {
          report("av.error", { kind: "engine_load" });
        }
      }
    },
    cancelSwitch() {
      step({ type: "cancelSwitch" });
    },
    dismiss() {
      step({ type: "dismiss" });
    },

    dispose() {
      entering = null;
      offRooms();
      stopPreview();
      void teardown();
      listeners.clear();
      if (typeof window !== "undefined")
        for (const type of ["beforeunload", "pagehide"]) window.removeEventListener(type, onUnload, { capture: true });
    },
  };
  return controller;
}

const perHost = new WeakMap<SurfaceHost, CallController>();

/**
 * The call controller for this host. The first call creates it; `overrides` (tests, the harness) replace the rooms API or the
 * media engine and are ignored once it exists.
 */
export function callControllerFor(rawHost: SurfaceHost, overrides: Partial<Omit<CallDeps, "host">> = {}): CallController {
  const host = documentHostFor(rawHost); // one per page, whichever mount asks (features/host/document-host.ts)
  let c = perHost.get(host);
  if (!c) {
    c = createCallController({
      host,
      api: overrides.api ?? roomsApiFor(host),
      loadEngine: overrides.loadEngine ?? loadLiveKit,
      sessions: overrides.sessions ?? roomSessionsFor(host),
      rooms: overrides.rooms ?? roomControllerFor(host),
    });
    perHost.set(host, c);
  }
  return c;
}
