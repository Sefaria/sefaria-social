// React hooks over the recording controller and the room's recording state (spec 041 AC-006).
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { useHost } from "~/features/host/host-context";
import { useRoomsApi } from "~/features/api/rooms-api";
import type { CallController } from "~/features/av/call-controller";
import { recordingControllerFor, type RecordingController, type RecordingView } from "./recording-controller";

const IDLE: RecordingView = { kind: "idle" };
const noop = () => () => undefined;

/** The host's recording controller, or null in standalone mode. */
export function useRecordingController(): RecordingController | null {
  const host = useHost();
  return host ? recordingControllerFor(host) : null;
}

export function useRecordingView(controller: RecordingController | null): RecordingView {
  return useSyncExternalStore(
    controller ? (cb) => controller.subscribe(cb) : noop,
    () => controller?.view() ?? IDLE,
    () => IDLE,
  );
}

/** True inside an open modal dialog (the enlarged shared screen): everything outside it is inert, so not read out. */
export const InModal = createContext(false);

/** The controls and notices on the page that say what the recording has to say, in the order they came. */
interface NoticePlaces {
  mounted: { modal: boolean }[];
  listeners: Set<() => void>;
}
const noticePlaces = new WeakMap<RecordingController, NoticePlaces>();
function placesOf(controller: RecordingController): NoticePlaces {
  let places = noticePlaces.get(controller);
  if (!places) noticePlaces.set(controller, (places = { mounted: [], listeners: new Set() }));
  return places;
}
const subscribeTo = (places: NoticePlaces) => (cb: () => void) => {
  places.listeners.add(cb);
  return () => void places.listeners.delete(cb);
};

/**
 * Registers the calling component as a place that shows the recording's notices, and answers whether it is the one that announces
 * them. The call window's and the room window's Record controls are often on the page together, and a screen reader should hear a
 * notice once (spec 108 AC-002): the one that was there first says it, the next takes over when it goes. One in an open modal
 * dialog goes before them all while it is there.
 */
export function useNoticePlace(controller: RecordingController): boolean {
  const places = placesOf(controller);
  const modal = useContext(InModal);
  const self = useMemo(() => ({ modal }), [modal]);
  // Before the browser paints: the card that stands in (RecordingCard.tsx) is never seen beside a place that has just come.
  useLayoutEffect(() => {
    const changed = () => [...places.listeners].forEach((cb) => cb());
    places.mounted.push(self);
    changed();
    return () => {
      places.mounted.splice(places.mounted.indexOf(self), 1);
      changed();
    };
  }, [places, self]);
  return useSyncExternalStore(
    useMemo(() => subscribeTo(places), [places]),
    () => (places.mounted.find((p) => p.modal) ?? places.mounted[0]) === self,
    () => false,
  );
}

/** Whether any such place is on the page. */
export function useHasNoticePlace(controller: RecordingController): boolean {
  const places = placesOf(controller);
  return useSyncExternalStore(
    useMemo(() => subscribeTo(places), [places]),
    () => places.mounted.length > 0,
    () => false,
  );
}

/** Renders again every second while `on`, for a time that goes on. */
export function useSeconds(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [on]);
}

/** This browser is recording (or finishing) a room: the given one, or any when none is given. */
export function recordingHere(view: RecordingView, roomId?: string): boolean {
  return (view.kind === "recording" || view.kind === "stopping") && (roomId === undefined || view.roomId === roomId);
}

const RecordingFlag = z.object({ recording: z.literal(true) });
/** The room read's and status's `recording` field: present and true only while a recording runs. */
export const isRecordingFlag = (data: unknown): boolean => RecordingFlag.safeParse(data).success;

/**
 * Whether the connected call is being recorded: the media server's room metadata, or this browser's own recording. Re-renders
 * on every change of either.
 */
export function useCallRecording(call: CallController | null): boolean {
  const recording = useRecordingController();
  const view = useRecordingView(recording);
  const media = useSyncExternalStore(
    call ? (cb) => call.subscribe(cb) : noop,
    () => call?.media() ?? null,
    () => null,
  );
  const remote = useSyncExternalStore(
    media ? (cb) => media.subscribe(cb) : noop,
    () => media?.recording() ?? false,
    () => false,
  );
  return remote || recordingHere(view);
}

/** Whether a room is being recorded, asked once from its status (the pre-join step has no room object). */
export function useRoomRecording(roomId: string | null): boolean {
  const api = useRoomsApi();
  const [answer, setAnswer] = useState(false);
  useEffect(() => {
    setAnswer(false);
    if (!api?.getStatus || !roomId) return;
    let live = true;
    api.getStatus(roomId).then(
      (s) => live && setAnswer(isRecordingFlag(s)),
      () => live && setAnswer(false),
    );
    return () => {
      live = false;
    };
  }, [api, roomId]);
  return answer;
}
