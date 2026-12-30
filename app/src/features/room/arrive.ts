// Coming into a room joins its call (spec 115). Start, Join and Enter connect the call themselves (./enter.ts); every other way
// in — a live card, Enlarge in the mini view, the room's reader address on a load, a reload, Back, Forward or a sign-in — is
// heard here, from the room controller. One per page, started by the persistent mount.
//
// Who starts with what (AC-003, AC-007): the room's owner with their last choice when they pressed something, and as they were
// when they were in the call before a reload; everyone else with both off. An address alone turns nothing on for anyone:
// anybody can send one.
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

/** Starts listening; returns the stop. */
export function joinCallsOnArrival({ host, rooms, call, api, window, decodeCtx, rememberedChoice }: ArrivalDeps): () => void {
  const callOf = (v: ReturnType<CallController["view"]>) => (v.kind === "off" ? null : v.roomId);
  let latest = 0; // an arrival overtaken by another, or by the stop, joins nothing
  const tabs = createCallTabs(
    () => {
      const viewer = host.viewer.get();
      return viewer ? String(viewer.id) : null;
    },
    (roomId) => {
      const v = call.view();
      return callOf(v) === roomId && (v.kind === "connecting" || v.kind === "in-call" || v.kind === "reconnecting");
    },
  );

  const contextRoom = () => {
    const v = rooms.view();
    if (v.kind === "expanded" || v.kind === "detached" || v.kind === "leaving") return v.context.id;
    return v.kind === "entering" ? v.target.id : null;
  };
  const inRoom = (roomId: string) => rooms.view().kind !== "leaving" && contextRoom() === roomId;

  /** Never over another call, a replay, a call that just ended here (it says why, with Rejoin), or a call they left. */
  const mayJoin = (roomId: string) => {
    if (call.record(roomId)?.state === "left") return false;
    const v = call.view();
    if (v.kind === "off") return window.holder() === null;
    return v.kind === "ended" && v.roomId !== roomId;
  };

  async function arrive(roomId: string, by: EnteredBy) {
    const mine = ++latest;
    if (!mayJoin(roomId)) return;
    const found = await api.getRoom(roomId).catch(() => null);
    if (found?.kind !== "member" || !found.room.calls?.available) return;
    if (await tabs.elsewhere(roomId)) return;
    if (mine !== latest || !inRoom(roomId) || !mayJoin(roomId)) return;
    const before = call.record(roomId);
    let choice: CallChoice = { mic: false, camera: false };
    if (found.room.role === "owner") {
      if (before) choice = { mic: before.mic, camera: before.camera };
      else if (by === "press") choice = rememberedChoice();
    }
    await call.enter(roomId, choice);
  }

  // The rooms the person is in: the one in the reader's address, and those they minimised. What they did with a room's call
  // counts until they are out of the room (AC-004). After a reload only the address says where they are.
  const address = decodeCtx(host.reader.context.get());
  let here = new Set(address?.kind === "room" ? [address.id] : []);
  call.forget((roomId) => !here.has(roomId));
  const follow = () => {
    const current = contextRoom();
    const now = new Set([...rooms.liveRooms(), ...(current ? [current] : [])]);
    // Before the viewer is known the controller is in no room yet, though the address is.
    const waiting = !host.viewer.get();
    const before = here;
    if (!waiting) here = now;
    // Out of a room: forget it, unless its call goes on in the call window. Into a room: a call left while outside is past.
    call.forget(
      (roomId) =>
        (before.has(roomId) && !here.has(roomId) && callOf(call.view()) !== roomId) ||
        (!before.has(roomId) && here.has(roomId) && call.record(roomId)?.state === "left"),
    );
  };
  const offRooms = rooms.subscribe(follow);
  const offEntered = rooms.onEntered((roomId, by) => void arrive(roomId, by));
  const already = contextRoom();
  if (already && inRoom(already)) void arrive(already, "address");

  return () => {
    latest++;
    offRooms();
    offEntered();
    tabs.dispose();
  };
}
