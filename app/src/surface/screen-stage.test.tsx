// @vitest-environment jsdom
// Spec 074: anyone in a call can enlarge a shared screen. The persistent mount runs the real call panel; the fake media engine
// plays LiveKit (a remote sharer, the viewer's own share), the test relay runs the room. jsdom has no modal dialogs or
// fullscreen, so `showModal`, `close` and `requestFullscreen` are stood in for with what browsers do (Chromium covers the
// real ones in e2e/screen-share.spec.ts).
// @feature SESS-081 Anyone in a call can enlarge a shared screen to fill the window or the whole screen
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
const CTX = `ctx=social.room.${ID}`;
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
let fullscreen: Element | null = null;
beforeEach(() => {
  // What a browser does for a modal dialog and for fullscreen, enough for the panel's code paths.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
  Object.defineProperty(document, "fullscreenElement", { get: () => fullscreen, configurable: true });
  Element.prototype.requestFullscreen = async function (this: Element) {
    fullscreen = this as Element;
    document.dispatchEvent(new Event("fullscreenchange"));
  };
  document.exitFullscreen = async () => {
    fullscreen = null;
    document.dispatchEvent(new Event("fullscreenchange"));
  };
});
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  fullscreen = null;
  localStorage.clear(); // the call window remembers its size: one test's pill must not start the next
  vi.restoreAllMocks();
});

async function inCall(lang?: "hebrew") {
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  relay.peer(ID, "5151", "Avi Owner");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  const fake = createFakeHost({
    url: `/Genesis.1?${CTX}`,
    viewer: { id: 4242, name: "Test Learner" },
    ...(lang ? { ui: { interfaceLang: lang } } : {}),
  });
  const engine = createFakeEngine({ canShareScreen: true });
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
  const $ = <E extends Element = HTMLElement>(sel: string) => document.querySelector<E>(sel);
  const press = async (sel: string) => {
    const el = $(sel);
    expect(el, `${sel} is on the page`).not.toBeNull();
    await act(async () => (el as HTMLElement).click());
  };
  await vi.waitFor(() => expect($('[data-action="join-call"]')).not.toBeNull());
  await press('[data-action="join-call"]');
  await vi.waitFor(() => expect($('[data-action="join-now"]')).not.toBeNull());
  await press('[data-action="join-now"]');
  await vi.waitFor(() => expect($('[data-social-call="in-call"]')).not.toBeNull());
  const call = engine.last();
  const share = (on: boolean) =>
    act(async () =>
      call.setRemote([{ id: "u:5151", name: "Dana Sharer", mic: true, camera: false, screen: on, speaking: false }]),
    );
  return { $, press, call, calls, share };
}

