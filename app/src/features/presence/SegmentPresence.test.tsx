// @vitest-environment jsdom
// Spec 068: circles beside the verses people in the room are reading. The follow bar is rendered with the fake host as the reader
// (its contract 1.3 reader.segments, over segments the test renders), the test relay as the relay and a fake rooms API. App
// modules load through import.meta.glob so that, on a base without them, the first assertion fails.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SurfaceHost } from "@sefaria-social/host-contract";
import { createFakeHost, fakeVersionKey } from "@sefaria-social/host-contract/fake-host";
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

async function inRoom(
  opts: {
    segmentsSupported?: boolean;
    highlightsSupported?: boolean;
    interfaceLang?: "hebrew";
    brokenLayer?: (id: string, o: LayerOptions) => Layer;
  } = {},
) {
  const presence = await mods.presence["./SegmentPresence.tsx"]?.();
  expect(presence, "app/src/features/presence/SegmentPresence.tsx exists").toBeDefined();
  const controllerMod = (await mods.controller["../session/controller.ts"]!())!;
  // The circles are in a lazy chunk (spec 112): loaded first, so that a test that expects none is not passing because of the wait.
  await import("~/features/room/JoinOnArrival");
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
    ...(opts.highlightsSupported === false ? { highlightsSupported: false } : {}),
    ...(opts.interfaceLang ? { ui: { interfaceLang: opts.interfaceLang } } : {}),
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

describe("circles beside the verses members highlight (spec 112)", () => {
  /** A selection of the first letters of these verses, in the language given (the fake's verses are their refs, in English). */
  const sel = (refs: string[], langs = ["en"]) =>
    refs.flatMap((ref) => langs.map((lang) => ({ ref, lang, versionKey: fakeVersionKey(ref), start: 0, end: 7 })));
  const says = (over: object) => ({ ch: "presence", body: { type: "status", following: null, away: false, ...over } });
  const marked = (seg: Element) => circles(seg).map((b) => b.hasAttribute("data-highlighting"));
  const dialog = () => document.querySelector<HTMLElement>("[data-presence-popover]");
  const expanded = (seg: Element) => circles(seg).map((b) => b.getAttribute("aria-expanded"));
  const V3 = "Genesis 12:3";
  const V4 = "Genesis 12:4";
  const V7 = "Genesis 12:7";

  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-005
  it("shows a marked circle, named for what they do, beside each verse a member selected, and their place unmarked", async () => {
    const { relay, segs } = await inRoom();
    const dana = relay.peer(ID, "6161", "Dana");
    dana.send(says({ at: { ref: V7 }, sel: sel([V3, V4], ["en", "he"]) }));
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["Dana, highlighting in Genesis 12:3"]), { timeout: 1_000 });
    expect([labels(segs.s4), labels(segs.s7)]).toEqual([["Dana, highlighting in Genesis 12:4"], ["Dana, reading Genesis 12:7"]]);
    expect([marked(segs.s3), marked(segs.s4), marked(segs.s7)]).toEqual([[true], [true], [false]]);
    // The ring is in the colour of their marks; the circle at their place keeps the one it had.
    const { toneOf } = await import("~/ui/Avatar");
    const ring = (seg: Element) => circles(seg)[0]!.style.getPropertyValue("--circle-tone");
    expect([ring(segs.s3), ring(segs.s7)]).toEqual([toneOf("6161"), ""]);

    // Away, and followed: said as on any circle.
    relay.peer(ID, "7171", "Noa").send(says({ following: "6161" }));
    dana.send(says({ away: true, at: { ref: V3 } }));
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["Dana, away, highlighting in Genesis 12:3, 1 following"]));
    expect(labels(segs.s4)).toEqual(["Dana, away, highlighting in Genesis 12:4"]);
    expect(labels(segs.s7)).toEqual([]);
  });

  // @ac 112/AC-005
  it("names the circle in Hebrew", async () => {
    const { relay, segs } = await inRoom({ interfaceLang: "hebrew" });
    relay.peer(ID, "6161", "דנה").send(says({ away: true, at: { ref: V3 }, sel: sel([V3, V4]) }));
    relay.peer(ID, "7171", "נועה").send(says({ following: "6161" }));
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["דנה, לא ליד המסך, מסמן/ת ב־Genesis 12:3, 1 במעקב"]));
    expect(labels(segs.s4)).toEqual(["דנה, לא ליד המסך, מסמן/ת ב־Genesis 12:4"]);
  });

  /** What "+N" beside a verse is read out as: while the one in it reads here; when that one highlights here instead; with another who reads. */
  async function restReadOut(interfaceLang?: "hebrew") {
    const { relay, segs } = await inRoom(interfaceLang ? { interfaceLang } : {});
    const peers = ["6161", "7171", "8181", "9191"].map((id, i) => relay.peer(ID, id, `Reader ${i}`));
    const more = () => segs.s3.querySelector("[data-decorations] [data-more]");
    const heard: (string | undefined)[] = [];
    const next = async (eye: string) => {
      await vi.waitFor(() => expect(more()?.querySelector("[aria-hidden]")?.textContent).toBe(eye));
      heard.push(more()?.querySelector("span:not([aria-hidden])")?.textContent);
    };
    for (const peer of peers.slice(0, 3)) peer.send(says({ at: { ref: V7 }, sel: sel([V3]) }));
    peers[3]!.send(says({ at: { ref: V3 } }));
    await next("+1");
    peers[3]!.send(says({ at: { ref: V7 }, sel: sel([V3]) }));
    await vi.waitFor(() => expect(circles(segs.s7)).toHaveLength(3));
    await vi.waitFor(() => expect(segs.s7.querySelector("[data-more] > [aria-hidden]")?.textContent).toBe("+1"));
    await next("+1");
    relay.peer(ID, "1212", "Reader 4").send(says({ at: { ref: V3 } }));
    await next("+2");
    return heard;
  }

  // @ac 112/AC-005
  it("does not say that the rest read here when one of them highlights", async () => {
    expect(await restReadOut()).toEqual(["1 more reading here", "1 more here", "2 more here"]);
  });

  // @ac 112/AC-005
  it("does not say in Hebrew that the rest read here when one of them highlights", async () => {
    expect(await restReadOut("hebrew")).toEqual(["עוד אחד/ת קורא/ת כאן", "עוד אחד/ת כאן", "עוד 2 כאן"]);
  });

  // @ac 112/AC-005
  it("opens and closes one of a member's circles without touching another, and follows the person", async () => {
    const { relay, segs, click, view } = await inRoom();
    relay.peer(ID, "6161", "Dana").send(says({ at: { ref: V7 }, sel: sel([V3, V4]) }));
    await vi.waitFor(() => expect([circles(segs.s3).length, circles(segs.s7).length]).toEqual([1, 1]));
    for (const [seg, ref, open] of [
      [segs.s4, V4, ["false", "true", "false"]],
      [segs.s3, V3, ["true", "false", "false"]],
      [segs.s7, V7, ["false", "false", "true"]],
    ] as const) {
      await click(circles(seg)[0]!);
      expect(document.querySelectorAll("[data-presence-popover]")).toHaveLength(1);
      expect(dialog()?.querySelectorAll("bdi")[1]?.textContent).toBe(ref);
      expect([segs.s3, segs.s4, segs.s7].flatMap(expanded)).toEqual(open);
      dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await vi.waitFor(() => expect(dialog()).toBeNull());
      expect(document.activeElement).toBe(circles(seg)[0]);
    }
    await click(circles(segs.s4)[0]!);
    await click(dialog()!.querySelector("button[data-action=follow]"));
    await vi.waitFor(() =>
      expect(view.el.querySelector('[data-participant="6161"] button[data-action=follow]')?.getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    // Followed, their highlights show as before.
    expect(labels(segs.s4)).toEqual(["Dana, highlighting in Genesis 12:4"]);
  });

  // @ac 112/AC-006
  it("closes the popover for good when the highlight it was opened from goes, and moves focus to no other circle", async () => {
    const { relay, segs, click } = await inRoom();
    const dana = relay.peer(ID, "6161", "Dana");
    dana.send(says({ at: { ref: V7 }, sel: sel([V3]) }));
    // Someone else stays beside the verse, so the reader's element for it stays too.
    relay.peer(ID, "7171", "Noa").send(says({ at: { ref: V3 } }));
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(2));
    await click(circles(segs.s3)[0]!);
    expect(dialog()?.hasAttribute("open")).toBe(true);
    dana.send(says({ sel: null }));
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["Noa, reading Genesis 12:3"]));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(document.body);
    expect([segs.s3, segs.s7].flatMap(expanded)).toEqual(["false", "false"]);
    dana.send(says({ sel: sel([V3]) }));
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(2));
    expect(dialog()).toBeNull();
  });

  // @ac 112/AC-006
  it("keeps the circle and its popover when a highlight at the member's own place ends", async () => {
    const { relay, segs, click } = await inRoom();
    const dana = relay.peer(ID, "6161", "Dana");
    dana.send(says({ at: { ref: V3 }, sel: sel([V3]) }));
    await vi.waitFor(() => expect(marked(segs.s3)).toEqual([true]));
    const circle = circles(segs.s3)[0]!;
    await click(circle);
    dana.send(says({ sel: null }));
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["Dana, reading Genesis 12:3"]));
    expect(marked(segs.s3)).toEqual([false]);
    expect(circles(segs.s3)[0]).toBe(circle);
    expect(dialog()?.hasAttribute("open")).toBe(true);
  });

  // @ac 112/AC-005
  it("keeps the focus on a circle that a highlighting one moves down", async () => {
    const { relay, segs } = await inRoom();
    relay.peer(ID, "6161", "Dana").send(says({ at: { ref: V3 } }));
    const noa = relay.peer(ID, "7171", "Noa");
    noa.send(says({ at: { ref: V3 } }));
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(2));
    const dana = circles(segs.s3)[0]!;
    dana.focus();
    noa.send(says({ sel: sel([V3]) }));
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["Noa, highlighting in Genesis 12:3", "Dana, reading Genesis 12:3"]));
    expect(document.activeElement).toBe(dana);
  });

  // @ac 112/AC-006
  it("takes the circles and marks away when the member clears or leaves, and when the viewer's connection drops", async () => {
    const { relay, segs } = await inRoom();
    const all = () => [segs.s3, segs.s4, segs.s7].map(labels);
    const until = (want: string[][]) => vi.waitFor(() => expect(all()).toEqual(want), { timeout: 1_000 });
    const highlighting = [["Dana, highlighting in Genesis 12:3"], ["Dana, highlighting in Genesis 12:4"], []];
    const dana = relay.peer(ID, "6161", "Dana");
    dana.send(says({ at: { ref: V3 }, sel: sel([V3, V4]) }));
    await until(highlighting);
    dana.send(says({ sel: null }));
    await until([["Dana, reading Genesis 12:3"], [], []]);
    dana.send(says({ sel: sel([V7]) }));
    await until([["Dana, reading Genesis 12:3"], [], ["Dana, highlighting in Genesis 12:7"]]);
    dana.leave();
    await until([[], [], []]);
    const noa = relay.peer(ID, "7171", "Noa");
    noa.send(says({ following: "5151", sel: sel([V4]) }));
    await until([[], ["Noa, highlighting in Genesis 12:4"], []]);
    relay.drop(ID, { refuse: true });
    await until([[], [], []]);
  });

  // Not tagged as a criterion's proof: it guards what already held before the circles showed highlights.
  it("draws the circles as before on a reader without the selection and the marks", async () => {
    const { relay, segs, fake } = await inRoom({ highlightsSupported: false });
    const dana = relay.peer(ID, "6161", "Dana");
    dana.send(says({ at: { ref: V3 }, sel: sel([V3, V4]) }));
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["Dana, reading Genesis 12:3"]));
    relay.peer(ID, "7171", "Noa").send(says({ at: { ref: V7 } }));
    await vi.waitFor(() => expect(labels(segs.s7)).toEqual(["Noa, reading Genesis 12:7"]));
    expect([labels(segs.s4), marked(segs.s3)]).toEqual([[], [false]]);
    expect(fake.calls.report).toEqual([]);
  });
});
