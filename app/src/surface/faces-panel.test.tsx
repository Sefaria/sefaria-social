// @vitest-environment jsdom
// Spec 110: the faces float over an enlarged shared screen, can be hidden to a pill and moved to any corner. The persistent
// mount runs the real call panel on the fake media engine, as in screen-stage.test.tsx. jsdom has no modal dialogs, fullscreen
// or layout: `showModal`, `close` and the fullscreen element are stood in for, the boxes a drag needs are stubbed, and where the
// panel really sits is a browser's to show (e2e/screen-share.spec.ts).
// @feature SESS-086 The faces stay in view over an enlarged shared screen, and can be tucked away
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { callControllerFor } from "~/features/av/call-controller";
import { createFakeEngine, type FakeCall } from "~/features/av/test-media";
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
  sessionStorage.clear();
  vi.restoreAllMocks();
});

type Person = Parameters<FakeCall["setRemote"]>[0][number];
const person = (id: string, name: string, over: Partial<Person> = {}): Person => ({
  id,
  name,
  mic: true,
  camera: false,
  screen: false,
  speaking: false,
  ...over,
});
const dana = (over: Partial<Person> = {}) => person("u:5151", "Dana Levi", { camera: true, screen: true, ...over });
const ruth = (over: Partial<Person> = {}) => person("u:6161", "Ruth Bar", { speaking: true, ...over });
const VIEWER = "u:4242";

/** The first render of a file can take over the default second on a busy machine; what is awaited is unchanged. */
const LOADED = { timeout: 5000 };

const DIALOG = "dialog[data-screen-stage]";
const FACES = `${DIALOG} [data-faces-panel]`;
const HIDE = `${FACES} button[data-action="hide-faces"]`;
const SHOW = `${FACES} button[data-action="show-faces"]`;
const HANDLE = `${FACES} button[data-action="move-faces"]`;
const MENU = `${FACES} [role="menu"]`;
const STATUS = `${DIALOG} [data-faces-status]`;
const BACK = `${DIALOG} [data-action="screen-back"]`;
const ENLARGE = '[data-participant-screen="u:5151"] button[data-action="enlarge-screen"]';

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
  const join = async () => {
    await vi.waitFor(() => expect($('[data-action="join-call"]')).not.toBeNull(), LOADED);
    await press('[data-action="join-call"]');
    await vi.waitFor(() => expect($('[data-action="join-now"]')).not.toBeNull(), LOADED);
    await press('[data-action="join-now"]');
    await vi.waitFor(() => expect($('[data-social-call="in-call"]')).not.toBeNull(), LOADED);
  };
  const remote = (...people: Person[]) => act(async () => engine.last().setRemote(people));
  /** Dana shares her screen, the others are in the call, and the viewer enlarges it. */
  const enlarge = async (...others: Person[]) => {
    await remote(dana(), ...others);
    await press(ENLARGE);
    expect($(DIALOG)).not.toBeNull();
  };
  const ids = (sel: string, attr: string) => [...document.querySelectorAll(sel)].map((el) => el.getAttribute(attr));
  const faces = () => ids(`${FACES} [data-participant]`, "data-participant");
  await join();
  return { $, press, join, remote, enlarge, ids, faces, call: () => engine.last() };
}

/** The browser reports this element (or none) as fullscreen. */
const fullscreen = (el: Element | null) =>
  act(async () => {
    Object.defineProperty(document, "fullscreenElement", { value: el, configurable: true });
    document.dispatchEvent(new Event("fullscreenchange"));
  });

