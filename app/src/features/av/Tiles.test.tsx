// @vitest-environment jsdom
// Spec 048 AC-007, the call's side: clicking another person's tile follows them in the room. The tiles are rendered with a
// fake call controller (no media), so only the click is under test.
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { click, render } from "~/features/session/test-surface";
import type { CallController } from "./call-controller";
import type { CallParticipant } from "./media";
import { Pill } from "./Pill";
import { Tiles } from "./Tiles";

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
