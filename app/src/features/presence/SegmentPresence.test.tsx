// @vitest-environment jsdom
// Spec 068: circles beside the verses people in the room are reading. The follow bar is rendered with the fake host as the reader
// (its contract 1.3 reader.segments, over segments the test renders), the test relay as the relay and a fake rooms API. App
// modules load through import.meta.glob so that, on a base without them, the first assertion fails.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SurfaceHost } from "@sefaria-social/host-contract";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import type * as ControllerModule from "~/features/session/controller";
import type * as RelayModule from "~/features/session/test-relay";
import type * as SurfaceModule from "~/features/session/test-surface";
import type * as FollowBarModule from "~/features/session/FollowBar";
import type * as HostContextModule from "~/features/host/host-context";
import type * as RoomsApiModule from "~/features/api/rooms-api";
import type * as SegmentPresenceModule from "./SegmentPresence";

const mods = {
  presence: import.meta.glob<typeof SegmentPresenceModule>("./SegmentPresence.tsx"),
  controller: import.meta.glob<typeof ControllerModule>("../session/controller.ts"),
  relay: import.meta.glob<typeof RelayModule>("../session/test-relay.ts"),
  surface: import.meta.glob<typeof SurfaceModule>("../session/test-surface.tsx"),
  bar: import.meta.glob<typeof FollowBarModule>("../session/FollowBar.tsx"),
  host: import.meta.glob<typeof HostContextModule>("../host/host-context.tsx"),
  api: import.meta.glob<typeof RoomsApiModule>("../api/rooms-api.ts"),
};

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344bb";
const CTX = `ctx=social.room.${ID}`;
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  document.body.replaceChildren();
  sessionStorage.clear();
});

type Layer = ReturnType<NonNullable<SurfaceHost["reader"]["segments"]>["layer"]>;
type LayerOptions = Parameters<NonNullable<SurfaceHost["reader"]["segments"]>["layer"]>[1];

/** `atStart`: a reader with SurfaceHost 1.4's `inline-start` slot (spec 072). Without it, a 1.3 reader (spec 068's circles). */
async function inRoom(
  opts: { segmentsSupported?: boolean; atStart?: boolean; brokenLayer?: (id: string, o: LayerOptions) => Layer } = {},
) {
  const presence = await mods.presence["./SegmentPresence.tsx"]?.();
  expect(presence, "app/src/features/presence/SegmentPresence.tsx exists").toBeDefined();
  const controllerMod = (await mods.controller["../session/controller.ts"]!())!;
  const { FollowBar } = (await mods.bar["../session/FollowBar.tsx"]!())!;
  const { installTestRelay } = (await mods.relay["../session/test-relay.ts"]!())!;
  const { HostContext } = (await mods.host["../host/host-context.tsx"]!())!;
  const { RoomsApiContext } = (await mods.api["../api/rooms-api.ts"]!())!;
  const { render, click } = (await mods.surface["../session/test-surface.tsx"]!())!;
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  const leader = relay.peer(ID, "5151", "Leader");
  leader.send({
    ch: "state",
    body: { type: "keyframe", seq: 0, t: 0, snapshot: { v: 1, url: "/Genesis.12", nav: null, slices: {} } },
  });
  const fake = createFakeHost({
    url: `/Genesis.12?${CTX}`,
    viewer: { id: 4242, name: "Test Learner" },
    ...(opts.segmentsSupported === false ? { segmentsSupported: false } : {}),
    ...(opts.atStart ? {} : { segmentSlots: ["inline-end"] as const }),
  });
  const column = document.createElement("main");
  document.body.append(column);
  const [s3, s4, s7] = fake.renderSegments(["Genesis 12:3", "Genesis 12:4", "Genesis 12:7"], column);
  // A reader that breaks the contract: its layer() is the test's.
  const host: SurfaceHost = opts.brokenLayer
    ? { ...fake.host, reader: { ...fake.host.reader, segments: { layer: opts.brokenLayer } } }
    : fake.host;
  const controller = controllerMod.roomControllerFor(host);
  teardown.push(() => controller.dispose());
  const api = {
    getRoom: vi.fn(async () => ({
      kind: "member" as const,
      room: {
        id: ID,
        title: "Bereshit study",
        ownerUserId: 5151,
        role: "member" as const,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        calls: { available: false },
      },
    })),
    join: vi.fn(),
  };
  const view = await render(
    createElement(
      HostContext.Provider,
      { value: host },
      createElement(RoomsApiContext.Provider, { value: api }, createElement(FollowBar, { roomId: ID })),
    ),
  );
  teardown.push(view.unmount);
  await vi.waitFor(() => expect(view.el.querySelector("[data-follow-status]")?.getAttribute("data-follow-status")).toBe("live"));
  return { fake, relay, view, click, controller, segs: { s3: s3!, s4: s4!, s7: s7! } };
}