/** The share's row of a 1280x800 window, and a panel of 264x240 in its corner: what a browser would measure. */
const ROW = { left: 12, top: 60, width: 1256, height: 660 };
const PANEL = { width: 264, height: 240 };
function layout() {
  const boxOf = (el: Element) => {
    if (el.matches("[data-screen-stage-share]")) return ROW;
    if (!el.matches("[data-faces-panel]")) return { left: 0, top: 0, width: 0, height: 0 };
    const [v, side] = el.getAttribute("data-corner")!.split("-");
    const onLeft = (side === "start") === (el.closest("dialog")!.getAttribute("dir") === "ltr");
    return {
      left: onLeft ? ROW.left + 8 : ROW.left + ROW.width - 8 - PANEL.width,
      top: v === "top" ? ROW.top + 8 : ROW.top + ROW.height - 8 - PANEL.height,
      ...PANEL,
    };
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const b = boxOf(this);
    return new DOMRect(b.left, b.top, b.width, b.height);
  });
}

const HANDLE_AT = { x: 1100, y: 80 };
const pointer = (el: Element, type: string, x: number, y: number) =>
  act(async () => {
    el.dispatchEvent(
      new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y }),
    );
  });
/** What a browser sends after the button is let go, with the mouse's click count. */
const mouseClick = (el: Element) =>
  act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })));
/** Press the handle at `from`, move by (dx, dy) in two steps, and let go; the browser's click follows. */
async function drag(el: Element, dx: number, dy: number, from = HANDLE_AT) {
  await pointer(el, "pointerdown", from.x, from.y);
  await pointer(el, "pointermove", from.x + dx / 2, from.y + dy / 2);
  await pointer(el, "pointermove", from.x + dx, from.y + dy);
  await pointer(el, "pointerup", from.x + dx, from.y + dy);
  await mouseClick(el);
}
/** A key on whatever has the focus; true when the panel kept it from the browser. */
const key = async (name: string) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  await act(async () => void document.activeElement!.dispatchEvent(event));
  return event.defaultPrevented;
};

