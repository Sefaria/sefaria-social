// @vitest-environment jsdom
// Spec 112: the words others in the room selected, marked in the viewer's reader. The fake host is the reader (its contract 1.4
// segments.ranges, over segments the test renders) and the test relay is the relay. App modules load through import.meta.glob so
// that, on a base without them, the first assertion fails.
import { act, createElement, StrictMode, useEffect, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SegmentRange, SegmentRangeLayer, SurfaceHost } from "@sefaria-social/host-contract";
import { createFakeHost, fakeVersionKey, type FakeSegment } from "@sefaria-social/host-contract/fake-host";
import { HostContext } from "~/features/host/host-context";
import { roomControllerFor } from "~/features/session/controller";
import { FollowBar } from "~/features/session/FollowBar";
import { roomSessionsFor } from "~/features/session/sessions";
import { installTestRelay, type TestPeer } from "~/features/session/test-relay";
import { click, render } from "~/features/session/test-surface";
import * as avatar from "~/ui/Avatar";
import type * as SegmentHighlightsModule from "./SegmentHighlights";

const found = import.meta.glob<typeof SegmentHighlightsModule>("./SegmentHighlights.tsx");
async function load() {
  const mod = await found["./SegmentHighlights.tsx"]?.();
  expect(mod, "app/src/features/presence/SegmentHighlights.tsx exists").toBeDefined();
  return mod!.SegmentHighlights;
}

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344dd";
const OTHER_ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344ee";
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  sessionStorage.clear();
});

const HE = "ואברכה מברכיך ומקללך אאר";
const HE_VOWELS = "וַאֲבָרְכָה מְבָרְכֶיךָ וּמְקַלֶּלְךָ אָאֹר";
const EN = "And I will bless them that bless thee";
const verse = (n: number): FakeSegment => ({
  ref: `Genesis 12:${n}`,
  texts: [
    { lang: "he", version: "plain", text: `${HE} ${n}` },
    { lang: "he", version: "vowels", text: `${HE_VOWELS} ${n}` },
    { lang: "en", version: "jps", text: `${EN} ${n}` },
  ],
});
/** "מברכיך ומקללך" in the plain Hebrew of verse n. */
const words = (n: number, over: Partial<SegmentRange> = {}): SegmentRange => ({
  ref: `Genesis 12:${n}`,
  lang: "he",
  versionKey: fakeVersionKey(`${HE} ${n}`),
  start: 7,
  end: 20,
  ...over,
});
const status = (over: object) => ({ ch: "presence", body: { type: "status", following: null, away: false, ...over } });
const selects = (peer: TestPeer, sel: SegmentRange[] | null) => peer.send(status({ sel }));

type Ranges = NonNullable<NonNullable<SurfaceHost["reader"]["segments"]>["ranges"]>;
interface Options {
  highlightsSupported?: boolean;
  /** A reader whose ranges() is the test's, given the fake's own. */
  ranges?: (real: Ranges) => Ranges;
  /** A reader whose decoration layers (the circles') do not work. */
  noCircles?: boolean;
}

function reader(opts: Options = {}) {
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  relay.peer(ROOM, "5151", "Leader").send({
    ch: "state",
    body: { type: "keyframe", seq: 0, t: 0, snapshot: { v: 1, url: "/Genesis.12", nav: null, slices: {} } },
  });
  const fake = createFakeHost({
    url: `/Genesis.12?ctx=social.room.${ROOM}`,
    viewer: { id: 4242, name: "Test Learner" },
    ...(opts.highlightsSupported === false ? { highlightsSupported: false } : {}),
  });
  const column = document.createElement("main");
  document.body.append(column);
  const [s3, s4] = fake.renderSegments([verse(3), verse(4)], column);
  const real = fake.host.reader.segments!;
  const segments = {
    layer: opts.noCircles ? () => ({}) as never : real.layer,
    ...(real.ranges ? { ranges: opts.ranges ? opts.ranges(real.ranges) : real.ranges } : {}),
  };
  const host: SurfaceHost = { ...fake.host, reader: { ...fake.host.reader, segments } };
  return { relay, fake, host, s3: s3!, s4: s4! };
}

/** The follow bar, as the persistent mount renders it in the room's reader, with every chunk it needs loaded. */
async function inRoom(opts: Options = {}) {
  await load();
  await import("~/features/room/JoinOnArrival");
  const r = reader(opts);
  const controller = roomControllerFor(r.host);
  teardown.push(() => controller.dispose());
  const view = await render(createElement(HostContext.Provider, { value: r.host }, createElement(FollowBar, { roomId: ROOM })));
  teardown.push(view.unmount);
  await vi.waitFor(() => expect(view.el.querySelector("[data-follow-status]")?.getAttribute("data-follow-status")).toBe("live"));
  return { ...r, view, controller };
}

