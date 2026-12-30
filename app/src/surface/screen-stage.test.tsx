// @vitest-environment jsdom
// Spec 101: anyone in a call can enlarge a shared screen. The persistent mount runs the real call panel; the fake media engine
// plays LiveKit (a remote sharer, the viewer's own share). jsdom has no modal dialogs, so `showModal` and `close` are stood in
// for with what browsers do (Chromium covers the real ones in e2e/screen-share.spec.ts).
// @feature SESS-083 Enlarge a shared screen to the window or full screen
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
beforeEach(() => {
  // What a browser does for a modal dialog, enough for the panel's code paths.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  localStorage.clear();
  vi.restoreAllMocks();
});

async function inCall(lang?: "hebrew") {
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  relay.peer(ID, "5151", "Avi Owner");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  // Spec 115: this person left the call and stayed in the room, so coming in does not join them and Join call is there.
  sessionStorage.setItem("social.roomCalls", JSON.stringify({ [ID]: { state: "left", mic: false, camera: false } }));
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

const TILE = '[data-participant-screen="u:5151"]';
const ENLARGE = `${TILE} button[data-action="enlarge-screen"]`;
const DIALOG = "dialog[data-screen-stage]";

const enlargeDana = async (t: Awaited<ReturnType<typeof inCall>>) => {
  await t.share(true);
  await vi.waitFor(() => expect(t.$(ENLARGE)).not.toBeNull());
  await t.press(ENLARGE);
  expect(t.$(DIALOG)).not.toBeNull();
};
const fold = async (t: Awaited<ReturnType<typeof inCall>>) => {
  await t.press('[data-action="call-window-menu"]');
  await t.press('[data-size-to="pill"]');
};

const FULL = `${DIALOG} button[data-action="screen-fullscreen"]`;
const doc = document as unknown as Record<string, unknown>;
const setFullscreenElement = (el: Element | null) =>
  Object.defineProperty(document, "fullscreenElement", { value: el, configurable: true });
const allow = (enabled: boolean) => {
  Object.defineProperty(document, "fullscreenEnabled", { value: enabled, configurable: true });
  teardown.push(() => {
    delete doc.fullscreenEnabled;
    delete doc.fullscreenElement;
    delete doc.exitFullscreen;
  });
};
const changed = (t: Awaited<ReturnType<typeof inCall>>, el: Element | null) =>
  act(async () => {
    setFullscreenElement(el);
    document.dispatchEvent(new Event("fullscreenchange"));
    void t;
  });

describe("enlarging a shared screen (spec 101)", () => {
  // @ac 101/AC-001
  it("a screen tile offers a real Enlarge button named for whose screen it is", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$(TILE)).not.toBeNull());
    const enlarge = t.$<HTMLButtonElement>(ENLARGE);
    expect(enlarge?.tagName).toBe("BUTTON");
    expect(enlarge?.getAttribute("aria-label")).toBe("Enlarge Dana Sharer's screen");
    // camera tiles have none
    expect(t.$('[data-participant="u:5151"] button[data-action="enlarge-screen"]')).toBeNull();
  });

  // @ac 101/AC-001
  it("the sharer can enlarge their own share", async () => {
    const t = await inCall();
    await t.press('[data-social-call="in-call"] [data-action="screen"]');
    await vi.waitFor(() => expect(t.$('[data-participant-screen="u:4242"]')).not.toBeNull());
    expect(t.$('[data-participant-screen="u:4242"] button[data-action="enlarge-screen"]')).not.toBeNull();
    await t.press('[data-participant-screen="u:4242"] button[data-action="enlarge-screen"]');
    expect(t.$(DIALOG)?.getAttribute("data-screen-stage")).toBe("u:4242");
    expect(t.call.attached.filter((a) => a.participantId === "u:4242" && a.source === "screen")).toHaveLength(2);
  });

  // @ac 101/AC-002
  it("Enlarge opens a modal dialog with the share, whose screen it is, Back to the call and the call's controls, focus inside", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$(ENLARGE)).not.toBeNull());
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    await t.press(ENLARGE);
    const dialog = t.$<HTMLDialogElement>(DIALOG);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(dialog?.hasAttribute("open")).toBe(true);
    expect(dialog?.getAttribute("aria-label")).toBe("Dana Sharer's screen");
    expect(dialog?.querySelector("h2")?.textContent).toBe("Dana Sharer's screen");
    expect(dialog?.querySelector('video[aria-label="Dana Sharer\'s screen"]')).not.toBeNull();
    // the same track on the tile and in the dialog
    expect(t.call.attached.filter((a) => a.participantId === "u:5151" && a.source === "screen")).toHaveLength(2);
    const inDialog = [...dialog!.querySelectorAll("button[data-action]")].map((b) => b.getAttribute("data-action"));
    expect(inDialog).toEqual(["screen-back", "move-faces", "hide-faces", "mic", "camera", "screen", "devices", "leave-call"]);
    expect(dialog?.contains(document.activeElement)).toBe(true);
  });

  // @ac 101/AC-005
  it("Escape closes the dialog and returns focus to the Enlarge button; the tile is still there", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$(ENLARGE)).not.toBeNull());
    const enlarge = t.$<HTMLButtonElement>(ENLARGE)!;
    await act(async () => {
      enlarge.focus();
      enlarge.click();
    });
    const dialog = t.$<HTMLDialogElement>(DIALOG)!;
    const cancel = new Event("cancel", { cancelable: true });
    await act(async () => void dialog.dispatchEvent(cancel));
    expect(t.$(DIALOG)).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(enlarge));
    expect(t.$(`${TILE} video`)).not.toBeNull();
    expect(t.call.attached.filter((a) => a.participantId === "u:5151" && a.source === "screen")).toHaveLength(1);
  });

  // @ac 101/AC-005
  it("Back to the call does the same", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$(ENLARGE)).not.toBeNull());
    const enlarge = t.$<HTMLButtonElement>(ENLARGE)!;
    await act(async () => {
      enlarge.focus();
      enlarge.click();
    });
    await t.press(`${DIALOG} [data-action="screen-back"]`);
    expect(t.$(DIALOG)).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(enlarge));
  });

  // @ac 101/AC-009
  it("a new share stays a tile until a viewer enlarges it, and enlarging sends nothing", async () => {
    const t = await inCall();
    await t.share(true);
    await vi.waitFor(() => expect(t.$(TILE)).not.toBeNull());
    expect(t.$(DIALOG)).toBeNull();
    const before = { visible: t.call.visible, screen: t.call.calls.screen.length };
    await t.press(ENLARGE);
    expect(t.$(DIALOG)).not.toBeNull();
    expect(t.call.visible).toEqual(before.visible);
    expect(t.call.calls.screen).toHaveLength(before.screen);
  });

  // @ac 101/AC-007
  it("keeps receiving the share when the call window is folded to the pill", async () => {
    const t = await inCall();
    await enlargeDana(t);
    expect(t.call.visible).toEqual(["u:5151"]);
    await fold(t);
    expect(t.$("[data-call-pill]")).not.toBeNull();
    expect(t.$(DIALOG)).not.toBeNull();
    expect(t.call.visible).toEqual(["u:5151"]);
  });

  // @ac 101/AC-008
  it("receives video for no one once the dialog is closed over the pill", async () => {
    const t = await inCall();
    await enlargeDana(t);
    await fold(t);
    // video is coming for the dialog while it is open, and stops when it closes
    expect(t.call.visible).toEqual(["u:5151"]);
    await t.press(`${DIALOG} [data-action="screen-back"]`);
    expect(t.$(DIALOG)).toBeNull();
    expect(t.call.visible).toEqual([]);
  });

  describe.each([
    // she is still in the call after stopping, so her camera tile still asks for her video
    ["Dana stops sharing", (t: Awaited<ReturnType<typeof inCall>>) => t.share(false), ["u:5151"]],
    ["Dana leaves the call", (t: Awaited<ReturnType<typeof inCall>>) => act(async () => t.call.setRemote([])), []],
    ["the owner removes Dana", (t: Awaited<ReturnType<typeof inCall>>) => act(async () => t.call.setRemote([])), []],
  ])("AC-006: %s", (_name, end, stillVisible) => {
    // @ac 101/AC-006
    it("leaves fullscreen, closes the dialog and says so in a live region outside it", async () => {
      const t = await inCall();
      await enlargeDana(t);
      const exit = vi.fn(async () => {});
      Object.defineProperty(document, "fullscreenElement", { value: document.body, configurable: true });
      Object.defineProperty(document, "exitFullscreen", { value: exit, configurable: true });
      teardown.push(() => {
        delete (document as unknown as Record<string, unknown>).fullscreenElement;
        delete (document as unknown as Record<string, unknown>).exitFullscreen;
      });
      const region = t.$("[data-screen-announcement]");
      expect(region, "the live region is there before anything changes").not.toBeNull();
      expect(region?.getAttribute("aria-live")).toBe("polite");
      expect(region?.closest("dialog")).toBeNull();
      await end(t);
      expect(t.$(DIALOG)).toBeNull();
      expect(exit).toHaveBeenCalledTimes(1);
      expect(t.$("[data-screen-announcement]")?.textContent).toBe("Dana Sharer stopped sharing their screen");
      expect(t.call.visible).toEqual(stillVisible);
    });
  });

  // @ac 101/AC-006
  it("does not call exitFullscreen where the browser is not in fullscreen, and focus lands on the call window", async () => {
    const t = await inCall();
    expect(t.$("[data-social-call]")?.hasAttribute("tabindex"), "the call window is not a tab stop").toBe(false);
    await enlargeDana(t);
    const exit = vi.fn(async () => {});
    Object.defineProperty(document, "exitFullscreen", { value: exit, configurable: true });
    teardown.push(() => delete (document as unknown as Record<string, unknown>).exitFullscreen);
    await t.share(false);
    expect(t.$(DIALOG)).toBeNull();
    expect(exit).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.activeElement).toBe(t.$("[data-social-call]")));
    const section = t.$("[data-social-call]")!;
    expect(section.getAttribute("tabindex")).toBe("-1");
    await act(async () => section.blur());
    expect(section.hasAttribute("tabindex")).toBe(false);
  });

  // @ac 101/AC-003
  it("Full screen asks the browser for fullscreen on the dialog's content, and the label follows the browser", async () => {
    allow(true);
    const request = vi.fn(async () => {});
    const exit = vi.fn(async () => {});
    Object.defineProperty(document, "exitFullscreen", { value: exit, configurable: true });
    const t = await inCall();
    await enlargeDana(t);
    expect(t.$(FULL)?.textContent).toBe("Full screen");
    const content = t.$(`${DIALOG} [data-screen-stage-content]`)!;
    content.requestFullscreen = request;
    await t.press(FULL);
    expect(request).toHaveBeenCalledTimes(1);
    await changed(t, content);
    expect(t.$(FULL)?.textContent).toBe("Exit full screen");
    await t.press(FULL);
    expect(exit).toHaveBeenCalledTimes(1);
    await changed(t, null);
    expect(t.$(DIALOG)).not.toBeNull();
    expect(t.$(FULL)?.textContent).toBe("Full screen");
  });

  // @ac 101/AC-003
  it("the browser's own Escape leaves fullscreen only, and a cancel in fullscreen does not close the dialog", async () => {
    allow(true);
    const t = await inCall();
    await enlargeDana(t);
    const content = t.$(`${DIALOG} [data-screen-stage-content]`)!;
    await changed(t, content);
    const dialog = t.$<HTMLDialogElement>(DIALOG)!;
    const cancel = new Event("cancel", { cancelable: true });
    await act(async () => void dialog.dispatchEvent(cancel));
    expect(cancel.defaultPrevented).toBe(true);
    expect(t.$(DIALOG)).not.toBeNull();
    await changed(t, null);
    expect(t.$(DIALOG)).not.toBeNull();
    expect(t.$(FULL)?.textContent).toBe("Full screen");
  });

  // @ac 101/AC-004
  it("has no Full screen button where the browser does not allow fullscreen, and Back and the controls still work", async () => {
    allow(false);
    const t = await inCall();
    await enlargeDana(t);
    expect(t.$(FULL)).toBeNull();
    expect(t.$(`${DIALOG} [data-action="mic"]`)).not.toBeNull();
    await t.press(`${DIALOG} [data-action="screen-back"]`);
    expect(t.$(DIALOG)).toBeNull();
    // the same page, once the browser allows it, offers the button
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
    await t.press(ENLARGE);
    expect(t.$(FULL)).not.toBeNull();
  });

  // @ac 101/AC-010
  it("names Full screen in Hebrew", async () => {
    allow(true);
    const t = await inCall("hebrew");
    await enlargeDana(t);
    expect(t.$(FULL)?.textContent).toBe("מסך מלא");
    await changed(t, t.$(`${DIALOG} [data-screen-stage-content]`));
    expect(t.$(FULL)?.textContent).toBe("יציאה ממסך מלא");
  });
  // @ac 101/AC-003
  it("says so in the dialog when the browser refuses fullscreen, and the dialog stays usable", async () => {
    allow(true);
    const t = await inCall();
    await enlargeDana(t);
    expect(t.$(FULL)).not.toBeNull();
    const content = t.$(`${DIALOG} [data-screen-stage-content]`)!;
    content.requestFullscreen = vi.fn(async () => {
      throw new Error("denied");
    });
    await t.press(FULL);
    await vi.waitFor(() =>
      expect(t.$(`${DIALOG} [data-screen-stage-notice]`)?.textContent).toBe("Full screen is not available right now"),
    );
    expect(t.$(`${DIALOG} [data-screen-stage-notice]`)?.getAttribute("role")).toBe("status");
    expect(t.$(DIALOG)).not.toBeNull();
    expect(t.$(FULL)?.textContent).toBe("Full screen");
  });

  // @ac 101/AC-010
  it("labels the new controls in Hebrew and lays the dialog out right to left", async () => {
    const t = await inCall("hebrew");
    await t.share(true);
    await vi.waitFor(() => expect(t.$(ENLARGE)).not.toBeNull());
    expect(t.$(ENLARGE)?.getAttribute("aria-label")).toBe("הגדלת המסך של Dana Sharer");
    await t.press(ENLARGE);
    const dialog = t.$(DIALOG);
    expect(dialog?.getAttribute("dir")).toBe("rtl");
    expect(dialog?.querySelector('[data-action="screen-back"]')?.textContent).toBe("חזרה לשיחה");
  });
});