describe("the faces over an enlarged screen (spec 110)", () => {
  // @ac 110/AC-001
  it("shows the call's faces at the top inline-end corner, in the window's order, named, with muted marks and the speaking ring", async () => {
    const t = await inCall();
    await t.enlarge(ruth({ mic: false }));
    const panel = t.$(FACES);
    expect(panel?.getAttribute("data-corner")).toBe("top-end");
    expect(panel?.getAttribute("role")).toBe("group");
    expect(panel?.getAttribute("aria-label")).toBe("Faces");
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:6161"]);
    const names = [...panel!.querySelectorAll("[data-participant] bdi")].map((el) => el.textContent);
    expect(names).toEqual(["Test Learner", "Dana Levi", "Ruth Bar"]);
    expect(t.ids(`${FACES} [data-participant]`, "data-speaking")).toEqual(["false", "false", "true"]);
    expect(t.$(`${FACES} [data-participant="u:6161"]`)?.textContent).toContain("muted");
    expect(t.$(`${FACES} [data-participant="u:5151"]`)?.textContent).not.toContain("muted");
    // Dana's camera is on; Ruth's is off, so her initials show
    expect(t.$(`${FACES} [data-participant="u:5151"] video`)?.getAttribute("aria-label")).toBe("Dana Levi");
    expect(t.$(`${FACES} [data-participant="u:6161"] [data-initials]`)?.textContent).toBe("RB");
  });

  // @ac 110/AC-001
  it("follows the call: a newcomer joins the faces, and someone who leaves goes", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    await t.remote(dana(), ruth(), person("u:7171", "Eli"));
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:6161", "u:7171"]);
    await t.remote(dana(), person("u:7171", "Eli"));
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:7171"]);
  });

  // @ac 110/AC-002
  it("is inside the element that goes full screen, and stays there in full screen and after it", async () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
    teardown.push(() => {
      const doc = document as unknown as Record<string, unknown>;
      delete doc.fullscreenEnabled;
      delete doc.fullscreenElement;
    });
    const t = await inCall();
    await t.enlarge(ruth());
    const content = t.$(`${DIALOG} [data-screen-stage-content]`)!;
    const request = vi.fn(async () => {});
    content.requestFullscreen = request;
    await t.press(`${DIALOG} [data-action="screen-fullscreen"]`);
    expect(request).toHaveBeenCalledTimes(1);
    await fullscreen(content);
    expect(t.$(`${DIALOG} [data-action="screen-fullscreen"]`)?.textContent).toBe("Exit full screen");
    expect(t.$(FACES)?.closest("[data-screen-stage-content]")).toBe(content);
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:6161"]);
    await fullscreen(null);
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:6161"]);
  });

  // @ac 110/AC-003
  it("shows four faces and counts the rest, with no tile of the enlarged screen", async () => {
    const t = await inCall();
    await t.enlarge(ruth(), person("u:7171", "Eli"), person("u:8181", "Noa"), person("u:9191", "Tal"));
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:6161", "u:7171"]);
    expect(t.$(`${FACES} [data-more-participants]`)?.textContent).toBe("+2");
    expect(t.ids(`${FACES} [data-participant-screen]`, "data-participant-screen")).toEqual([]);
  });

  // @ac 110/AC-004
  it("Hide faces leaves a pill of avatars with Show faces, which brings the tiles back; focus follows", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    expect(t.$(HIDE)?.textContent).toBe("Hide faces");
    await t.press(HIDE);
    expect(t.faces()).toEqual([]);
    expect(t.ids(`${FACES} [data-pill-participant]`, "data-pill-participant")).toEqual([VIEWER, "u:5151", "u:6161"]);
    expect(t.ids(`${FACES} [data-pill-participant]`, "data-speaking")).toEqual(["false", "false", "true"]);
    expect(t.$(HIDE)).toBeNull();
    expect(t.$(SHOW)?.textContent).toBe("Show faces");
    expect(document.activeElement).toBe(t.$(SHOW));
    await t.press(SHOW);
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:6161"]);
    expect(t.ids(`${FACES} [data-pill-participant]`, "data-pill-participant")).toEqual([]);
    expect(document.activeElement).toBe(t.$(HIDE));
  });

  // @ac 110/AC-004
  it("remembers hidden faces when the screen is enlarged again, writes nothing to the browser, and leaves focus on Back", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    const stored = JSON.stringify({ ...localStorage });
    await t.press(HIDE);
    await t.press(BACK);
    expect(t.$(DIALOG)).toBeNull();
    await t.press(ENLARGE);
    expect(t.ids(`${FACES} [data-pill-participant]`, "data-pill-participant")).toEqual([VIEWER, "u:5151", "u:6161"]);
    expect(t.faces()).toEqual([]);
    expect(document.activeElement).toBe(t.$(BACK));
    expect(JSON.stringify({ ...localStorage })).toBe(stored);
  });

  // @ac 110/AC-004
  it("keeps the faces hidden through a reconnect of the same call", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    await t.press(HIDE);
    await act(async () => t.call().drop("reconnecting"));
    expect(t.$(DIALOG)).toBeNull();
    expect(t.$('[data-social-call="reconnecting"]')).not.toBeNull();
    await act(async () => t.call().drop("connected"));
    await t.press(ENLARGE);
    expect(t.$(SHOW)?.textContent).toBe("Show faces");
    expect(t.faces()).toEqual([]);
  });

  // @ac 110/AC-004
  it("starts the next call with the faces shown", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    await t.press(HIDE);
    await t.press(`${DIALOG} [data-action="leave-call"]`);
    await vi.waitFor(() => expect(t.$("[data-social-call]")).toBeNull());
    await t.join();
    await t.enlarge(ruth());
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:6161"]);
  });

  // @ac 110/AC-004
  it("starts a call joined again after the last one ended with the faces shown", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    await t.press(HIDE);
    // removed by the owner: the call window stays, saying so, and the viewer joins again from the room
    await act(async () => t.call().drop("disconnected", "removed"));
    expect(t.$('[data-social-call="ended"]')).not.toBeNull();
    await t.join();
    await t.enlarge(ruth());
    expect(t.faces()).toEqual([VIEWER, "u:5151", "u:6161"]);
  });

  // @ac 110/AC-006
  it("receives video for the faces while they show, and only the enlarged screen's once they are hidden", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    // the folded window asks for no video, so what is left is the dialog's
    await t.press('[data-action="call-window-menu"]');
    await t.press('[data-size-to="pill"]');
    expect([...t.call().visible].sort()).toEqual(["u:5151", "u:6161"]);
    await t.press(HIDE);
    expect(t.call().visible).toEqual(["u:5151"]);
    await t.press(SHOW);
    expect([...t.call().visible].sort()).toEqual(["u:5151", "u:6161"]);
    await t.press(BACK);
    expect(t.call().visible).toEqual([]);
  });

  // @ac 110/AC-005
  it("follows the handle while it is dragged and snaps to the nearest corner on release, without opening the menu", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    expect(t.$(HANDLE)?.getAttribute("aria-label")).toBe("Move the faces");
    layout();
    const handle = t.$(HANDLE)!;
    const panel = t.$(FACES)!;
    await pointer(handle, "pointerdown", HANDLE_AT.x, HANDLE_AT.y);
    await pointer(handle, "pointermove", HANDLE_AT.x - 300, HANDLE_AT.y + 100);
    expect(panel.style.transform).toBe("translate(-300px, 100px)");
    // the pointer leaves the share's row: the panel stops at its edge
    await pointer(handle, "pointermove", HANDLE_AT.x - 5000, HANDLE_AT.y + 5000);
    expect(panel.style.transform).toBe("translate(-984px, 412px)");
    await pointer(handle, "pointermove", HANDLE_AT.x - 700, HANDLE_AT.y + 300);
    await pointer(handle, "pointerup", HANDLE_AT.x - 700, HANDLE_AT.y + 300);
    await mouseClick(handle);
    expect(panel.getAttribute("data-corner")).toBe("bottom-start");
    expect(panel.style.transform).toBe("");
    expect(t.$(MENU)).toBeNull();
    expect(t.$(STATUS)?.textContent).toBe("Faces moved: bottom left");
    expect(t.$(STATUS)?.getAttribute("aria-live")).toBe("polite");
  });

  // @ac 110/AC-005
  it("puts the panel back when the browser takes the drag away", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    expect(t.$(HANDLE)?.tagName).toBe("BUTTON");
    layout();
    const handle = t.$(HANDLE)!;
    await pointer(handle, "pointerdown", HANDLE_AT.x, HANDLE_AT.y);
    await pointer(handle, "pointermove", HANDLE_AT.x - 700, HANDLE_AT.y + 300);
    await pointer(handle, "pointercancel", HANDLE_AT.x - 700, HANDLE_AT.y + 300);
    expect(t.$(FACES)?.style.transform).toBe("");
    // the drag is over: a later move of the pointer moves nothing
    await pointer(handle, "pointermove", HANDLE_AT.x - 800, HANDLE_AT.y + 300);
    expect(t.$(FACES)?.style.transform).toBe("");
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("top-end");
    expect(t.$(STATUS)?.textContent).toBe("");
  });

  // @ac 110/AC-005
  it("ends the drag when the faces are hidden during it, and can be dragged again once they show", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    expect(t.$(HANDLE)?.tagName).toBe("BUTTON");
    layout();
    await pointer(t.$(HANDLE)!, "pointerdown", HANDLE_AT.x, HANDLE_AT.y);
    await pointer(t.$(HANDLE)!, "pointermove", HANDLE_AT.x - 700, HANDLE_AT.y + 300);
    // from the keyboard, or with a second finger
    await t.press(HIDE);
    expect(t.$(FACES)?.style.transform).toBe("");
    await t.press(SHOW);
    await drag(t.$(HANDLE)!, -700, 300);
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("bottom-start");
  });

  // @ac 110/AC-005
  it("a press without a drag opens a menu of the four corners; choosing one moves the panel and returns to the handle", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    expect(t.$(HANDLE)?.getAttribute("aria-haspopup")).toBe("menu");
    expect(t.$(HANDLE)?.getAttribute("aria-expanded")).toBe("false");
    layout();
    const handle = t.$(HANDLE)!;
    // a hand that shakes by a pixel is still a press
    await drag(handle, 1, 1);
    expect(handle.getAttribute("aria-expanded")).toBe("true");
    const items = [...document.querySelectorAll<HTMLElement>(`${MENU} [role="menuitem"]`)];
    expect(items.map((el) => el.textContent)).toEqual([
      "Move to top left",
      "Move to top right",
      "Move to bottom left",
      "Move to bottom right",
    ]);
    expect(document.activeElement).toBe(items[0]);
    await t.press(`${MENU} [data-move-to="bottom-right"]`);
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("bottom-end");
    expect(t.$(MENU)).toBeNull();
    expect(document.activeElement).toBe(handle);
    expect(t.$(STATUS)?.textContent).toBe("Faces moved: bottom right");
    // pressing the handle again opens it, and once more closes it
    await drag(handle, 0, 0);
    expect(t.$(MENU)).not.toBeNull();
    await drag(handle, 0, 0);
    expect(t.$(MENU)).toBeNull();
    // the focus was in the menu; not every browser gives it to a pressed button (Safari does not)
    expect(document.activeElement).toBe(handle);
    // a drag closes an open menu too
    await drag(handle, 0, 0);
    await drag(handle, -700, 0);
    expect(t.$(MENU)).toBeNull();
    expect(document.activeElement).toBe(handle);
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("bottom-start");
  });

  // @ac 110/AC-005
  it("the menu works from the keyboard: arrows move, Escape closes the menu alone, Tab and a press elsewhere close it", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    expect(t.$(HANDLE)?.getAttribute("aria-expanded")).toBe("false");
    const at = () => document.activeElement?.getAttribute("data-move-to");
    // Enter and Space on a button are a click with no pointer
    await t.press(HANDLE);
    expect(at()).toBe("top-left");
    const visited: (string | null | undefined)[] = [];
    for (const k of ["ArrowDown", "ArrowDown", "ArrowUp", "End", "ArrowDown", "ArrowUp", "Home"]) {
      expect(await key(k), `${k} does not scroll`).toBe(true);
      visited.push(at());
    }
    expect(visited).toEqual(["top-right", "bottom-left", "top-right", "bottom-right", "top-left", "bottom-right", "top-left"]);
    // the browser closes a dialog on an Escape nobody claimed
    expect(await key("Escape")).toBe(true);
    expect(t.$(MENU)).toBeNull();
    expect(t.$(DIALOG)?.hasAttribute("open")).toBe(true);
    expect(document.activeElement).toBe(t.$(HANDLE));
    // with the menu closed, Escape is the dialog's again
    expect(await key("Escape")).toBe(false);
    await t.press(HANDLE);
    // Tab goes on from the handle, as the browser moves the focus itself
    expect(await key("Tab")).toBe(false);
    expect(t.$(MENU)).toBeNull();
    expect(document.activeElement).toBe(t.$(HANDLE));
    await t.press(HANDLE);
    await pointer(t.$(`${DIALOG} h2`)!, "pointerdown", 100, 20);
    expect(t.$(MENU)).toBeNull();
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("top-end");
  });

  // @ac 110/AC-005
  it("in Hebrew the panel goes where it is dropped, and to the corner whose name was chosen", async () => {
    const t = await inCall("hebrew");
    await t.enlarge(ruth());
    expect(t.$(HANDLE)?.getAttribute("aria-label")).toBe("הזזת הפנים");
    layout();
    // it starts at the top left; dropped at the bottom right, that is the inline start
    await drag(t.$(HANDLE)!, 800, 380, { x: 200, y: 80 });
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("bottom-start");
    expect(t.$(STATUS)?.textContent).toBe("הפנים הועברו: למטה מימין");
    await t.press(HANDLE);
    const items = [...document.querySelectorAll(`${MENU} [role="menuitem"]`)].map((el) => el.textContent);
    expect(items).toEqual(["העברה למעלה משמאל", "העברה למעלה מימין", "העברה למטה משמאל", "העברה למטה מימין"]);
    await t.press(`${MENU} [data-move-to="bottom-left"]`);
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("bottom-end");
    expect(t.$(STATUS)?.textContent).toBe("הפנים הועברו: למטה משמאל");
  });

  // @ac 110/AC-005
  it("keeps its corner as a pill, and when the screen is enlarged again", async () => {
    const t = await inCall();
    await t.enlarge(ruth());
    await t.press(HANDLE);
    await t.press(`${MENU} [data-move-to="top-left"]`);
    await t.press(HIDE);
    expect(t.$(HANDLE)).toBeNull();
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("top-start");
    await t.press(BACK);
    await t.press(ENLARGE);
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("top-start");
    await t.press(SHOW);
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("top-start");
  });

  // @ac 110/AC-007
  it("leaves the call window at its size, corner and saved place, whatever is done to the panel", async () => {
    const t = await inCall();
    await t.press('[data-action="call-window-menu"]');
    await t.press('[data-size-to="medium"]');
    await t.press('[data-action="call-window-menu"]');
    await t.press('[data-call-window] [data-move-to="bottom-right"]');
    const callWindow = () => {
      const el = t.$("[data-call-window]")!;
      return {
        size: el.getAttribute("data-size"),
        corner: el.getAttribute("data-corner"),
        style: el.getAttribute("style"),
        stored: JSON.stringify({ ...localStorage }),
      };
    };
    const before = callWindow();
    expect(before).toMatchObject({ size: "medium", corner: "bottom-end" });
    expect(before.stored).toContain("bottom-end");
    await t.enlarge(ruth());
    expect(t.$(HANDLE)?.getAttribute("data-action")).toBe("move-faces");
    const write = vi.spyOn(Storage.prototype, "setItem");
    layout();
    await drag(t.$(HANDLE)!, -700, 0);
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("top-start");
    await t.press(HANDLE);
    await key("Escape");
    await t.press(HANDLE);
    await t.press(`${MENU} [data-move-to="bottom-left"]`);
    await t.press(HIDE);
    expect(callWindow()).toEqual(before);
    await t.press(BACK);
    expect(callWindow()).toEqual(before);
    expect(write).not.toHaveBeenCalled();
  });

  // @ac 110/AC-008
  it("in Hebrew the handle and Hide faces follow Back in the dialog's focus order, named in Hebrew, the panel at the inline end", async () => {
    const t = await inCall("hebrew");
    await t.enlarge(ruth());
    const stops = [...document.querySelectorAll<HTMLElement>(`${DIALOG} button`)].filter((el) => el.tabIndex === 0);
    expect(stops.slice(0, 3).map((el) => el.dataset.action)).toEqual(["screen-back", "move-faces", "hide-faces"]);
    expect(t.$(HANDLE)?.getAttribute("aria-label")).toBe("הזזת הפנים");
    expect(t.$(HIDE)?.textContent).toBe("הסתרת הפנים");
    expect(t.$(DIALOG)?.getAttribute("dir")).toBe("rtl");
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("top-end");
    await t.press(HANDLE);
    expect(t.$(MENU)?.getAttribute("aria-label")).toBe("הזזת הפנים");
    // in a short dialog the faces scroll, and browsers make what scrolls a stop of its own: it has a name too
    expect(t.$(`${FACES} [data-faces-tiles]`)?.getAttribute("aria-label")).toBe("פנים");
  });

  it("names the panel and its buttons in Hebrew", async () => {
    const t = await inCall("hebrew");
    await t.enlarge(ruth());
    expect(t.$(DIALOG)?.getAttribute("dir")).toBe("rtl");
    expect(t.$(FACES)?.getAttribute("aria-label")).toBe("פנים");
    expect(t.$(FACES)?.getAttribute("data-corner")).toBe("top-end");
    expect(t.$(HIDE)?.textContent).toBe("הסתרת הפנים");
    await t.press(HIDE);
    expect(t.$(SHOW)?.textContent).toBe("הצגת הפנים");
  });
});