/** The component alone, in a room that a prop can change, on a reader that notes what is asked of its range layers. */
async function alone({ strict = false } = {}) {
  const SegmentHighlights = await load();
  const log: string[] = [];
  let opened = 0;
  const r = reader({
    ranges: (real) => (id) => {
      const n = ++opened;
      const layer = real(id);
      log.push(`open ${n}`);
      return {
        ...layer,
        set(marks) {
          log.push(`set ${n}: ${marks.length}`);
          layer.set(marks);
        },
        dispose() {
          log.push(`dispose ${n}`);
          layer.dispose();
        },
      };
    },
  });
  for (const room of [ROOM, OTHER_ROOM]) teardown.push(roomSessionsFor(r.host).acquire(room, "context"));
  let go: (room: string | null) => void = () => undefined;
  function Page() {
    const [room, setRoom] = useState<string | null>(ROOM);
    useEffect(() => {
      go = setRoom;
    }, []);
    return room ? createElement(SegmentHighlights, { roomId: room }) : null;
  }
  const page: ReactNode = createElement(HostContext.Provider, { value: r.host }, createElement(Page));
  const view = await render(strict ? createElement(StrictMode, null, page) : page);
  teardown.push(view.unmount);
  await vi.waitFor(() => expect([ROOM, OTHER_ROOM].map((x) => r.relay.open(x))).toEqual([1, 1]));
  return {
    ...r,
    view,
    log,
    sets: () => log.filter((l) => l.startsWith("set")),
    go: (x: string | null) => act(async () => go(x)),
  };
}

const drawn = (fake: { markedRanges(): { ref: string; tone: string; drawn: string }[] }) =>
  fake.markedRanges().map((m) => [m.ref, m.tone, m.drawn]);
const circles = (seg: Element) => [...seg.querySelectorAll("[data-circle]")].map((b) => b.getAttribute("data-circle"));
const tone = (id: string) => avatar.toneOf(id);
/** Long enough for a message to cross the relay and be drawn: for what must not happen. */
const settled = () => act(async () => void (await new Promise((r) => setTimeout(r, 100))));

