// @vitest-environment jsdom
// Spec 115 AC-008: while a person is in the room's call, the room's side window has the call's own Microphone, Camera and Leave
// call. The fake host plays the reader, the test relay the room and the fake media engine LiveKit; the whole persistent mount is
// rendered, so the side window and the call window are both there and must say the same.
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { callControllerFor } from "~/features/av/call-controller";
import { createFakeEngine } from "~/features/av/test-media";
import { RoomsApiContext } from "~/features/api/rooms-api";
import { HostContext } from "~/features/host/host-context";
import { roomControllerFor } from "~/features/session/controller";
import { installTestRelay } from "~/features/session/test-relay";
import { render } from "~/features/session/test-surface";
import { PersistentView } from "./persistent";

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const OTHER = "7a2b3c4d-5e6f-4a7b-8c9d-001122334466";
const SIDE = '[data-social-persistent="room"]';
const GROUP = `${SIDE} [data-room-call-controls]`;
const CALL = "[data-social-call]";
const JOIN_CALL = `${SIDE} [data-action="join-call"]`;
const OFF = { mic: false, camera: false };

const teardown: (() => void)[] = [];
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal("BroadcastChannel", undefined); // no other tab to ask: joining waits for nothing
  const relay = installTestRelay({ owners: ["5151"] });
  relay.peer(ID, "5151", "Avi Owner").send({
    ch: "state",
    body: { type: "keyframe", seq: 0, t: 0, snapshot: { v: 1, url: "/Genesis.3", nav: null, slices: {} } },
  });
  teardown.push(() => relay.restore());
});
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  vi.unstubAllGlobals();
});

/** A member who opened the room's address, which joined its call with both devices off (AC-002, AC-003). */
async function inTheRoomsCall() {
  const fake = createFakeHost({ url: `/Genesis.1?ctx=social.room.${ID}`, viewer: { id: 4242, name: "Test Learner" } });
  const engine = createFakeEngine();
  const room = {
    id: ID,
    title: "Daf Yomi",
    ownerUserId: 5151,
    role: "member" as const,
    createdAt: "2026-11-23T00:00:00.000Z",
    updatedAt: "2026-11-23T00:00:00.000Z",
    calls: { available: true },
  };
  const api = {
    getRoom: vi.fn(async () => ({ kind: "member" as const, room })),
    join: vi.fn(async () => ({ kind: "joined" as const, room })),
    getCallToken: vi.fn(async () => ({
      kind: "ok" as const,
      url: "wss://livekit.test",
      token: `h.${btoa(JSON.stringify({ metadata: JSON.stringify({ role: "member" }) }))}.s`,
      expiresAt: "2026-11-24T00:10:00Z",
    })),
  };
  const rooms = roomControllerFor(fake.host);
  const calls = callControllerFor(fake.host, { api, loadEngine: async () => engine });
  const mount = await render(
    createElement(
      HostContext.Provider,
      { value: fake.host },
      createElement(RoomsApiContext.Provider, { value: api }, createElement(PersistentView, { host: fake.host })),
    ),
  );
  teardown.push(() => {
    mount.unmount();
    calls.dispose();
    rooms.dispose();
  });
  const $ = (sel: string) => mount.el.querySelector<HTMLElement>(sel);
  const shown = (sel: string) => vi.waitFor(() => expect($(sel), `${sel} is on the page`).not.toBeNull());
  const press = async (sel: string) => {
    await shown(sel);
    await act(async () => $(sel)!.click());
  };
  /** The actions offered in the side window's call group, in order; null when there is no group. */
  const offered = () =>
    $(GROUP) && [...$(GROUP)!.querySelectorAll<HTMLElement>("[data-action]")].map((button) => button.dataset.action);
  /** Whether that button says it is on, in the side window and in the call window. */
  const says = (action: "mic" | "camera") =>
    [GROUP, CALL].map((where) => $(`${where} [data-action="${action}"]`)?.getAttribute("aria-pressed"));
  await vi.waitFor(() => expect(calls.view()).toMatchObject({ kind: "in-call", roomId: ID }));
  await shown(CALL);
  await shown(SIDE);
  return { engine, rooms, calls, $, shown, press, offered, says };
}