const circles = (seg: Element) => [...seg.querySelectorAll<HTMLButtonElement>("[data-decorations] button[data-circle]")];
const labels = (seg: Element) => circles(seg).map((b) => b.getAttribute("aria-label"));
const place = (ref: string | null) => ({ type: "status", following: null, away: false, at: ref ? { ref } : null });

describe("circles beside verses (spec 068)", () => {
  // @feature SESS-078 A circle beside the verse each person in the room is reading
  // @ac 068/AC-002
  it("shows a circle beside the verse another member is reading, moves it with them, and takes it away", async () => {
    const { relay, segs } = await inRoom();
    const b = relay.peer(ID, "6161", "Reader B");
    b.send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["Reader B, reading Genesis 12:3"]));
    expect(circles(segs.s3)[0]?.textContent).toBe("R");
    expect(labels(segs.s4)).toEqual([]);
    b.send({ ch: "presence", body: place("Genesis 12:7") });
    await vi.waitFor(() => expect(labels(segs.s7)).toEqual(["Reader B, reading Genesis 12:7"]));
    expect(labels(segs.s3)).toEqual([]);
    b.send({ ch: "presence", body: place(null) });
    await vi.waitFor(() => expect(labels(segs.s7)).toEqual([]));
    b.send({ ch: "presence", body: place("Genesis 12:4") });
    await vi.waitFor(() => expect(labels(segs.s4)).toEqual(["Reader B, reading Genesis 12:4"]));
    b.leave();
    await vi.waitFor(() => expect(labels(segs.s4)).toEqual([]));
  });

  // @ac 068/AC-003
  // @ac 068/AC-004
  it("folds followers into whom they follow, caps a verse at three and +N, and names each circle", async () => {
    const { relay, segs } = await inRoom();
    const b = relay.peer(ID, "6161", "Reader B");
    b.send({ ch: "presence", body: place("Genesis 12:3") });
    const c = relay.peer(ID, "7171", "Reader C");
    c.send({ ch: "presence", body: { type: "status", following: "6161", away: false, at: null } });
    for (const [id, name] of [
      ["8181", "Reader D"],
      ["9191", "Reader E"],
      ["1212", "Reader F"],
    ] as const)
      relay.peer(ID, id, name).send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() =>
      expect(labels(segs.s3)).toEqual([
        "Reader B, reading Genesis 12:3, 1 following",
        "Reader D, reading Genesis 12:3",
        "Reader E, reading Genesis 12:3",
      ]),
    );
    // "+1" to the eye; in words for a screen reader
    expect(
      [...segs.s3.querySelectorAll("[data-decorations] [data-more] > span")].map((x) => [
        x.textContent,
        x.getAttribute("aria-hidden"),
      ]),
    ).toEqual([
      ["+1", "true"],
      ["1 more reading here", null],
    ]);
    expect(segs.s3.querySelector('[data-circle="6161"] [data-followers]')?.textContent).toBe("+1");
    b.send({ ch: "presence", body: { type: "status", following: null, away: true } });
    await vi.waitFor(() => expect(labels(segs.s3)[0]).toBe("Reader B, away, reading Genesis 12:3, 1 following"));
    expect(circles(segs.s3)[0]?.hasAttribute("data-away")).toBe(true);
  });

  // @ac 068/AC-005
  it("opens a popover with Follow and moves nothing until Follow; Escape closes it and returns focus", async () => {
    const { relay, segs, view, click, fake } = await inRoom();
    relay.peer(ID, "6161", "Reader B").send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    const goes = fake.calls.go.length;
    const urlBefore = fake.url();
    const circle = circles(segs.s3)[0]!;
    await click(circle);
    const dialog = () => document.querySelector<HTMLElement>("[data-presence-popover]");
    expect([dialog()?.tagName, dialog()?.hasAttribute("open")]).toEqual(["DIALOG", true]);
    expect(dialog()?.textContent).toContain("Reader B");
    expect(dialog()?.textContent).toContain("Genesis 12:3");
    expect([fake.calls.go.length, fake.url()]).toEqual([goes, urlBefore]);
    expect(circle.getAttribute("aria-expanded")).toBe("true");

    dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(document.activeElement).toBe(circle);

    await click(circle);
    await click(dialog()!.querySelector("button[data-action=follow]"));
    await vi.waitFor(() =>
      expect(view.el.querySelector('[data-participant="6161"] button[data-action=follow]')?.getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    expect(dialog()).toBeNull();
  });

  // @ac 068/AC-002
  it("keeps the circles while the room window is folded to its pill", async () => {
    const { relay, segs, view, click } = await inRoom();
    relay.peer(ID, "6161", "Reader B").send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    await click(view.el.querySelector("[data-action=hide-room-window]"));
    expect(view.el.querySelector("[data-room-window]")?.getAttribute("data-room-window")).toBe("collapsed");
    expect(labels(segs.s3)).toEqual(["Reader B, reading Genesis 12:3"]);
    relay.peer(ID, "7171", "Reader C").send({ ch: "presence", body: place("Genesis 12:4") });
    await vi.waitFor(() => expect(labels(segs.s4)).toEqual(["Reader C, reading Genesis 12:4"]));
    // the fold is remembered for the browser session: open it again for the tests after this one
    await click(view.el.querySelector("[data-action=show-room-window]"));
    expect(view.el.querySelector("[data-room-window]")?.getAttribute("data-room-window")).toBe("open");
  });

  // @ac 068/AC-005
  it("closes the popover for good when its person moves away: it does not open again when they come back", async () => {
    const { relay, segs, click } = await inRoom();
    const b = relay.peer(ID, "6161", "Reader B");
    b.send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    await click(circles(segs.s3)[0]!);
    const dialogs = () => document.querySelectorAll("[data-presence-popover]").length;
    expect(dialogs()).toBe(1);
    b.send({ ch: "presence", body: place("Genesis 12:4") });
    await vi.waitFor(() => expect(circles(segs.s4)).toHaveLength(1));
    expect(dialogs()).toBe(0);
    b.send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    expect(dialogs()).toBe(0);
    expect(circles(segs.s3)[0]?.getAttribute("aria-expanded")).toBe("false");
  });

  // @ac 068/AC-002
  it("does not redraw the circles of other verses when one verse's circle goes", async () => {
    const { relay, segs } = await inRoom();
    const b = relay.peer(ID, "6161", "Reader B");
    b.send({ ch: "presence", body: place("Genesis 12:3") });
    relay.peer(ID, "7171", "Reader C").send({ ch: "presence", body: place("Genesis 12:7") });
    await vi.waitFor(() => expect([circles(segs.s3).length, circles(segs.s7).length]).toEqual([1, 1]));
    const kept = circles(segs.s7)[0];
    b.send({ ch: "presence", body: place(null) });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(0));
    expect(circles(segs.s7)[0]).toBe(kept);
  });

  // @ac 068/AC-006
  it.each([
    [
      "throws",
      () => {
        throw new Error("no layers today");
      },
    ],
    ["returns something that is not a layer", () => ({}) as unknown as Layer],
    [
      "hands over something that is not an element",
      (_id: string, o: LayerOptions) => {
        (o.mount as unknown as (el: unknown, ref: unknown) => void)("a string", 7);
        (o.mount as unknown as (el: unknown, ref: unknown) => void)({}, "Genesis 12:3");
        return { set() {}, dispose() {} };
      },
    ],
  ])("draws nothing, keeps the room window and reports once when the reader's layer %s", async (_, brokenLayer) => {
    const { relay, segs, view, fake } = await inRoom({ brokenLayer });
    relay.peer(ID, "6161", "Reader B").send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() =>
      expect(view.el.querySelector('[data-participant="6161"] [data-place]')?.textContent).toBe("Genesis 12:3"),
    );
    expect(labels(segs.s3)).toEqual([]);
    expect(fake.calls.report.filter((r) => r.name === "segment_layer_invalid")).toHaveLength(1);
    expect(view.el.querySelector("[data-room-window]")?.getAttribute("data-room-window")).toBe("open");
  });

  // @ac 068/AC-006
  it("draws nothing and reports nothing on a reader older than 1.3", async () => {
    const { relay, segs, fake } = await inRoom({ segmentsSupported: false });
    relay.peer(ID, "6161", "Reader B").send({ ch: "presence", body: place("Genesis 12:3") });
    await new Promise((r) => setTimeout(r, 300));
    expect(labels(segs.s3)).toEqual([]);
    expect(fake.calls.report).toEqual([]);
  });

  // @ac 068/AC-006
  it("takes every circle away when the viewer leaves the room", async () => {
    const { relay, segs, controller } = await inRoom();
    relay.peer(ID, "6161", "Reader B").send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    controller.leave(ID);
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(0));
  });
});