describe("the words others select, marked in the reader (spec 112)", () => {
  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-003
  it("marks exactly a member's words within a second, in their colour, and changes neither text, selection nor copy", async () => {
    const { relay, fake, host, s3, s4 } = await inRoom();
    const own = [words(4, { start: 0, end: 6 })];
    fake.select(own);
    const before = [s3.textContent, s3.querySelector("p")!.innerHTML, host.reader.selection!.get()];
    const dana = relay.peer(ROOM, "6161", "Dana");
    selects(dana, [words(3)]);
    await vi.waitFor(
      () =>
        expect(fake.markedRanges()).toEqual([{ ...words(3), tone: tone("6161"), layer: "social.highlights", drawn: "words" }]),
      { timeout: 1_000 },
    );
    expect([s3.textContent, s3.querySelector("p")!.innerHTML, host.reader.selection!.get()]).toEqual(before);
    expect(host.reader.selection!.get()).toEqual(own);
    expect(circles(s4)).toEqual([]);

    // A copy is what the browser's selection says.
    fake.select(null);
    document.getSelection()!.selectAllChildren(s3.querySelector("p")!);
    expect(document.getSelection()!.toString()).toBe(`${HE} 3`);
    expect(fake.markedRanges().map((m) => m.drawn)).toEqual(["words"]);
    expect(fake.calls.report).toEqual([]);
  });

  // @ac 112/AC-004
  it("hands the same positions to a reader that shows another language or version, which marks the whole verse", async () => {
    const { relay, fake } = await inRoom();
    fake.show({ lang: "en" });
    selects(relay.peer(ROOM, "6161", "Dana"), [words(3)]);
    const as = (d: string) => [{ ...words(3), tone: tone("6161"), layer: "social.highlights", drawn: d }];
    await vi.waitFor(() => expect(fake.markedRanges()).toEqual(as("segment")));
    fake.show({ lang: "he", version: "vowels" });
    expect(fake.markedRanges()).toEqual(as("segment"));
    fake.show({ lang: "he", version: "plain" });
    expect(fake.markedRanges()).toEqual(as("words"));
  });

  // @ac 112/AC-003
  it("draws each member in their own colour, in the order they joined, a verse and its translation too", async () => {
    const { relay, fake } = await inRoom();
    const dana = relay.peer(ROOM, "6161", "Dana");
    const noa = relay.peer(ROOM, "7171", "Noa");
    selects(noa, [words(3, { start: 0, end: 10 })]);
    selects(dana, [words(3), words(3, { lang: "en", versionKey: fakeVersionKey(`${EN} 3`) }), words(9)]);
    expect(tone("6161")).not.toBe(tone("7171"));
    await vi.waitFor(() =>
      expect(drawn(fake)).toEqual([
        ["Genesis 12:3", tone("6161"), "words"],
        ["Genesis 12:3", tone("6161"), "segment"],
        ["Genesis 12:9", tone("6161"), "absent"],
        ["Genesis 12:3", tone("7171"), "words"],
      ]),
    );
    // A verse that is not on the page is not an error.
    expect(fake.calls.report).toEqual([]);
  });

  // @ac 112/AC-006
  it("takes the marks away when the member clears or leaves, and when the viewer's connection drops", async () => {
    const { relay, fake } = await inRoom();
    const dana = relay.peer(ROOM, "6161", "Dana");
    const marks = (n: number) => vi.waitFor(() => expect(fake.markedRanges()).toHaveLength(n), { timeout: 1_000 });
    selects(dana, [words(3)]);
    await marks(1);
    selects(dana, null);
    await marks(0);
    selects(dana, [words(4)]);
    await marks(1);
    dana.leave();
    await marks(0);
    selects(relay.peer(ROOM, "7171", "Noa"), [words(3)]);
    await marks(1);
    relay.drop(ROOM, { refuse: true });
    await marks(0);
  });

  // @ac 112/AC-011
  it("shows a follower the selections of the one they follow and of others", async () => {
    const { relay, fake, view } = await inRoom();
    const dana = relay.peer(ROOM, "6161", "Dana");
    const follow = () => view.el.querySelector('[data-participant="6161"] button[data-action=follow]');
    await vi.waitFor(() => expect(follow()?.getAttribute("aria-pressed")).toBe("false"));
    await click(follow());
    await vi.waitFor(() => expect(follow()?.getAttribute("aria-pressed")).toBe("true"));
    selects(dana, [words(3)]);
    relay.peer(ROOM, "7171", "Noa").send(status({ following: "6161", sel: [words(4)] }));
    await vi.waitFor(() =>
      expect(drawn(fake)).toEqual([
        ["Genesis 12:3", tone("6161"), "words"],
        ["Genesis 12:4", tone("7171"), "words"],
      ]),
    );
  });

  // @ac 112/AC-009
  it("marks and reports nothing on a reader without the two members, and still draws the circles", async () => {
    const { relay, fake, host, s3 } = await inRoom({ highlightsSupported: false });
    expect([host.reader.selection, host.reader.segments?.ranges]).toEqual([undefined, undefined]);
    relay.peer(ROOM, "6161", "Dana").send(status({ at: { ref: "Genesis 12:3" }, sel: [words(3)] }));
    await vi.waitFor(() => expect(circles(s3)).toEqual(["6161"]));
    expect(fake.markedRanges()).toEqual([]);
    expect(fake.calls.report).toEqual([]);
  });

  // @ac 112/AC-003
  it("marks the words also where the reader's circles do not work", async () => {
    const { relay, fake, s3 } = await inRoom({ noCircles: true });
    relay.peer(ROOM, "6161", "Dana").send(status({ at: { ref: "Genesis 12:3" }, sel: [words(3)] }));
    await vi.waitFor(() => expect(drawn(fake)).toEqual([["Genesis 12:3", tone("6161"), "words"]]));
    expect(circles(s3)).toEqual([]);
    expect(fake.calls.report.map((r) => r.name)).toEqual(["segment_layer_invalid"]);
  });

  // @ac 112/AC-003
  it.each<[string, (real: Ranges) => Ranges]>([
    [
      "throws",
      () => () => {
        throw new Error("no ranges today");
      },
    ],
    ["returns something that is not a layer", () => () => ({ set() {}, dispose() {} }) as unknown as SegmentRangeLayer],
    [
      "returns a layer that throws at each call",
      (real) => (id) => {
        const fail = () => {
          throw new Error("not now");
        };
        real(id);
        return { set: fail, status: fail, subscribe: fail, dispose: fail };
      },
    ],
  ])("draws no words, reports once and keeps circles and room window when the reader's ranges() %s", async (_, ranges) => {
    const { relay, fake, view, controller, s3, s4 } = await inRoom({ ranges });
    const dana = relay.peer(ROOM, "6161", "Dana");
    dana.send(status({ at: { ref: "Genesis 12:3" }, sel: [words(3)] }));
    await vi.waitFor(() => expect(circles(s3)).toEqual(["6161"]));
    dana.send(status({ at: { ref: "Genesis 12:4" }, sel: [words(4)] }));
    await vi.waitFor(() => expect(circles(s4)).toEqual(["6161"]));
    expect(fake.markedRanges()).toEqual([]);
    expect(view.el.querySelector("[data-room-window]")?.getAttribute("data-room-window")).toBe("open");
    await act(async () => controller.leave(ROOM));
    await vi.waitFor(() => expect(circles(s4)).toEqual([]));
    expect(fake.calls.report).toEqual([{ kind: "error", name: "segment_ranges_invalid" }]);
  });

  // @ac 112/AC-003
  it("takes away what it drew when the reader starts to fail, and asks nothing more of that layer", async () => {
    let failing = false;
    const calls: string[] = [];
    const { relay, fake } = await inRoom({
      ranges: (real) => (id) => {
        const layer = real(id);
        return {
          ...layer,
          set(marks) {
            calls.push("set");
            if (failing) throw new Error("not now");
            layer.set(marks);
          },
          dispose() {
            calls.push("dispose");
            layer.dispose();
          },
        };
      },
    });
    const dana = relay.peer(ROOM, "6161", "Dana");
    selects(dana, [words(3)]);
    await vi.waitFor(() => expect(fake.markedRanges()).toHaveLength(1));
    failing = true;
    selects(dana, [words(4)]);
    await vi.waitFor(() => expect(fake.markedRanges()).toEqual([]));
    selects(dana, [words(3)]);
    await settled();
    expect(calls).toEqual(["set", "set", "dispose"]);
    expect(fake.calls.report).toEqual([{ kind: "error", name: "segment_ranges_invalid" }]);
  });

  // @ac 112/AC-003
  it("sets the marks only when they changed", async () => {
    const { relay, fake, sets } = await alone();
    const dana = relay.peer(ROOM, "6161", "Dana");
    selects(dana, [words(3)]);
    await vi.waitFor(() => expect(sets()).toEqual(["set 1: 1"]));
    dana.send(status({ at: { ref: "Genesis 12:4" } }));
    dana.send(status({ away: true }));
    relay.peer(ROOM, "7171", "Noa").send(status({ at: { ref: "Genesis 12:3" } }));
    await settled();
    expect(sets()).toEqual(["set 1: 1"]);
    selects(dana, null);
    await vi.waitFor(() => expect(sets()).toEqual(["set 1: 1", "set 1: 0"]));
    expect(fake.markedRanges()).toEqual([]);
  });

  // @ac 112/AC-003
  it("leaves one layer open when mounted twice, and none, with nothing set, after it is gone", async () => {
    const { relay, fake, log, go } = await alone({ strict: true });
    expect(log).toEqual(["open 1", "dispose 1", "open 2"]);
    const dana = relay.peer(ROOM, "6161", "Dana");
    selects(dana, [words(3)]);
    await vi.waitFor(() => expect(fake.markedRanges()).toHaveLength(1));
    await go(null);
    expect(fake.markedRanges()).toEqual([]);
    selects(dana, [words(4)]);
    await settled();
    expect(log).toEqual(["open 1", "dispose 1", "open 2", "set 2: 1", "dispose 2"]);
  });

  // @ac 112/AC-006
  it("closes one room's layer before it opens the next one's, which shows that room's marks only", async () => {
    const { relay, fake, log, go } = await alone();
    selects(relay.peer(ROOM, "6161", "Dana"), [words(3)]);
    selects(relay.peer(OTHER_ROOM, "7171", "Noa"), [words(4)]);
    await vi.waitFor(() => expect(drawn(fake)).toEqual([["Genesis 12:3", tone("6161"), "words"]]));
    await settled();
    await go(OTHER_ROOM);
    expect(drawn(fake)).toEqual([["Genesis 12:4", tone("7171"), "words"]]);
    await go(ROOM);
    expect(drawn(fake)).toEqual([["Genesis 12:3", tone("6161"), "words"]]);
    expect(log).toEqual(["open 1", "set 1: 1", "dispose 1", "open 2", "set 2: 1", "dispose 2", "open 3", "set 3: 1"]);
  });
});
