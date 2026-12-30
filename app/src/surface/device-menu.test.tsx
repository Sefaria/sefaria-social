// @vitest-environment jsdom
// Spec 075: choosing the microphone, camera and speaker, and keeping the choice. The persistent mount runs the real call panel
// and controller; the fake media engine plays the browser's devices.
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { callControllerFor } from "~/features/av/call-controller";
import { MediaPermissionError } from "~/features/av/media";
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
beforeEach(() => {
  // Spec 115: this person left the call and stayed in the room, so coming in does not join them and Join call is there.
  sessionStorage.setItem("social.roomCalls", JSON.stringify({ [ID]: { state: "left", mic: false, camera: false } }));
});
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

/** The in-call Devices panel's chooser of this kind ("audioinput", "videoinput", "audiooutput"). */
const chooser = (kind: string) => $<HTMLSelectElement>(`[data-device-panel] select[data-device-kind="${kind}"]`);
/** Pick a device in the in-call Devices panel. */
const pick = async (kind: string, value: string) => {
  const el = chooser(kind);
  expect(el, `the ${kind} chooser is open`).not.toBeNull();
  await act(async () => {
    el!.value = value;
    el!.dispatchEvent(new Event("change", { bubbles: true }));
  });
};
const options = (kind: string) => [...(chooser(kind)?.options ?? [])].map((o) => o.textContent);
const selected = (kind: string) => chooser(kind)?.value;
const kinds = () => [...document.querySelectorAll("[data-device-panel] select")].map((s) => s.getAttribute("data-device-kind"));
const devicesButton = () => $<HTMLButtonElement>('[data-action="devices"]');

