// @vitest-environment jsdom
// Spec 110: the faces float over an enlarged shared screen and can be hidden to a pill. The persistent mount runs the real call
// panel on the fake media engine, as in screen-stage.test.tsx. jsdom has no modal dialogs, fullscreen or layout: `showModal`,
// `close` and the fullscreen element are stood in for, and where the panel really sits is a browser's to show.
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
const BACK = `${DIALOG} [data-action="screen-back"]`;
const ENLARGE = '[data-participant-screen="u:5151"] button[data-action="enlarge-screen"]';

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
