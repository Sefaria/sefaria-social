// What a call needs from a media library (spec 034). The LiveKit implementation is ./livekit-engine.ts, loaded on demand by
// ./load-livekit.ts; tests use ./test-media.ts. Nothing here imports livekit-client, so the rest of the call code (controller,
// panel) is testable without WebRTC and costs readers nothing until they join.

export interface Device {
  deviceId: string;
  label: string;
}

export interface DeviceList {
  audioInputs: Device[];
  videoInputs: Device[];
  /** Spec 075: speakers, listed only where the browser can route audio to one (setSinkId). */
  audioOutputs?: Device[];
}

/** The kinds of device a call uses (the browser's MediaDeviceKind). */
export type DeviceKind = "audioinput" | "videoinput" | "audiooutput";

export type TrackSource = "camera" | "screen";

export interface CallParticipant {
  /** LiveKit identity: `u:<sefaria user id>`. */
  id: string;
  name: string;
  local: boolean;
  mic: boolean;
  camera: boolean;
  screen: boolean;
  speaking: boolean;
  /** The person's Sefaria photo from their token's metadata (https only), or null (spec 106). The engine always sets it; optional so a participant built without one has none. */
  picture?: string | null;
}

export type ConnectionState = "connected" | "reconnecting" | "disconnected";
/** Why a connection ended, when the media server says. "elsewhere": the same person joined this call in another window or device. */
export type DisconnectReason = "left" | "removed" | "elsewhere" | "room-closed" | "other";

/** A camera preview for the pre-join step. */
export interface Preview {
  attach(el: HTMLVideoElement): () => void;
  stop(): void;
}

export interface ConnectOptions {
  url: string;
  token: string;
  mic: boolean;
  camera: boolean;
  audioDeviceId: string | null;
  videoDeviceId: string | null;
  /** Spec 075: the speaker to play the call through (null: the browser's default). */
  audioOutputId?: string | null;
}

/** One connected call. */
export interface CallMedia {
  participants(): CallParticipant[];
  /** Fires on any participant or track change. */
  subscribe(cb: () => void): () => void;
  onConnection(cb: (state: ConnectionState, reason?: DisconnectReason) => void): () => void;
  /** The room's owner muted one of the viewer's own tracks through the server (spec 039). */
  onMutedByHost(cb: (source: "microphone" | "camera" | "screen_share") => void): () => void;
  /**
   * Resolves once the microphone and camera the call was joined with are on, or were refused: until then `participants()` shows
   * them off although the viewer chose them. Absent: they are as they will be from the start.
   */
  ready?: Promise<void>;
  setMicrophone(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  setScreenShare(on: boolean): Promise<void>;
  /**
   * Show a participant's camera or screen in a video element; returns the detach, or null when the track has not arrived yet
   * (a camera can be on before its track is subscribed): try again on the next change.
   */
  attach(participantId: string, source: TrackSource, el: HTMLVideoElement): (() => void) | null;
  /** Whether hidden tiles may stop receiving video (adaptive stream): the panel says which participants are visible. */
  setVisible(participantIds: readonly string[]): void;
  /** True when the browser blocked audio until a user gesture; `startAudio` must run inside one. */
  audioBlocked(): boolean;
  startAudio(): Promise<void>;
  /**
   * Every audio track in the call: the remote participants' subscribed tracks and the viewer's own microphone (spec 041, for
   * the recorder's mix). `subscribe` fires when the set changes.
   */
  audioTracks(): MediaStreamTrack[];
  /** Spec 051 AC-001: the viewer's own microphone track, or null while there is none. A recording mixes only this. */
  localAudioTrack?(): MediaStreamTrack | null;
  /** Whether the room is being recorded, from the media server's room metadata `{ recording }` (spec 041); `subscribe` fires. */
  recording(): boolean;
  /** Leave: stops every local track and closes the connection. */
  disconnect(): Promise<void>;
  /**
   * Spec 075: use this device from now on, without leaving: a published track restarts on it, one that is off uses it when
   * turned on. Rejects with MediaPermissionError ("denied": blocked; "no-device": busy or gone), keeping the device in use.
   */
  switchDevice?(kind: DeviceKind, deviceId: string): Promise<void>;
  /** Spec 075: the device of that kind in use (or chosen for when it is turned on); null when the browser's default. */
  activeDevice?(kind: DeviceKind): string | null;
  /** Spec 075: fires when the browser's devices change (plugged in or out). */
  onDevicesChanged?(cb: () => void): () => void;
}

export interface MediaEngine {
  /** Lists devices; labels may be empty until the person allows access. */
  listDevices(): Promise<DeviceList>;
  preview(deviceId: string | null): Promise<Preview>;
  connect(options: ConnectOptions): Promise<CallMedia>;
  canShareScreen(): boolean;
  /** Spec 075: whether audio can be routed to a chosen speaker (HTMLMediaElement.setSinkId). */
  canChooseSpeaker?(): boolean;
}

export type LoadEngine = () => Promise<MediaEngine>;

/** The browser refused camera or microphone access (or the device is missing). */
export class MediaPermissionError extends Error {
  constructor(readonly kind: "denied" | "no-device") {
    super(kind === "denied" ? "media permission denied" : "media device not found");
    this.name = "MediaPermissionError";
  }
}

/** Map a getUserMedia failure to a MediaPermissionError when it is one; anything else is rethrown as is. */
export function asPermissionError(e: unknown): unknown {
  const name = (e as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError")
    return new MediaPermissionError("denied");
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "NotReadableError")
    return new MediaPermissionError("no-device");
  return e;
}