// @ac 072/AC-002
describe("circles at the start of the verse (spec 072)", () => {
  const inSlot = (seg: Element, slot: "" | "inline-start") =>
    [...seg.querySelectorAll<HTMLButtonElement>("button[data-circle]")].filter(
      (b) => b.closest("[data-decoration]")?.parentElement?.getAttribute("data-decorations") === slot,
    );
  const initials = (seg: Element) => circles(seg).map((b) => b.firstElementChild?.textContent);

  // @feature SESS-080 Circles at the start of the verse, with initials and each person's colour, gliding between verses
  // @ac 072/AC-002
  it("draws in the slot at the start of the verse when the reader offers it, and in the 1.3 slot when it does not", async () => {
    const now = await inRoom({ atStart: true });
    now.relay.peer(ID, "6161", "Rivka Levi").send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(inSlot(now.segs.s3, "inline-start")).toHaveLength(1));
    expect(inSlot(now.segs.s3, "")).toHaveLength(0);
    expect(now.segs.s3.querySelector("[data-size]")?.getAttribute("data-size")).toBe("large");
    while (teardown.length) teardown.pop()!();
    document.body.replaceChildren();

    const old = await inRoom();
    old.relay.peer(ID, "6161", "Rivka Levi").send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(inSlot(old.segs.s3, "")).toHaveLength(1));
    expect(inSlot(old.segs.s3, "inline-start")).toHaveLength(0);
    expect(old.segs.s3.querySelector("[data-size]")?.getAttribute("data-size")).toBe("small");
    expect(initials(old.segs.s3)).toEqual(["R"]);
  });

  // @ac 072/AC-003
  it("writes each person's initials on their own colour, the colour their avatar has", async () => {
    const { relay, segs } = await inRoom({ atStart: true });
    const { toneOf, initialsOf } = await import("~/ui/Avatar");
    relay.peer(ID, "6161", "Rivka Levi").send({ ch: "presence", body: place("Genesis 12:3") });
    relay.peer(ID, "7171", "Akiva").send({ ch: "presence", body: place("Genesis 12:4") });
    relay.peer(ID, "8181", "עקיבא ברגר").send({ ch: "presence", body: place("Genesis 12:7") });
    await vi.waitFor(() => expect(initials(segs.s7)).toEqual(["עב"]));
    expect(initials(segs.s3)).toEqual(["RL"]);
    expect(initials(segs.s4)).toEqual(["A"]);
    expect(circles(segs.s3)[0]!.style.getPropertyValue("--tone")).toBe(toneOf("6161"));
    expect(circles(segs.s4)[0]!.style.getPropertyValue("--tone")).toBe(toneOf("7171"));
    expect([initialsOf("Akiva Berger"), initialsOf("Akiva"), initialsOf("  "), initialsOf("Rivka bat Levi")]).toEqual([
      "AB",
      "A",
      "?",
      "RL",
    ]);
    // the initials are for the eye; the button's name carries the person
    expect(circles(segs.s3)[0]!.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(labels(segs.s3)).toEqual(["Rivka Levi, reading Genesis 12:3"]);
  });

  // @ac 072/AC-004
  it("stacks two circles and +N beside one verse, and keeps a follower as a count on whom they follow", async () => {
    const { relay, segs } = await inRoom({ atStart: true });
    relay.peer(ID, "6161", "Rivka Levi").send({ ch: "presence", body: place("Genesis 12:4") });
    relay
      .peer(ID, "7171", "Dan Mor")
      .send({ ch: "presence", body: { type: "status", following: "6161", away: false, at: null } });
    for (const [id, name] of [
      ["8181", "Sara Katz"],
      ["9191", "Yael Tal"],
      ["1212", "Noa Hadar"],
    ] as const)
      relay.peer(ID, id, name).send({ ch: "presence", body: place("Genesis 12:4") });
    await vi.waitFor(() => expect(segs.s4.querySelector("[data-more] > span")?.textContent).toBe("+2"));
    expect(initials(segs.s4)).toEqual(["RL", "SK"]);
    expect(segs.s4.querySelector('[data-circle="6161"] [data-followers]')?.textContent).toBe("+1");
    expect(segs.s4.querySelector('[data-circle="7171"]')).toBeNull();
  });

  // @ac 072/AC-005
  it("marks the leader and an away member on the large circles, and says so in their names", async () => {
    const { relay, segs } = await inRoom({ atStart: true });
    const leader = relay.peer(ID, "5151", "Leader");
    leader.send({ ch: "presence", body: place("Genesis 12:3") });
    const d = relay.peer(ID, "7171", "Dan Mor");
    d.send({ ch: "presence", body: place("Genesis 12:4") });
    d.send({ ch: "presence", body: { type: "status", following: null, away: true } });
    await vi.waitFor(() => expect(labels(segs.s4)).toEqual(["Dan Mor, away, reading Genesis 12:4"]));
    expect(circles(segs.s4)[0]!.hasAttribute("data-away")).toBe(true);
    expect(inSlot(segs.s4, "inline-start")).toHaveLength(1);
    expect(circles(segs.s4)[0]!.closest("[data-size]")?.getAttribute("data-size")).toBe("large");
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    expect(circles(segs.s3)[0]!.hasAttribute("data-leads")).toBe(true);
    expect(circles(segs.s4)[0]!.hasAttribute("data-leads")).toBe(false);
  });

  // @ac 072/AC-006
  it("starts a circle from where that person's circle was, and does not when the viewer prefers reduced motion", async () => {
    // jsdom lays nothing out: each verse is given a place on the screen, and a circle has its verse's
    const tops = new Map<Element, number>();
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const top = [...tops].find(([seg]) => seg.contains(this))?.[1] ?? 0;
      return { left: 40, top, right: 64, bottom: top + 24, width: 24, height: 24, x: 40, y: top, toJSON: () => ({}) };
    });
    const animate = vi.fn();
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    let reduced = false;
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce") }));
    teardown.push(() => {
      rect.mockRestore();
      delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
      vi.unstubAllGlobals();
    });
    const { relay, segs } = await inRoom({ atStart: true });
    tops.set(segs.s3, 100).set(segs.s4, 140).set(segs.s7, 260);
    // someone no earlier test drew: a circle seen a moment ago is where a move starts from
    const b = relay.peer(ID, "3131", "Rivka Levi");
    b.send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    // arriving is not a move
    expect(animate).not.toHaveBeenCalled();
    b.send({ ch: "presence", body: place("Genesis 12:7") });
    await vi.waitFor(() => expect(circles(segs.s7)).toHaveLength(1));
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, timing] = animate.mock.calls[0] as [{ translate: string }[], { duration: number }];
    expect(frames).toEqual([{ translate: "0px -160px" }, { translate: "0px 0px" }]);
    expect(timing.duration).toBe(280);
    expect(animate.mock.contexts[0]).toBe(circles(segs.s7)[0]);
    expect(circles(segs.s7)[0]!.hasAttribute("data-glide")).toBe(true);

    reduced = true;
    b.send({ ch: "presence", body: place("Genesis 12:4") });
    await vi.waitFor(() => expect(circles(segs.s4)).toHaveLength(1));
    expect(animate).toHaveBeenCalledTimes(1);
    expect(circles(segs.s4)[0]!.hasAttribute("data-glide")).toBe(false);
  });
});
