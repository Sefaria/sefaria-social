// @vitest-environment jsdom
// The call's tiles on their own: photos and initials (spec 106), the click that follows a person (spec 048 AC-007), and the faces
// over an enlarged screen (spec 110). A fake controller stands in for the call: without media, except on the fake engine's call
// where the test reads which people's video is asked for.
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { click, render } from "~/features/session/test-surface";
import type { CallController } from "./call-controller";
import { CallWindowSize } from "./CallWindow";
import type { CallParticipant } from "./media";
import { Pill } from "./Pill";
import { ScreenStageContext } from "./screen-stage-context";
import { createFakeEngine } from "./test-media";
import { Tiles } from "./Tiles";
import { setStageVisible } from "./video-visibility";

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
});

const person = (id: string, name: string, local = false): CallParticipant => ({
  id,
  name,
  local,
  mic: true,
  camera: false,
  screen: false,
  speaking: false,
  picture: null,
});

const PHOTO = "https://storage.googleapis.com/img.sefaria.org/profile_pics/dana.png";

describe("a participant's photo on the call (spec 106)", () => {
  const controller = {
    media: () => null,
    role: () => "member",
    view: () => ({ kind: "call" }),
    subscribe: () => () => {},
  } as unknown as CallController;

  // @feature IDENT-108 A learner's Sefaria profile photo shows wherever Rooms shows them
  // @ac 106/AC-005
  it("draws a camera-off participant's photo on their tile and in the pill, and initials when they have none", async () => {
    const dana = { ...person("u:5151", "Dana Levi"), picture: PHOTO };
    const avi = person("u:6161", "Avi Cohen");
    const view = await render(createElement(Tiles, { controller, participants: [dana, avi] }));
    teardown.push(view.unmount);
    const tileImg = (id: string) => view.el.querySelector(`[data-participant="${id}"] img`);
    expect(tileImg("u:5151")?.getAttribute("src")).toBe(PHOTO);
    expect(tileImg("u:6161")).toBeNull();
    expect(view.el.querySelector('[data-participant="u:6161"] [data-initials]')?.textContent).toBe("AC");

    const pill = await render(createElement(Pill, { controller, participants: [dana, avi], mic: null, onExpand: () => {} }));
    teardown.push(pill.unmount);
    const pillImg = (id: string) => pill.el.querySelector(`[data-pill-participant="${id}"] img`);
    expect(pillImg("u:5151")?.getAttribute("src")).toBe(PHOTO);
    expect(pillImg("u:6161")).toBeNull();
    expect(pill.el.querySelector('[data-pill-participant="u:6161"]')?.textContent).toBe("AC");
  });

  // @feature IDENT-108 A learner's Sefaria profile photo shows wherever Rooms shows them
  // @ac 106/AC-005
  it("shows initials, not a photo, while the camera is on, and never draws a non-https address", async () => {
    const on = { ...person("u:5151", "Dana Levi"), picture: PHOTO, camera: true };
    const plain = { ...person("u:6161", "Avi Cohen"), picture: "http://example.org/a.png" };
    const off = { ...person("u:7171", "Noa Bar"), picture: PHOTO };
    const view = await render(createElement(Tiles, { controller, participants: [on, plain, off] }));
    teardown.push(view.unmount);
    expect(view.el.querySelector('[data-participant="u:7171"] img')?.getAttribute("src")).toBe(PHOTO);
    expect(view.el.querySelector('[data-participant="u:5151"] img')).toBeNull();
    expect(view.el.querySelector('[data-participant="u:6161"] img')).toBeNull();
  });

  // @feature IDENT-108 A learner's Sefaria profile photo shows wherever Rooms shows them
  // @ac 106/AC-007
  it("loads the photo lazily and without credentials, and drops it when it fails so the initials remain", async () => {
    const dana = { ...person("u:5151", "Dana Levi"), picture: PHOTO };
    const view = await render(createElement(Tiles, { controller, participants: [dana] }));
    teardown.push(view.unmount);
    const img = view.el.querySelector<HTMLImageElement>('[data-participant="u:5151"] img');
    expect(img?.getAttribute("alt")).toBe("");
    expect(img?.getAttribute("loading")).toBe("lazy");
    expect(img?.getAttribute("decoding")).toBe("async");
    expect(img?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(img?.hasAttribute("crossorigin")).toBe(false);
    const pill = await render(createElement(Pill, { controller, participants: [dana], mic: null, onExpand: () => {} }));
    teardown.push(pill.unmount);
    const pimg = pill.el.querySelector<HTMLImageElement>('[data-pill-participant="u:5151"] img');
    expect(pimg?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(pimg?.getAttribute("loading")).toBe("lazy");
    expect(pimg?.hasAttribute("crossorigin")).toBe(false);

    await act(async () => void img?.dispatchEvent(new Event("error")));
    expect(view.el.querySelector('[data-participant="u:5151"] img')).toBeNull();
    expect(view.el.querySelector('[data-participant="u:5151"] [data-initials]')?.textContent).toBe("DL");
  });
});

describe("call tiles (spec 048)", () => {
  // @feature SESS-072 Follow a person by clicking them; the leader takes followers along
  // @ac 048/AC-007
  it("follows the person whose tile is clicked, and offers no such click on the viewer's own tile", async () => {
    const controller = { media: () => null, role: () => "member" } as unknown as CallController;
    const onPick = vi.fn();
    const props = { controller, participants: [person("u:4242", "Me", true), person("u:5151", "Dana")], onPick };
    const view = await render(createElement(Tiles, props));
    teardown.push(view.unmount);
    const tile = (id: string) => view.el.querySelector(`[data-participant="${id}"] button[data-action=follow-tile]`);
    expect(tile("u:5151")?.getAttribute("aria-label")).toBe("Follow Dana");
    expect(tile("u:4242")).toBeNull();
    await click(tile("u:5151"));
    expect(onPick.mock.calls).toEqual([["u:5151"]]);
  });
});

describe("the tiles of the faces panel (spec 110)", () => {
  const me = person("u:4242", "Avi Cohen", true);
  const dana = { ...person("u:5151", "Dana Levi"), camera: true, screen: true };
  const ruth = { ...person("u:6161", "Ruth Bar"), camera: true, speaking: true };

  /** An owner's controller on a connected fake call, so everything a tile can offer the owner is on offer. */
  const onCall = async () => {
    const engine = createFakeEngine();
    await engine.connect({
      url: "wss://call.test",
      token: "test",
      mic: true,
      camera: true,
      audioDeviceId: null,
      videoDeviceId: null,
    });
    const media = engine.last();
    const controller = { media: () => media, role: () => "owner" } as unknown as CallController;
    return { controller, told: () => [...media.visible] };
  };

  // @feature SESS-086 The faces stay in view over an enlarged shared screen, and can be tucked away
  // @ac 110/AC-003
  it("draws four faces in the call window's order and counts the rest, whatever the window's size", async () => {
    const others = [person("u:7171", "Eli"), person("u:8181", "Noa"), person("u:9191", "Tal")];
    const participants = [dana, ruth, me, ...others];
    for (const size of ["large", "pill", "strip"] as const) {
      const { controller, told } = await onCall();
      const tiles = createElement(Tiles, { controller, participants, faces: true });
      const view = await render(createElement(CallWindowSize.Provider, { value: size }, tiles));
      teardown.push(view.unmount);
      const faces = [...view.el.querySelectorAll("[data-participant]")].map((el) => el.getAttribute("data-participant"));
      expect(faces, size).toEqual(["u:4242", "u:5151", "u:6161", "u:7171"]);
      expect(view.el.querySelector("[data-more-participants]")?.textContent, size).toBe("+2");
      expect(told(), size).toEqual(["u:5151", "u:6161", "u:7171"]);
    }
  });

  // @feature SESS-086 The faces stay in view over an enlarged shared screen, and can be tucked away
  // @ac 110/AC-003
  it("draws no tile of the shared screen, and none of the call window's controls on a face", async () => {
    const { controller } = await onCall();
    const tiles = createElement(Tiles, { controller, participants: [me, dana, ruth], faces: true, onPick: () => {} });
    const view = await render(createElement(ScreenStageContext.Provider, { value: { enlarge: () => {} } }, tiles));
    teardown.push(view.unmount);
    expect(view.el.querySelectorAll("[data-participant-screen]")).toHaveLength(0);
    expect([...view.el.querySelectorAll("button")].map((b) => b.dataset.action)).toEqual([]);
    expect(view.el.querySelector('[data-participant="u:5151"] video')?.getAttribute("aria-label")).toBe("Dana Levi");
    expect(view.el.querySelector('[data-participant="u:6161"]')?.getAttribute("data-speaking")).toBe("true");
  });

  // @feature SESS-086 The faces stay in view over an enlarged shared screen, and can be tucked away
  // @ac 110/AC-006
  it("receives video for the faces while they show, and only the window's tiles and the share's once they are gone", async () => {
    const { controller, told } = await onCall();
    const eli = person("u:7171", "Eli");
    const inWindow = await render(createElement(Tiles, { controller, participants: [me, eli] }));
    teardown.push(inWindow.unmount);
    const faces = await render(createElement(Tiles, { controller, participants: [me, ruth], faces: true }));
    teardown.push(faces.unmount);
    setStageVisible(controller.media()!, "u:5151");
    expect(told().sort()).toEqual(["u:5151", "u:6161", "u:7171"]);
    faces.unmount();
    expect(told().sort()).toEqual(["u:5151", "u:7171"]);
    inWindow.unmount();
    expect(told()).toEqual(["u:5151"]);
  });

  // @feature SESS-086 The faces stay in view over an enlarged shared screen, and can be tucked away
  // @ac 110/AC-006
  it("keeps the faces' video when the call window folds and draws no tiles", async () => {
    const { controller, told } = await onCall();
    const inWindow = await render(createElement(Tiles, { controller, participants: [me, dana, ruth] }));
    teardown.push(inWindow.unmount);
    const faces = await render(createElement(Tiles, { controller, participants: [me, dana, ruth], faces: true }));
    teardown.push(faces.unmount);
    inWindow.unmount();
    expect(told()).toEqual(["u:5151", "u:6161"]);
  });
});