describe("enlarging a shared screen (spec 074)", () => {
  // @ac 074/AC-001
  // @ac 074/AC-002
  // @ac 074/AC-004
  it("a screen tile offers Enlarge; it opens a modal dialog with the share, Back, Full screen and the call's controls; Escape returns to the tile", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$('[data-participant-screen="u:5151"]')).not.toBeNull());
    const enlarge = t.$<HTMLButtonElement>('[data-participant-screen="u:5151"] button[data-action="enlarge-screen"]');
    expect(enlarge?.getAttribute("aria-label")).toBe("Enlarge Dana Sharer's screen");

    await act(async () => {
      enlarge!.focus();
      enlarge!.click();
    });
    const dialog = t.$<HTMLDialogElement>("dialog[data-screen-stage]");
    expect(dialog?.getAttribute("data-screen-stage")).toBe("u:5151");
    expect(dialog?.hasAttribute("open")).toBe(true);
    expect(dialog?.getAttribute("aria-label")).toBe("Dana Sharer's screen");
    expect(dialog?.querySelector("h2")?.textContent).toBe("Dana Sharer's screen");
    expect(dialog?.querySelector('video[aria-label="Dana Sharer\'s screen"]')).not.toBeNull();
    expect(t.call.attached.filter((a) => a.participantId === "u:5151" && a.source === "screen")).toHaveLength(2);
    const inDialog = [...dialog!.querySelectorAll("button[data-action]")].map((b) => b.getAttribute("data-action"));
    expect(inDialog).toEqual(["screen-fullscreen", "screen-back", "mic", "camera", "screen", "leave-call"]);
    expect(document.activeElement?.getAttribute("data-action")).toBe("screen-back");

    // Escape is the dialog's cancel
    await act(async () => void dialog!.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(t.$("dialog[data-screen-stage]")).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(enlarge));
    expect(t.$('[data-participant-screen="u:5151"] video')).not.toBeNull();
    expect(t.call.attached.filter((a) => a.participantId === "u:5151" && a.source === "screen")).toHaveLength(1);

    // Back to the call does the same
    await t.press('[data-participant-screen="u:5151"] button[data-action="enlarge-screen"]');
    await t.press('dialog[data-screen-stage] [data-action="screen-back"]');
    expect(t.$("dialog[data-screen-stage]")).toBeNull();
  });

  // @ac 074/AC-001
  it("the sharer can enlarge their own screen", async () => {
    const t = await inCall();
    await t.press('[data-social-call="in-call"] [data-action="screen"]');
    await vi.waitFor(() => expect(t.$('[data-participant-screen="u:4242"]')).not.toBeNull());
    await t.press('[data-participant-screen="u:4242"] button[data-action="enlarge-screen"]');
    expect(t.$("dialog[data-screen-stage]")?.getAttribute("data-screen-stage")).toBe("u:4242");
    expect(t.call.attached.filter((a) => a.participantId === "u:4242" && a.source === "screen")).toHaveLength(2);
  });

  // @ac 074/AC-003
  it("Full screen puts the dialog's content in fullscreen and Exit full screen leaves it, the dialog staying open", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$('[data-action="enlarge-screen"]')).not.toBeNull());
    await t.press('[data-action="enlarge-screen"]');
    const button = () => t.$('dialog[data-screen-stage] [data-action="screen-fullscreen"]');
    expect(button()?.textContent).toBe("Full screen");
    await t.press('dialog[data-screen-stage] [data-action="screen-fullscreen"]');
    expect(fullscreen).toBe(t.$("dialog[data-screen-stage] > div"));
    expect(button()?.textContent).toBe("Exit full screen");
    expect(button()?.getAttribute("aria-pressed")).toBe("true");
    await t.press('dialog[data-screen-stage] [data-action="screen-fullscreen"]');
    expect(fullscreen).toBeNull();
    expect(button()?.textContent).toBe("Full screen");
    expect(t.$("dialog[data-screen-stage]")?.hasAttribute("open")).toBe(true);
  });

  // @ac 074/AC-005
  it("closes, leaving fullscreen, and says so when the sharer stops sharing", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$('[data-action="enlarge-screen"]')).not.toBeNull());
    await t.press('[data-action="enlarge-screen"]');
    await t.press('dialog[data-screen-stage] [data-action="screen-fullscreen"]');
    expect(fullscreen).not.toBeNull();
    await t.share(false);
    await vi.waitFor(() => expect(t.$("dialog[data-screen-stage]")).toBeNull());
    expect(fullscreen).toBeNull();
    expect(t.$("[data-screen-stage-status]")?.textContent).toBe("Dana Sharer stopped sharing their screen");
    expect(t.$('[data-participant-screen="u:5151"]')).toBeNull();
  });

  // @ac 074/AC-006
  it("keeps receiving the sharer's video while enlarged, even with the window folded to the pill", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$('[data-action="enlarge-screen"]')).not.toBeNull());
    expect(t.call.visible).toEqual(["u:5151"]);
    await t.press('[data-action="enlarge-screen"]');
    // fold the floating window to the pill: no tiles, so the tiles ask for no video
    await act(async () => {
      t.$("[data-call-window]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await vi.waitFor(() => expect(t.$('[data-call-window][data-size="pill"]')).not.toBeNull());
    expect(t.$('[data-participant-screen="u:5151"]')).toBeNull();
    expect(t.call.visible).toEqual(["u:5151"]);
    expect(t.$("dialog[data-screen-stage] video")).not.toBeNull();
    await t.press('dialog[data-screen-stage] [data-action="screen-back"]');
    expect(t.call.visible).toEqual([]);
  });

  // @ac 074/AC-007
  it("labels every new control in Hebrew and lays the dialog out right to left", async () => {
    const t = await inCall("hebrew");
    await t.share(true);
    await vi.waitFor(() => expect(t.$('[data-action="enlarge-screen"]')).not.toBeNull());
    expect(t.$('[data-action="enlarge-screen"]')?.getAttribute("aria-label")).toBe("הגדלת המסך של Dana Sharer");
    await t.press('[data-action="enlarge-screen"]');
    const dialog = t.$("dialog[data-screen-stage]");
    expect(dialog?.getAttribute("dir")).toBe("rtl");
    expect(dialog?.querySelector('[data-action="screen-fullscreen"]')?.textContent).toBe("מסך מלא");
    expect(dialog?.querySelector('[data-action="screen-back"]')?.textContent).toBe("חזרה לשיחה");
  });
});
