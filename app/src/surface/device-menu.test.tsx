// @vitest-environment jsdom
// Spec 075: choosing the microphone, camera and speaker, and keeping the choice. The persistent mount runs the real call panel
// and controller; the fake media engine plays the browser's devices.
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { callControllerFor } from "~/features/av/call-controller";
import { createFakeEngine, type FakeEngine } from "~/features/av/test-media";
import { RoomsApiContext } from "~/features/api/rooms-api";
import { HostContext } from "~/features/host/host-context";
import { roomControllerFor } from "~/features/session/controller";
import { installTestRelay } from "~/features/session/test-relay";
import { render } from "~/features/session/test-surface";
import { PersistentView } from "./persistent";

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const room = {
  id: ID,
  title: "Daf Yomi",
  ownerUserId: 5151,
  role: "member" as const,
  createdAt: "2026-11-23T00:00:00.000Z",
  updatedAt: "2026-11-23T00:00:00.000Z",
  calls: { available: true },
};
/** Where this browser keeps the picked devices' ids (the device memory's storage key). */
const DEVICES_KEY = "social.callDeviceIds";

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  localStorage.clear();
  vi.restoreAllMocks();
});

const $ = <E extends Element = HTMLElement>(sel: string) => document.querySelector<E>(sel);
const press = async (sel: string) => {
  const el = $(sel);
  expect(el, `${sel} is on the page`).not.toBeNull();
  await act(async () => (el as HTMLElement).click());
};
/** Pick a device in the pre-join step's chooser ("audio" or "video"). */
const pickInPreJoin = async (which: "audio" | "video", value: string) => {
  const el = $<HTMLSelectElement>(`select[data-device="${which}"]`);
  expect(el, `the pre-join ${which} chooser is open`).not.toBeNull();
  await act(async () => {
    el!.value = value;
    el!.dispatchEvent(new Event("change", { bubbles: true }));
  });
};
const preJoinSelected = () => [
  $<HTMLSelectElement>('select[data-device="audio"]')?.value,
  $<HTMLSelectElement>('select[data-device="video"]')?.value,
];

/** The persistent mount with a call controller on a fake engine; `engine` may be shared across calls. */
async function mounted(opts: { engine?: FakeEngine; rooms?: { onLeave(cb: (roomId: string) => void): () => void } } = {}) {
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  relay.peer(ID, "5151", "Avi Owner");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  const fake = createFakeHost({ url: `/Genesis.1?ctx=social.room.${ID}`, viewer: { id: 4242, name: "Test Learner" } });
  const engine = opts.engine ?? createFakeEngine({ canChooseSpeaker: true });
  const api = {
    getRoom: vi.fn(async () => ({ kind: "member" as const, room })),
    join: vi.fn(async () => ({ kind: "joined" as const, room })),
    getCallToken: vi.fn(async () => ({
      kind: "ok" as const,
      url: "wss://livekit.test",
      token: "call-token",
      expiresAt: "2026-11-24T00:10:00Z",
    })),
  };
  const rooms = roomControllerFor(fake.host);
  teardown.push(() => rooms.dispose());
  const calls = callControllerFor(fake.host, {
    api,
    loadEngine: async () => engine,
    ...(opts.rooms ? { rooms: opts.rooms } : {}),
  });
  teardown.push(() => calls.dispose());
  const view = await render(
    createElement(
      HostContext.Provider,
      { value: fake.host },
      createElement(RoomsApiContext.Provider, { value: api }, createElement(PersistentView, { host: fake.host })),
    ),
  );
  teardown.push(view.unmount);
  return { fake, engine, calls };
}

/** Open the pre-join step and wait for its device choosers. */
async function openPreJoin() {
  await vi.waitFor(() => expect($('[data-action="join-call"]')).not.toBeNull());
  await press('[data-action="join-call"]');
  await vi.waitFor(() => expect($('select[data-device="audio"]')).not.toBeNull());
}

/** Join from the open pre-join step with the microphone on. */
async function joinFromPreJoin() {
  await press('[data-action="toggle-mic"]');
  await press('[data-action="join-now"]');
  await vi.waitFor(() => expect($('[data-social-call="in-call"]')).not.toBeNull());
}

