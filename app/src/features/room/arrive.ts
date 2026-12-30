// Coming into a room joins its call (spec 115). Start, Join and Enter connect the call themselves (./enter.ts); every other way
// in — a live card, Enlarge in the mini view, the room's reader address on a load, a reload, Back, Forward or a sign-in — is
// heard here, from the room controller. One per page, started by the persistent mount.
//
// Who starts with what (AC-003, AC-007): the room's owner with their last choice when they pressed something, and as they were
// when they were in the call and reloaded the page there; everyone else with both off. An address alone turns nothing on for
// anyone: anybody can send one, and what this tab stored on an earlier visit counts only when the browser says this is a reload.
//
// A chunk of its own, loaded by the persistent mount: what it needs from modules the entry already has comes in as arguments,
// because importing them here would split each of them into one more file for every reader.
import type { SurfaceHost } from "@sefaria-social/host-contract";
import type { RoomsApi } from "~/features/api/rooms-api";
import type { CallController } from "~/features/av/call-controller";
import { createCallTabs } from "~/features/av/call-tabs";
import type { CallChoice } from "~/features/av/device-memory";
import type { CallView } from "~/features/av/machine";
import type { WindowOwnerControl } from "~/features/av/window-owner";
import type { EnteredBy, RoomController } from "~/features/session/controller";
import type { decodeCtx as DecodeCtx } from "~/lib/ctx";

export interface ArrivalDeps {
  host: SurfaceHost;
  rooms: RoomController;
  call: CallController;
  api: Pick<RoomsApi, "getRoom">;
  window: Pick<WindowOwnerControl, "holder">;
  /** lib/ctx.ts: reads, and validates, the context in the reader's address. */
  decodeCtx: typeof DecodeCtx;
  /** The owner's last choice in this browser (features/av/device-memory.ts). */
  rememberedChoice: () => CallChoice;
  /** The room was started as a broadcast in this tab, or is being broadcast from this page. */
  broadcasting: (roomId: string) => boolean;
}

/** Whether the browser loaded this page as a reload, and not by a link, a typed address or Back. Unknown counts as not. */
function isReload(): boolean {
  try {
    const entry: unknown = performance.getEntriesByType("navigation")[0];
    return typeof entry === "object" && entry !== null && "type" in entry && entry.type === "reload";
  } catch {
    return false;
  }
}

/**
 * Reloaded in the room while in its call: the microphone and camera to come back with, until an arrival has used them or the
 * person is out of the room. Kept per host, so a mount that starts twice still has them, and is not another reload.
 */
const resumes = new WeakMap<SurfaceHost, { roomId: string; choice: CallChoice } | null>();

/** Starts listening; returns the stop. */
export function joinCallsOnArrival(deps: ArrivalDeps): () => void {
  const { host, rooms, call, api, window, decodeCtx, rememberedChoice, broadcasting } = deps;
  /** The room whose call the person is in or on their way into; a call that ended is not one. */
  const inCallOf = () => {
    const v = call.view();
    return v.kind === "connecting" || v.kind === "in-call" || v.kind === "reconnecting" ? v.roomId : call.entering();
  };
  let latest = 0; // an arrival overtaken by another, or by the stop, joins nothing
  const tabs = createCallTabs(
    () => {
      const viewer = host.viewer.get();
      return viewer ? String(viewer.id) : null;
    },
    (roomId) => inCallOf() === roomId,
  );

  const contextRoom = () => {
    const v = rooms.view();
    if (v.kind === "expanded" || v.kind === "detached" || v.kind === "leaving") return v.context.id;
    return v.kind === "entering" ? v.target.id : null;
  };
  const inRoom = (roomId: string) => rooms.view().kind !== "leaving" && contextRoom() === roomId;

  /** The ended call still on screen, once the person has been out of its room since it ended. */
  let outSinceEnded: CallView | null = null;

  /**
   * Never over another call, a replay, or a call they left; nor over a call of this room that just ended (it says why, with
   * Rejoin) until they have been out of the room.
   */
  const mayJoin = (roomId: string) => {
    if (call.record(roomId)?.state === "left") return false;
    const v = call.view();
    if (v.kind === "off") return window.holder() === null;
    return v.kind === "ended" && (v.roomId !== roomId || outSinceEnded === v);
  };

  async function arrive(roomId: string, by: EnteredBy) {
    const mine = ++latest;
    const viewer = host.viewer.get()?.id;
    await Promise.resolve(); // the others who hear of the new address go first: a broadcast they watched ends its call
    await join(roomId, by, () => mine === latest && inRoom(roomId) && host.viewer.get()?.id === viewer);
    if (mine !== latest) return; // another arrival, or the next start of this mount, still needs what they came with
    resumes.set(host, null);
    rooms.arrived();
    tidy(here);
  }

  async function join(roomId: string, by: EnteredBy, current: () => boolean) {
    if (!current() || !mayJoin(roomId)) return;
    const found = await api.getRoom(roomId).catch(() => null);
    if (!current() || found?.kind !== "member" || !found.room.calls?.available) return;
    if (await tabs.elsewhere(roomId)) return;
    if (!current() || !mayJoin(roomId)) return;
    const resume = resumes.get(host);
    let choice: CallChoice = { mic: false, camera: false };
    if (found.room.role === "owner") {
      if (found.room.broadcast || broadcasting(roomId)) return; // a broadcast has a call of its own (spec 043)
      if (resume?.roomId === roomId) choice = resume.choice;
      else if (by === "press") choice = rememberedChoice();
    }
    await call.enter(roomId, choice);
  }

  // The rooms the person is in: the one in the reader's address, and those they minimised. What they did with a room's call
  // counts until they are out of the room (AC-004). After a reload only the address says where they are.
  const address = decodeCtx(host.reader.context.get());
  const addressRoom = address?.kind === "room" ? address.id : null;
  let here = new Set([...rooms.liveRooms(), ...(addressRoom ? [addressRoom] : [])]);

  if (!resumes.has(host)) {
    const stored = addressRoom && isReload() ? call.record(addressRoom) : null;
    resumes.set(
      host,
      addressRoom && stored?.state === "in" ? { roomId: addressRoom, choice: { mic: stored.mic, camera: stored.camera } } : null,
    );
  }

  /**
   * Drops what no longer counts. A call they left: once they are out of the room, or were before now. "In" the call: when this
   * page is not in it (the call controller drops its own; this one is from before the page loaded) and no reload waits for it.
   */
  function tidy(before: ReadonlySet<string>) {
    const waiting = resumes.get(host);
    if (waiting && !here.has(waiting.roomId)) resumes.set(host, null);
    call.forget((roomId) =>
      call.record(roomId)?.state === "left"
        ? !(before.has(roomId) && here.has(roomId))
        : inCallOf() !== roomId && resumes.get(host)?.roomId !== roomId,
    );
  }
  tidy(here);

  const follow = () => {
    const current = contextRoom();
    const before = here;
    // Before the viewer is known the controller is in no room yet, though the address is.
    if (host.viewer.get()) here = new Set([...rooms.liveRooms(), ...(current ? [current] : [])]);
    const v = call.view();
    if (v.kind === "ended" && !(before.has(v.roomId) && here.has(v.roomId))) outSinceEnded = v;
    tidy(before);
  };
  const offRooms = rooms.subscribe(follow);
  const offEntered = rooms.onEntered((roomId, by) => void arrive(roomId, by));
  const already = contextRoom();
  if (already && inRoom(already)) void arrive(already, rooms.enteredBy());

  return () => {
    latest++;
    offRooms();
    offEntered();
    tabs.dispose();
  };
}
