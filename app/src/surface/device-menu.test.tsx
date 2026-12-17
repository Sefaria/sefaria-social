// @vitest-environment jsdom
// Spec 075: choosing the microphone, camera and speaker from the call. The persistent mount runs the real call panel and
// controller; the fake media engine plays the browser's devices and LiveKit's device switching, unplugging and refusals.
// @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
const pick = async (kind: string, value: string) => {
  const el = $<HTMLSelectElement>(`[data-device-panel] select[data-device-kind="${kind}"]`);
  expect(el, `the ${kind} chooser is open`).not.toBeNull();
  await act(async () => {
    el!.value = value;
    el!.dispatchEvent(new Event("change", { bubbles: true }));
  });
};
const options = (kind: string) =>
  [...($<HTMLSelectElement>(`[data-device-panel] select[data-device-kind="${kind}"]`)?.options ?? [])].map((o) => o.textContent);
const selected = (kind: string) => $<HTMLSelectElement>(`[data-device-panel] select[data-device-kind="${kind}"]`)?.value;

/** The persistent mount with a call controller on a fake engine; `engine` may be shared across calls. */
async function mounted(opts: { engine?: FakeEngine; speaker?: boolean; lang?: "hebrew" } = {}) {
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  relay.peer(ID, "5151", "Avi Owner");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  const fake = createFakeHost({
    url: `/Genesis.1?ctx=social.room.${ID}`,
    viewer: { id: 4242, name: "Test Learner" },
    ...(opts.lang ? { ui: { interfaceLang: opts.lang } } : {}),
  });
  const engine = opts.engine ?? createFakeEngine({ canChooseSpeaker: opts.speaker ?? true });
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
  const calls = callControllerFor(fake.host, { api, loadEngine: async () => engine });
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

/** Join from the pre-join step with the microphone on. */
async function join(t: Awaited<ReturnType<typeof mounted>>) {
  await vi.waitFor(() => expect($('[data-action="join-call"]')).not.toBeNull());
  await press('[data-action="join-call"]');
  await vi.waitFor(() => expect($('select[data-device="audio"]')).not.toBeNull());
  await press('[data-action="toggle-mic"]');
  await press('[data-action="join-now"]');
  await vi.waitFor(() => expect($('[data-social-call="in-call"]')).not.toBeNull());
  return t.engine.last();
}

describe("choosing devices in a call (spec 075)", () => {
  // @ac 075/AC-001
  // @ac 075/AC-002
  it("lists microphones, cameras and speakers with the ones in use selected, and switches mid-call without leaving", async () => {
    const t = await mounted();
    const call = await join(t);
    await press('[data-action="devices"]');
    expect($('[data-action="devices"]')?.getAttribute("aria-expanded")).toBe("true");
    expect(options("audioinput")).toEqual(["Built-in microphone", "Headset"]);
    expect(options("videoinput")).toEqual(["Built-in camera", "USB camera"]);
    expect(options("audiooutput")).toEqual(["Built-in speakers", "Headphones"]);
    expect(selected("audioinput")).toBe("mic-1");

    await pick("audioinput", "mic-2");
    await pick("videoinput", "cam-2");
    await pick("audiooutput", "spk-2");
    expect(call.switches).toEqual([
      { kind: "audioinput", deviceId: "mic-2" },
      { kind: "videoinput", deviceId: "cam-2" },
      { kind: "audiooutput", deviceId: "spk-2" },
    ]);
    expect([selected("audioinput"), selected("videoinput"), selected("audiooutput")]).toEqual(["mic-2", "cam-2", "spk-2"]);
    // still in the same call, microphone still on, nothing reconnected
    expect(t.calls.view()).toMatchObject({ kind: "in-call", mic: true });
    expect(t.engine.connections).toHaveLength(1);
    expect(call.disconnected).toBe(false);
  });

  // @ac 075/AC-001
  it("offers no speaker chooser where the browser cannot route audio, and only the speaker to a view-only viewer", async () => {
    const t = await mounted({ speaker: false });
    await join(t);
    await press('[data-action="devices"]');
    expect([...document.querySelectorAll("[data-device-panel] select")].map((s) => s.getAttribute("data-device-kind"))).toEqual([
      "audioinput",
      "videoinput",
    ]);
    await press('[data-action="leave-call"]');

    const tokenSource = async () => ({ kind: "ok" as const, url: "wss://x", token: "t", expiresAt: "2026-11-24T00:10:00Z" });
    const v = await mounted({ speaker: true });
    await act(async () => v.calls.joinWith(`bcast_${ID}`, { tokenSource, viewer: true }));
    await vi.waitFor(() => expect($('[data-social-call="in-call"]')).not.toBeNull());
    await press('[data-action="devices"]');
    expect([...document.querySelectorAll("[data-device-panel] select")].map((s) => s.getAttribute("data-device-kind"))).toEqual([
      "audiooutput",
    ]);
  });

  // @ac 075/AC-003
  it("remembers the devices picked for the next call, and falls back to the default for one no longer attached", async () => {
    const engine = createFakeEngine({ canChooseSpeaker: true });
    const first = await mounted({ engine });
    await join(first);
    await press('[data-action="devices"]');
    await pick("audioinput", "mic-2");
    await pick("videoinput", "cam-2");
    await pick("audiooutput", "spk-2");
    await press('[data-action="leave-call"]');
    while (teardown.length) teardown.pop()!();

    const second = await mounted({ engine });
    await join(second);
    expect($<HTMLSelectElement>('select[data-device="audio"]')).toBeNull(); // past the pre-join step
    expect(engine.calls.connects.at(-1)).toMatchObject({
      audioDeviceId: "mic-2",
      videoDeviceId: "cam-2",
      audioOutputId: "spk-2",
    });
    await press('[data-action="leave-call"]');
    while (teardown.length) teardown.pop()!();

    // the USB camera is gone: the default is used for it, the rest as remembered
    engine.devices = { ...engine.devices, videoInputs: engine.devices.videoInputs.filter((d) => d.deviceId !== "cam-2") };
    const third = await mounted({ engine });
    await join(third);
    expect(engine.calls.connects.at(-1)).toMatchObject({ audioDeviceId: "mic-2", videoDeviceId: null, audioOutputId: "spk-2" });
  });

  // @ac 075/AC-004
  it("switches to the default and says so when the device in use is unplugged", async () => {
    const t = await mounted();
    const call = await join(t);
    await press('[data-action="devices"]');
    await pick("audioinput", "mic-2");
    t.engine.devices = {
      ...t.engine.devices,
      audioInputs: [
        { deviceId: "default", label: "Default" },
        ...t.engine.devices.audioInputs.filter((d) => d.deviceId !== "mic-2"),
      ],
    };
    await act(async () => call.devicesChanged());
    await vi.waitFor(() => expect($("[data-device-notice]")?.getAttribute("data-device-notice")).toBe("audioinput:unplugged"));
    expect(call.switches.at(-1)).toEqual({ kind: "audioinput", deviceId: "default" });
    expect($("[data-device-notice]")?.textContent).toBe("Your microphone was disconnected. Using the default microphone.");
    expect(options("audioinput")).toEqual(["Default", "Built-in microphone"]);
    expect(t.calls.view().kind).toBe("in-call");
  });

  // @ac 075/AC-005
  // @ac 075/AC-008
  it("keeps the call and the device in use when the browser blocks or cannot open the new one, and reports no device names", async () => {
    const t = await mounted();
    const call = await join(t);
    await press('[data-action="devices"]');
    call.failNextSwitch("videoinput", new MediaPermissionError("denied"));
    await pick("videoinput", "cam-2");
    expect($("[data-device-notice]")?.textContent).toBe(
      "Your browser is blocking the camera. Allow it in the site settings (the icon beside the address), then choose it again.",
    );
    expect(selected("videoinput")).toBe("cam-1");
    call.failNextSwitch("audioinput", new MediaPermissionError("no-device"));
    await pick("audioinput", "mic-2");
    expect($("[data-device-notice]")?.textContent).toBe(
      "That microphone could not be opened (another app may be using it). Still using the one before.",
    );
    expect(selected("audioinput")).toBe("mic-1");
    expect(t.calls.view().kind).toBe("in-call");
    const reported = t.fake.calls.report.filter((r) => r.name.startsWith("av.") && JSON.stringify(r).includes("device"));
    expect(reported.map((r) => r.data)).toEqual([{ kind: "device_videoinput_denied" }, { kind: "device_audioinput_failed" }]);
    expect(JSON.stringify(t.fake.calls.report)).not.toMatch(/cam-2|mic-2|USB camera|Headset/);
  });

  // @ac 075/AC-006
  it("names devices by number while the browser gives no names", async () => {
    const engine = createFakeEngine({ canChooseSpeaker: true });
    engine.devices = {
      audioInputs: [
        { deviceId: "a", label: "" },
        { deviceId: "b", label: "" },
      ],
      videoInputs: [{ deviceId: "c", label: "" }],
      audioOutputs: [{ deviceId: "d", label: "" }],
    };
    const t = await mounted({ engine });
    await join(t);
    await press('[data-action="devices"]');
    expect(options("audioinput")).toEqual(["Microphone 1", "Microphone 2"]);
    expect(options("videoinput")).toEqual(["Camera 1"]);
    expect(options("audiooutput")).toEqual(["Speaker 1"]);
  });

  // @ac 075/AC-007
  it("works by keyboard: focus goes to the first chooser, Escape closes the panel and returns to the button, in Hebrew", async () => {
    const t = await mounted({ lang: "hebrew" });
    await join(t);
    expect($('[data-action="devices"]')?.getAttribute("title")).toBe("התקנים");
    const button = $<HTMLButtonElement>('[data-action="devices"]')!;
    await act(async () => button.click());
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("data-device-kind")).toBe("audioinput"));
    expect([...document.querySelectorAll("[data-device-panel] label > span")].map((s) => s.textContent)).toEqual([
      "מיקרופון לשימוש",
      "מצלמה לשימוש",
      "רמקול לשימוש",
    ]);
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect($("[data-device-panel]")).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    // Escape closed the panel only: the call window did not fold to the pill
    expect($('[data-call-window][data-size="pill"]')).toBeNull();
  });
});