/** The devices the latest connect asked for. */
const connectedWith = (engine: FakeEngine) => {
  const o = engine.calls.connects.at(-1);
  return { audioDeviceId: o?.audioDeviceId, videoDeviceId: o?.videoDeviceId, audioOutputId: o?.audioOutputId };
};

describe("keeping the picked devices for the next call (spec 075)", () => {
  // @ac 075/AC-003
  it("selects the microphone and camera picked in the pre-join step the next time it opens, and joins with them", async () => {
    const engine = createFakeEngine();
    await mounted({ engine });
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await pickInPreJoin("video", "cam-2");
    await press('[data-action="cancel-call"]');
    while (teardown.length) teardown.pop()!();

    await mounted({ engine });
    await openPreJoin();
    expect(preJoinSelected()).toEqual(["mic-2", "cam-2"]);
    await joinFromPreJoin();
    expect(connectedWith(engine)).toEqual({ audioDeviceId: "mic-2", videoDeviceId: "cam-2", audioOutputId: null });
  });

  // @ac 075/AC-003
  it("uses the default for a remembered device the browser no longer lists, and the rest as remembered", async () => {
    const engine = createFakeEngine();
    await mounted({ engine });
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await pickInPreJoin("video", "cam-2");
    await press('[data-action="cancel-call"]');
    while (teardown.length) teardown.pop()!();

    // the USB camera was unplugged between calls
    engine.devices = { ...engine.devices, videoInputs: engine.devices.videoInputs.filter((d) => d.deviceId !== "cam-2") };
    await mounted({ engine });
    await openPreJoin();
    expect(preJoinSelected()).toEqual(["mic-2", "cam-1"]);
    await joinFromPreJoin();
    expect(connectedWith(engine)).toEqual({ audioDeviceId: "mic-2", videoDeviceId: null, audioOutputId: null });
  });

  // @ac 075/AC-003
  it("enters a room's call directly with the remembered microphone and camera", async () => {
    const t = await mounted();
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await pickInPreJoin("video", "cam-2");
    await press('[data-action="cancel-call"]');

    await act(async () => t.calls.enter(ID, { mic: true, camera: false }));
    await vi.waitFor(() => expect(t.calls.view().kind).toBe("in-call"));
    expect(t.engine.calls.connects.at(-1)).toMatchObject({ mic: true, camera: false });
    expect(connectedWith(t.engine)).toEqual({ audioDeviceId: "mic-2", videoDeviceId: "cam-2", audioOutputId: null });
  });

  // @ac 075/AC-003
  it("plays the call through the remembered speaker where the browser lists it", async () => {
    localStorage.setItem(DEVICES_KEY, JSON.stringify({ audiooutput: "spk-2" }));
    const t = await mounted({ engine: createFakeEngine({ canChooseSpeaker: true }) });
    await act(async () => t.calls.enter(ID, { mic: false, camera: false }));
    await vi.waitFor(() => expect(t.calls.view().kind).toBe("in-call"));
    expect(connectedWith(t.engine)).toEqual({ audioDeviceId: null, videoDeviceId: null, audioOutputId: "spk-2" });
  });

  // @ac 075/AC-003
  it("keeps only the ids of the devices picked, replacing whatever else storage held", async () => {
    localStorage.setItem(DEVICES_KEY, JSON.stringify({ audioinput: 42, videoinput: "cam-2", label: "USB camera" }));
    const t = await mounted();
    await openPreJoin();
    expect(preJoinSelected()).toEqual(["mic-1", "cam-1"]);
    await pickInPreJoin("audio", "mic-2");
    await press('[data-action="cancel-call"]');
    expect(JSON.parse(localStorage.getItem(DEVICES_KEY) ?? "null")).toEqual({ audioinput: "mic-2" });

    await act(async () => t.calls.enter(ID, { mic: true, camera: false }));
    await vi.waitFor(() => expect(t.calls.view().kind).toBe("in-call"));
    expect(connectedWith(t.engine)).toEqual({ audioDeviceId: "mic-2", videoDeviceId: null, audioOutputId: null });
  });

  // @ac 075/AC-003
  it("starts the pre-join step of the room switched to from the remembered devices", async () => {
    const OTHER = "7a2b3c4d-5e6f-4a7b-8c9d-001122334466";
    const t = await mounted();
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await pickInPreJoin("video", "cam-2");
    await joinFromPreJoin();

    await act(async () => t.calls.open(OTHER));
    await act(async () => t.calls.confirmSwitch());
    await vi.waitFor(() => expect(t.calls.view().kind).toBe("prejoin"));
    const d = t.calls.devices();
    expect([d.audioDeviceId, d.videoDeviceId]).toEqual(["mic-2", "cam-2"]);
  });

  it("does not join a room left while its devices were being listed", async () => {
    const engine = createFakeEngine();
    const leaves = new Set<(roomId: string) => void>();
    const rooms = { onLeave: (cb: (roomId: string) => void) => (leaves.add(cb), () => void leaves.delete(cb)) };
    let listed: () => void = () => undefined;
    engine.listDevices = () => new Promise((resolve) => (listed = () => resolve(engine.devices)));
    const t = await mounted({ engine, rooms });

    const entering = t.calls.enter(ID, { mic: true, camera: true });
    await act(async () => [...leaves].forEach((cb) => cb(ID)));
    await act(async () => {
      listed();
      await entering;
    });
    expect([engine.calls.connects.length, t.calls.view().kind]).toEqual([0, "off"]);
  });

  it("does not join a room entered directly once another call was opened and cancelled while devices were listed", async () => {
    const OTHER = "7a2b3c4d-5e6f-4a7b-8c9d-001122334466";
    const engine = createFakeEngine();
    const pending: (() => void)[] = [];
    const t = await mounted({ engine });
    engine.listDevices = () => new Promise((resolve) => pending.push(() => resolve(engine.devices)));

    const entering = t.calls.enter(ID, { mic: true, camera: true });
    await vi.waitFor(() => expect(pending.length).toBe(1));
    const opening = t.calls.open(OTHER);
    await vi.waitFor(() => expect(pending.length).toBe(2));
    await act(async () => {
      pending[1]!();
      await opening;
    });
    await act(async () => t.calls.cancel());
    await act(async () => {
      pending[0]!();
      await entering;
    });
    expect([engine.calls.connects.length, t.calls.view().kind]).toEqual([0, "off"]);
  });

  it("previews the remembered camera it joins with when the camera was turned on before the devices were listed", async () => {
    localStorage.setItem(DEVICES_KEY, JSON.stringify({ videoinput: "cam-2" }));
    const engine = createFakeEngine();
    const pending: (() => void)[] = [];
    await mounted({ engine });
    engine.listDevices = () => new Promise((resolve) => pending.push(() => resolve(engine.devices)));
    await vi.waitFor(() => expect($('[data-action="join-call"]')).not.toBeNull());
    await press('[data-action="join-call"]');
    await vi.waitFor(() => expect(pending.length).toBe(1));
    await press('[data-action="toggle-camera"]');
    await act(async () => pending[0]!());
    await vi.waitFor(() => expect(engine.calls.previews.at(-1)).toBe("cam-2"));
    await press('[data-action="join-now"]');
    await vi.waitFor(() => expect($('[data-social-call="in-call"]')).not.toBeNull());
    expect([engine.calls.previews.at(-1), engine.calls.connects.at(-1)?.videoDeviceId]).toEqual(["cam-2", "cam-2"]);
  });

  it("treats storage that is not JSON as nothing remembered", async () => {
    localStorage.setItem(DEVICES_KEY, "{not json");
    const t = await mounted();
    await act(async () => t.calls.enter(ID, { mic: true, camera: false }));
    await vi.waitFor(() => expect(t.calls.view().kind).toBe("in-call"));
    expect([t.engine.calls.connects.at(-1)?.audioDeviceId, t.engine.calls.connects.at(-1)?.videoDeviceId]).toEqual([null, null]);
  });

  it("joins with the devices picked when storage throws, remembering nothing", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    const t = await mounted();
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await joinFromPreJoin();
    expect([t.engine.calls.connects.at(-1)?.audioDeviceId, t.calls.view().kind]).toEqual(["mic-2", "in-call"]);
  });
});