/** The persistent mount with a call controller on a fake engine; `engine` may be shared across calls. */
async function mounted(
  opts: { engine?: FakeEngine; rooms?: { onLeave(cb: (roomId: string) => void): () => void }; lang?: "hebrew" } = {},
) {
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  relay.peer(ID, "5151", "Avi Owner");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  const fake = createFakeHost({
    url: `/Genesis.1?ctx=social.room.${ID}`,
    viewer: { id: 4242, name: "Test Learner" },
    ...(opts.lang ? { ui: { interfaceLang: opts.lang } } : {}),
  });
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

/** The notice about what happened to a device, and the live region it is in. */
const notice = () => [$("[data-device-notice]")?.getAttribute("role"), $("[data-device-notice]")?.textContent];
/** Play the browser: this device disappears from its list (unplugged), and the call hears that the devices changed. */
const unplug = async (engine: FakeEngine, deviceId: string, opts: { switchedFirst?: boolean } = {}) => {
  expect(typeof engine.unplug, "the fake engine plays unplugging").toBe("function");
  await act(async () => engine.unplug(deviceId, opts));
};
/** Play the browser: the next switch of this kind is refused, as blocked by the browser or as a busy device. */
const refuseNextSwitch = (engine: FakeEngine, kind: "audioinput" | "videoinput", how: "blocked" | "busy") => {
  const call = engine.last();
  expect(typeof call.refuseNextSwitch, "the fake engine plays refusals").toBe("function");
  call.refuseNextSwitch(kind, how);
};

describe("when a device goes away or the browser refuses it (spec 075)", () => {
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("switches to the default microphone when the one in use is unplugged, says so, and refreshes the chooser", async () => {
    const t = await mounted();
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await joinFromPreJoin();
    const call = t.engine.last();
    await press('[data-action="devices"]');
    expect(selected("audioinput")).toBe("mic-2");
    await unplug(t.engine, "mic-2");
    await vi.waitFor(() => expect(call.switches).toEqual([{ kind: "audioinput", deviceId: "mic-1" }]));
    expect(notice()).toEqual(["status", "Your microphone was disconnected. Using the default microphone."]);
    expect([options("audioinput"), selected("audioinput")]).toEqual([["Built-in microphone"], "mic-1"]);
    expect(t.calls.view()).toMatchObject({ kind: "in-call", mic: true });
    // a reconnect uses the default, not the device that went away
    await act(async () => call.drop("disconnected", "other"));
    await vi.waitFor(() => expect(t.engine.calls.connects.length).toBe(2), { timeout: 4_000 });
    expect(connectedWith(t.engine).audioDeviceId).toBeNull();
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("only refreshes the choosers when a device not in use is unplugged", async () => {
    const t = await mounted();
    await openPreJoin();
    await pickInPreJoin("video", "cam-1");
    await joinFromPreJoin();
    const call = t.engine.last();
    await press('[data-action="devices"]');
    await unplug(t.engine, "cam-2");
    await vi.waitFor(() => expect(options("videoinput")).toEqual(["Built-in camera"]));
    expect([call.switches, selected("videoinput"), notice()]).toEqual([[], "cam-1", ["status", ""]]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("tells a Hebrew viewer in Hebrew that the camera was disconnected", async () => {
    const t = await mounted({ lang: "hebrew" });
    await openPreJoin();
    await pickInPreJoin("video", "cam-2");
    await joinFromPreJoin();
    await unplug(t.engine, "cam-2");
    await vi.waitFor(() => expect(notice()).toEqual(["status", "המצלמה נותקה. משתמשים במצלמת ברירת המחדל."]));
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("says so when the microphone in use is unplugged after LiveKit has already moved to another one", async () => {
    // LiveKit lists again and switches away from a device that is gone before it says the devices changed.
    const t = await mounted({ engine: createFakeEngine({ canChooseSpeaker: true, activeFirst: true }) });
    await openPreJoin();
    await joinFromPreJoin();
    await press('[data-action="devices"]');
    expect(selected("audioinput")).toBe("mic-1");
    await unplug(t.engine, "mic-1", { switchedFirst: true });
    await vi.waitFor(() =>
      expect(notice()).toEqual(["status", "Your microphone was disconnected. Using the default microphone."]),
    );
    expect([options("audioinput"), selected("audioinput")]).toEqual([["Headset"], "mic-2"]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("says no other microphone could be used when the last one is unplugged, and reports only that", async () => {
    const t = await mounted();
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await joinFromPreJoin();
    await unplug(t.engine, "mic-1");
    await unplug(t.engine, "mic-2");
    await vi.waitFor(() =>
      expect(notice()).toEqual(["status", "Your microphone was disconnected, and no other microphone could be used."]),
    );
    expect([t.engine.last().switches, t.calls.view().kind]).toEqual([[], "in-call"]);
    expect(t.fake.calls.report.filter((r) => r.name === "av.error")).toEqual([
      { kind: "error", name: "av.error", data: { kind: "device_audioinput_lost" } },
    ]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("learns the microphone behind LiveKit's first 'default' once it opens, and says so when it is unplugged", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    const call = t.engine.last();
    // LiveKit first reports a placeholder, then the device the track opened on (the browser lists no "default" here).
    expect(typeof call.moveTo, "the fake engine plays LiveKit moving devices").toBe("function");
    await act(async () => (call.moveTo("audioinput", "default"), call.setRemote([])));
    await act(async () => (call.moveTo("audioinput", "mic-1"), call.setRemote([])));
    await unplug(t.engine, "mic-1");
    await vi.waitFor(() =>
      expect(notice()).toEqual(["status", "Your microphone was disconnected. Using the default microphone."]),
    );
    expect(call.switches).toEqual([{ kind: "audioinput", deviceId: "mic-2" }]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("falls back from the latest list when the device it was falling back to is unplugged meanwhile", async () => {
    const engine = createFakeEngine({ canChooseSpeaker: true });
    engine.devices = {
      ...engine.devices,
      audioInputs: [
        { deviceId: "mic-1", label: "Built-in microphone" },
        { deviceId: "mic-2", label: "Headset" },
        { deviceId: "mic-3", label: "USB microphone" },
      ],
    };
    await mounted({ engine });
    await openPreJoin();
    await pickInPreJoin("audio", "mic-1");
    await joinFromPreJoin();
    const call = engine.last();
    await press('[data-action="devices"]');
    const switchNow = call.switchDevice.bind(call);
    const held: (() => void)[] = [];
    call.switchDevice = (kind, id) => new Promise<void>((go) => held.push(go)).then(() => switchNow(kind, id));
    await unplug(engine, "mic-1");
    await vi.waitFor(() => expect(held.length).toBe(1));
    await unplug(engine, "mic-2");
    await act(async () => held[0]!());
    await vi.waitFor(() => expect(held.length).toBe(2));
    await act(async () => held[1]!());
    await vi.waitFor(() => expect(call.switches.length).toBe(2));
    expect([call.switches, options("audioinput"), selected("audioinput"), notice()]).toEqual([
      [
        { kind: "audioinput", deviceId: "mic-2" },
        { kind: "audioinput", deviceId: "mic-3" },
      ],
      ["USB microphone"],
      "mic-3",
      ["status", "Your microphone was disconnected. Using the default microphone."],
    ]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("says no other microphone could be used when the default one taken over is unplugged too", async () => {
    const engine = createFakeEngine({ canChooseSpeaker: true });
    engine.devices = {
      ...engine.devices,
      audioInputs: [
        { deviceId: "default", label: "Default" },
        { deviceId: "mic-2", label: "Headset" },
      ],
    };
    const t = await mounted({ engine });
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await joinFromPreJoin();
    await unplug(engine, "mic-2");
    await vi.waitFor(() =>
      expect(notice()).toEqual(["status", "Your microphone was disconnected. Using the default microphone."]),
    );
    await unplug(engine, "default");
    await vi.waitFor(() =>
      expect(notice()).toEqual(["status", "Your microphone was disconnected, and no other microphone could be used."]),
    );
    expect(t.engine.last().switches).toEqual([{ kind: "audioinput", deviceId: "default" }]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("tells a broadcast's viewer when their last speaker is unplugged", async () => {
    const t = await mounted({ engine: createFakeEngine({ canChooseSpeaker: true, activeFirst: true }) });
    const tokenSource = async () => ({
      kind: "ok" as const,
      url: "wss://livekit.test",
      token: "bcast-token",
      expiresAt: "2026-11-24T00:10:00Z",
    });
    await act(async () => t.calls.joinWith(`bcast_${ID}`, { tokenSource, viewer: true }));
    await vi.waitFor(() => expect($('[data-social-call="in-call"]')).not.toBeNull());
    await press('[data-action="devices"]');
    await vi.waitFor(() => expect(kinds()).toEqual(["audiooutput"]));
    await unplug(t.engine, "spk-2");
    await unplug(t.engine, "spk-1");
    await vi.waitFor(() =>
      expect(notice()).toEqual(["status", "Your speaker was disconnected, and no other speaker could be used."]),
    );
    expect(devicesButton()).toBeNull();
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-004
  it("says no other camera could be used when switching to the default fails after an unplug", async () => {
    const t = await mounted();
    await openPreJoin();
    await pickInPreJoin("video", "cam-2");
    await joinFromPreJoin();
    refuseNextSwitch(t.engine, "videoinput", "busy");
    await unplug(t.engine, "cam-2");
    await vi.waitFor(() =>
      expect(notice()).toEqual(["status", "Your camera was disconnected, and no other camera could be used."]),
    );
    expect(t.fake.calls.report.filter((r) => r.name === "av.error")).toEqual([
      { kind: "error", name: "av.error", data: { kind: "device_videoinput_lost" } },
    ]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-005
  it("keeps the call and the camera in use when the browser blocks the camera, and says how to allow it", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    const call = t.engine.last();
    await press('[data-action="devices"]');
    refuseNextSwitch(t.engine, "videoinput", "blocked");
    await pick("videoinput", "cam-2");
    expect(notice()).toEqual([
      "status",
      "Your browser is blocking the camera. To allow it, open the site settings (the icon beside the address), allow the camera, then choose it again.",
    ]);
    expect([selected("videoinput"), t.calls.view().kind, call.disconnected, t.engine.connections.length]).toEqual([
      "cam-1",
      "in-call",
      false,
      1,
    ]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-005
  it("keeps the microphone in use when the one picked is busy, and says so", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    const call = t.engine.last();
    await press('[data-action="devices"]');
    refuseNextSwitch(t.engine, "audioinput", "busy");
    await pick("audioinput", "mic-2");
    expect(notice()).toEqual([
      "status",
      "That microphone could not be opened: another app may be using it, or it was disconnected. Still using the microphone before.",
    ]);
    expect([selected("audioinput"), t.calls.view()]).toMatchObject(["mic-1", { kind: "in-call", mic: true }]);
    expect(call.disconnected).toBe(false);
    // picking a device that works clears the notice
    await pick("audioinput", "mic-2");
    expect([selected("audioinput"), notice()]).toEqual(["mic-2", ["status", ""]]);
  });

  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  // @ac 075/AC-008
  it("reports a failed switch by the kind of device and failure only, never a device name or id", async () => {
    const logged = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    await press('[data-action="devices"]');
    refuseNextSwitch(t.engine, "videoinput", "blocked");
    await pick("videoinput", "cam-2");
    refuseNextSwitch(t.engine, "audioinput", "busy");
    await pick("audioinput", "mic-2");
    const reports = t.fake.calls.report;
    expect(reports.filter((r) => r.name === "av.error")).toEqual([
      { kind: "error", name: "av.error", data: { kind: "device_videoinput_denied" } },
      { kind: "error", name: "av.error", data: { kind: "device_audioinput_unavailable" } },
    ]);
    const everything = JSON.stringify([reports, logged.map((spy) => spy.mock.calls)]);
    // the fake's device ids and names: mic-1, cam-2, spk-1 …, "Built-in microphone", "Headset", "USB camera", "Headphones"
    expect(everything).not.toMatch(/mic-|cam-|spk-|Built-in|Headset|USB camera|Headphones/);
  });
});

describe("the Devices panel in a call (spec 075)", () => {
  // @ac 075/AC-001
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("lists the microphones, cameras and speakers the browser reports, with the ones in use selected", async () => {
    localStorage.setItem(DEVICES_KEY, JSON.stringify({ audiooutput: "spk-2" }));
    await mounted();
    await openPreJoin();
    await pickInPreJoin("audio", "mic-2");
    await pickInPreJoin("video", "cam-2");
    await joinFromPreJoin();
    expect(devicesButton()?.getAttribute("aria-expanded")).toBe("false");
    await press('[data-action="devices"]');
    expect(devicesButton()?.getAttribute("aria-expanded")).toBe("true");
    expect(devicesButton()?.getAttribute("aria-controls")).toBe($("[data-device-panel]")?.id);
    expect(kinds()).toEqual(["audioinput", "videoinput", "audiooutput"]);
    expect(options("audioinput")).toEqual(["Built-in microphone", "Headset"]);
    expect(options("videoinput")).toEqual(["Built-in camera", "USB camera"]);
    expect(options("audiooutput")).toEqual(["Built-in speakers", "Headphones"]);
    expect([selected("audioinput"), selected("videoinput"), selected("audiooutput")]).toEqual(["mic-2", "cam-2", "spk-2"]);
  });

  // @ac 075/AC-001
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("offers no speaker chooser where the browser cannot route audio to a chosen output", async () => {
    await mounted({ engine: createFakeEngine({ canChooseSpeaker: false }) });
    await openPreJoin();
    await joinFromPreJoin();
    await press('[data-action="devices"]');
    expect(kinds()).toEqual(["audioinput", "videoinput"]);
  });

  // @ac 075/AC-001
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("gives a broadcast's view-only viewer the speaker only, listing devices only when the panel opens", async () => {
    const t = await mounted({ engine: createFakeEngine({ canChooseSpeaker: true }) });
    const tokenSource = async () => ({
      kind: "ok" as const,
      url: "wss://livekit.test",
      token: "bcast-token",
      expiresAt: "2026-11-24T00:10:00Z",
    });
    await act(async () => t.calls.joinWith(`bcast_${ID}`, { tokenSource, viewer: true }));
    await vi.waitFor(() => expect($('[data-social-call="in-call"]')).not.toBeNull());
    expect(t.engine.calls.listDevices).toBe(0);
    await press('[data-action="devices"]');
    await vi.waitFor(() => expect(kinds()).toEqual(["audiooutput"]));
    expect([t.engine.calls.listDevices, options("audiooutput")]).toEqual([1, ["Built-in speakers", "Headphones"]]);
  });

  // @ac 075/AC-002
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("switches the microphone, camera and speaker mid-call without leaving, and remembers them", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    const call = t.engine.last();
    await press('[data-action="devices"]');
    await pick("audioinput", "mic-2");
    await pick("videoinput", "cam-2");
    await pick("audiooutput", "spk-2");
    expect(call.switches).toEqual([
      { kind: "audioinput", deviceId: "mic-2" },
      { kind: "videoinput", deviceId: "cam-2" },
      { kind: "audiooutput", deviceId: "spk-2" },
    ]);
    expect([selected("audioinput"), selected("videoinput"), selected("audiooutput")]).toEqual(["mic-2", "cam-2", "spk-2"]);
    // the same call, the microphone still on, nothing reconnected
    expect(t.calls.view()).toMatchObject({ kind: "in-call", mic: true, camera: false });
    expect([t.engine.connections.length, call.disconnected, call.calls.mic]).toEqual([1, false, []]);
    expect(JSON.parse(localStorage.getItem(DEVICES_KEY) ?? "null")).toEqual({
      audioinput: "mic-2",
      videoinput: "cam-2",
      audiooutput: "spk-2",
    });
  });

  // @ac 075/AC-002
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("turns a camera that was off on from the camera picked while it was off", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    const call = t.engine.last();
    await press('[data-action="devices"]');
    await pick("videoinput", "cam-2");
    await press('[data-action="camera"]');
    await vi.waitFor(() => expect(t.calls.view()).toMatchObject({ kind: "in-call", camera: true }));
    expect(call.turnedOnWith).toEqual([{ kind: "videoinput", deviceId: "cam-2" }]);
  });

  // @ac 075/AC-002
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("reconnects a dropped call with the device switched to", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    await press('[data-action="devices"]');
    await pick("audioinput", "mic-2");
    await act(async () => t.engine.last().drop("disconnected", "other"));
    await vi.waitFor(() => expect(t.engine.calls.connects.length).toBe(2), { timeout: 4_000 });
    expect(connectedWith(t.engine).audioDeviceId).toBe("mic-2");
  });

  // @ac 075/AC-002
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("keeps the call and the device in use when a switch fails", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    const call = t.engine.last();
    await press('[data-action="devices"]');
    call.failNextSwitch("audioinput", new MediaPermissionError("no-device"));
    await pick("audioinput", "mic-2");
    expect([selected("audioinput"), t.calls.view().kind, call.disconnected]).toEqual(["mic-1", "in-call", false]);
    expect(localStorage.getItem(DEVICES_KEY)).toBeNull();
  });

  // @ac 075/AC-002
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("switches one device of a kind at a time, so the last one picked is the one in use", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    const call = t.engine.last();
    await press('[data-action="devices"]');
    const switchNow = call.switchDevice.bind(call);
    const held: (() => void)[] = [];
    call.switchDevice = (kind, id) => new Promise<void>((go) => held.push(go)).then(() => switchNow(kind, id));
    call.failNextSwitch("audioinput", new MediaPermissionError("no-device"));
    await pick("audioinput", "mic-2");
    await pick("audioinput", "mic-1");
    expect(held.length).toBe(1);
    await act(async () => held[0]!());
    await vi.waitFor(() => expect(held.length).toBe(2));
    await act(async () => held[1]!());
    await vi.waitFor(() => expect(call.switches.length).toBe(2));
    expect([call.switches, selected("audioinput"), localStorage.getItem(DEVICES_KEY)]).toEqual([
      [
        { kind: "audioinput", deviceId: "mic-2" },
        { kind: "audioinput", deviceId: "mic-1" },
      ],
      "mic-1",
      JSON.stringify({ audioinput: "mic-1" }),
    ]);
  });

  it("drops a switch picked in a call that has ended before it ran", async () => {
    const t = await mounted();
    await openPreJoin();
    await joinFromPreJoin();
    const first = t.engine.last();
    await press('[data-action="devices"]');
    const switchNow = first.switchDevice.bind(first);
    const held: (() => void)[] = [];
    first.switchDevice = (kind, id) => new Promise<void>((go) => held.push(go)).then(() => switchNow(kind, id));
    await pick("audioinput", "mic-2");
    await pick("videoinput", "cam-2");
    await pick("audioinput", "mic-1");
    await press('[data-action="leave-call"]');
    await openPreJoin();
    await joinFromPreJoin();
    const second = t.engine.last();
    await act(async () => held.forEach((go) => go()));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect([t.engine.connections.length, second.switches, localStorage.getItem(DEVICES_KEY)]).toEqual([2, [], null]);
  });

  // @ac 075/AC-006
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("names devices by number while the browser gives no names, never an empty option", async () => {
    const engine = createFakeEngine({ canChooseSpeaker: true });
    engine.devices = {
      audioInputs: [
        { deviceId: "a", label: "" },
        { deviceId: "b", label: "" },
      ],
      videoInputs: [{ deviceId: "c", label: "" }],
      audioOutputs: [{ deviceId: "d", label: "" }],
    };
    await mounted({ engine });
    await openPreJoin();
    await joinFromPreJoin();
    await press('[data-action="devices"]');
    expect([options("audioinput"), options("videoinput"), options("audiooutput")]).toEqual([
      ["Microphone 1", "Microphone 2"],
      ["Camera 1"],
      ["Speaker 1"],
    ]);
  });

  // @ac 075/AC-007
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("works by keyboard in Hebrew: says whether it is open, Escape closes it and returns focus to the button", async () => {
    await mounted({ lang: "hebrew" });
    await openPreJoin();
    await joinFromPreJoin();
    const size = $("[data-call-window]")?.getAttribute("data-size");
    const button = devicesButton();
    expect([button?.textContent, button?.getAttribute("aria-expanded")]).toEqual(["התקנים", "false"]);
    await press('[data-action="devices"]');
    expect(button?.getAttribute("aria-expanded")).toBe("true");
    expect($("[data-device-panel]")?.getAttribute("aria-label")).toBe("התקנים");
    expect([...document.querySelectorAll("[data-device-panel] label > span")].map((s) => s.textContent)).toEqual([
      "מיקרופון לשימוש",
      "מצלמה לשימוש",
      "רמקול לשימוש",
    ]);
    expect(document.activeElement).toBe(chooser("audioinput"));
    await act(async () => {
      chooser("audioinput")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect([$("[data-device-panel]"), button?.getAttribute("aria-expanded"), document.activeElement]).toEqual([
      null,
      "false",
      button,
    ]);
    expect($("[data-call-window]")?.getAttribute("data-size")).toBe(size);
  });
});

describe("keeping the picked devices for the next call (spec 075)", () => {
  // @ac 075/AC-003
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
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
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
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
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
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
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
  it("plays the call through the remembered speaker where the browser lists it", async () => {
    localStorage.setItem(DEVICES_KEY, JSON.stringify({ audiooutput: "spk-2" }));
    const t = await mounted({ engine: createFakeEngine({ canChooseSpeaker: true }) });
    await act(async () => t.calls.enter(ID, { mic: false, camera: false }));
    await vi.waitFor(() => expect(t.calls.view().kind).toBe("in-call"));
    expect(connectedWith(t.engine)).toEqual({ audioDeviceId: null, videoDeviceId: null, audioOutputId: "spk-2" });
  });

  // @ac 075/AC-003
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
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
  // @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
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
