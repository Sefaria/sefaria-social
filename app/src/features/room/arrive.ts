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

/** Hosts whose page load has been looked at: a mount that starts again later is not another reload. */
const started = new WeakSet<SurfaceHost>();

/** Starts listening; returns the stop. */
export function joinCallsOnArrival({ host, rooms, call, api, window, decodeCtx, rememberedChoice }: ArrivalDeps): () => void {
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

  /** The room whose ended call is still on screen, once the person has been out of the room since it ended. */
  let outSinceEnded: string | null = null;

  /**
   * Never over another call, a replay, or a call they left; nor over a call of this room that just ended (it says why, with
   * Rejoin) until they have been out of the room.
   */
  const mayJoin = (roomId: string) => {
    if (call.record(roomId)?.state === "left") return false;
    const v = call.view();
    if (v.kind === "off") return window.holder() === null;
    return v.kind === "ended" && (v.roomId !== roomId || outSinceEnded === roomId);
  };

  async function arrive(roomId: string, by: EnteredBy) {
    const mine = ++latest;
    const resumed = resume?.roomId === roomId ? resume.choice : null;
    resume = null; // for the first arrival only
    if (!mayJoin(roomId)) return;
    const found = await api.getRoom(roomId).catch(() => null);
    if (found?.kind !== "member" || !found.room.calls?.available) return;
    if (await tabs.elsewhere(roomId)) return;
    if (mine !== latest || !inRoom(roomId) || !mayJoin(roomId)) return;
    let choice: CallChoice = { mic: false, camera: false };
    if (found.room.role === "owner") {
      if (resumed) choice = resumed;
      else if (by === "press") choice = rememberedChoice();
    }
    await call.enter(roomId, choice);
  }

  // The rooms the person is in: the one in the reader's address, and those they minimised. What they did with a room's call
  // counts until they are out of the room (AC-004). After a reload only the address says where they are.
  const address = decodeCtx(host.reader.context.get());
  const addressRoom = address?.kind === "room" ? address.id : null;
  let here = new Set([...rooms.liveRooms(), ...(addressRoom ? [addressRoom] : [])]);
  call.forget((roomId) => !here.has(roomId) && inCallOf() !== roomId);
  /** Reloaded in the room while in its call: the microphone and camera to come back with, once. */
  let resume: { roomId: string; choice: CallChoice } | null = null;
  const stored = addressRoom && !started.has(host) && isReload() ? call.record(addressRoom) : null;
  if (addressRoom && stored?.state === "in") resume = { roomId: addressRoom, choice: { mic: stored.mic, camera: stored.camera } };
  started.add(host);

  const follow = () => {
    const current = contextRoom();
    const now = new Set([...rooms.liveRooms(), ...(current ? [current] : [])]);
    // Before the viewer is known the controller is in no room yet, though the address is.
    const waiting = !host.viewer.get();
    const before = here;
    if (!waiting) here = now;
    if (resume && !here.has(resume.roomId)) resume = null;
    const v = call.view();
    if (v.kind !== "ended") outSinceEnded = null;
    else if (!here.has(v.roomId)) outSinceEnded = v.roomId;
    // Out of a room: forget it, unless its call goes on in the call window. Into a room: a call left while outside is past.
    call.forget(
      (roomId) =>
        (!here.has(roomId) && inCallOf() !== roomId) ||
        (!before.has(roomId) && here.has(roomId) && call.record(roomId)?.state === "left"),
    );
  };
  const offRooms = rooms.subscribe(follow);
  const offCall = call.subscribe(follow); // a call can end while the person is out of its room
  const offEntered = rooms.onEntered((roomId, by) => void arrive(roomId, by));
  const already = contextRoom();
  if (already && inRoom(already)) void arrive(already, "address");

  return () => {
    latest++;
    offRooms();
    offCall();
    offEntered();
    tabs.dispose();
  };
}