describe("the call's controls in the room's side window", () => {
  // @feature SESS-089 The room's side window runs the call
  // @ac 115/AC-008
  it("are Microphone, Camera and Leave call, named, in place of Join call", async () => {
    const p = await inTheRoomsCall();
    expect(p.offered()).toEqual(["mic", "camera", "leave-call"]);
    expect(p.$(GROUP)!.getAttribute("role")).toBe("group");
    expect(p.$(GROUP)!.getAttribute("aria-label")).toBe("Call");
    expect([...p.$(GROUP)!.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "Microphone",
      "Camera",
      "Leave call",
    ]);
    expect(p.$(JOIN_CALL)).toBeNull();
  });

  // @feature SESS-089 The room's side window runs the call
  // @ac 115/AC-008
  it("turn the microphone and camera on and off, and the call window agrees both ways", async () => {
    const p = await inTheRoomsCall();
    expect([p.says("mic"), p.says("camera")]).toEqual([
      ["false", "false"],
      ["false", "false"],
    ]);

    await p.press(`${GROUP} [data-action="mic"]`);
    expect(p.engine.last().calls.mic).toEqual([true]);
    expect([p.says("mic"), p.says("camera")]).toEqual([
      ["true", "true"],
      ["false", "false"],
    ]);

    await p.press(`${GROUP} [data-action="camera"]`);
    expect(p.engine.last().calls.camera).toEqual([true]);
    expect(p.says("camera")).toEqual(["true", "true"]);

    await p.press(`${CALL} [data-action="mic"]`);
    expect(p.says("mic")).toEqual(["false", "false"]);
    await p.press(`${GROUP} [data-action="camera"]`);
    expect(p.engine.last().calls.camera).toEqual([true, false]);
    expect(p.says("camera")).toEqual(["false", "false"]);
  });

  // @feature SESS-089 The room's side window runs the call
  // @ac 115/AC-008
  it("leave the call and not the room; Join call is back and has the keyboard's focus", async () => {
    const p = await inTheRoomsCall();
    await p.shown(`${GROUP} [data-action="leave-call"]`);
    p.$(`${GROUP} [data-action="leave-call"]`)!.focus();
    await p.press(`${GROUP} [data-action="leave-call"]`);
    expect(p.calls.view()).toEqual({ kind: "off" });
    expect(p.engine.last().disconnected).toBe(true);
    expect(p.rooms.view()).toMatchObject({ kind: "expanded", context: { id: ID } });
    expect(p.offered()).toBeNull();
    expect(p.$(JOIN_CALL)).not.toBeNull();
    expect(document.activeElement).toBe(p.$(JOIN_CALL));
  });

  // @feature SESS-089 The room's side window runs the call
  // @ac 115/AC-008
  it("take no focus when the call is left from the call window", async () => {
    const p = await inTheRoomsCall();
    await p.shown(GROUP);
    await p.press(`${CALL} [data-action="leave-call"]`);
    await p.shown(JOIN_CALL);
    expect(document.activeElement).not.toBe(p.$(JOIN_CALL));
  });

  // @feature SESS-089 The room's side window runs the call
  // @ac 115/AC-008
  it("are Leave call alone while the call is reconnecting, as in the call window", async () => {
    const p = await inTheRoomsCall();
    await act(async () => p.engine.last().drop("reconnecting"));
    expect(p.calls.view().kind).toBe("reconnecting");
    expect(p.offered()).toEqual(["leave-call"]);
    await act(async () => p.engine.last().drop("connected"));
    expect(p.offered()).toEqual(["mic", "camera", "leave-call"]);
  });

  // @feature SESS-089 The room's side window runs the call
  // @ac 115/AC-008
  it("are not on the side window's pill, and are back when it unfolds", async () => {
    const p = await inTheRoomsCall();
    await p.shown(GROUP);
    await p.press('[data-action="hide-room-window"]');
    expect(p.offered()).toBeNull();
    await p.press('[data-action="show-room-window"]');
    expect(p.offered()).toEqual(["mic", "camera", "leave-call"]);
  });

  // @feature SESS-089 The room's side window runs the call
  // @ac 115/AC-008
  it("are gone in another room's call, in a broadcast and with no call, where Join call is", async () => {
    const p = await inTheRoomsCall();
    await p.shown(GROUP);

    await act(async () => p.calls.enter(OTHER, OFF));
    expect(p.calls.view()).toMatchObject({ kind: "in-call", roomId: OTHER });
    expect([p.offered(), p.$(JOIN_CALL) === null]).toEqual([null, false]);

    await act(async () => p.calls.leave());
    expect([p.offered(), p.$(JOIN_CALL) === null]).toEqual([null, false]);

    const tokenSource = async () => ({ kind: "ok" as const, url: "wss://livekit.test", token: "t", expiresAt: "" });
    await act(async () => p.calls.joinWith("bcast_1", { tokenSource, viewer: true }));
    expect(p.calls.view()).toMatchObject({ kind: "in-call", roomId: "bcast_1" });
    expect([p.offered(), p.$(JOIN_CALL) === null]).toEqual([null, false]);
  });
});
