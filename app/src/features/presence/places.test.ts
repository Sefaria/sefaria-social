import { describe, expect, it } from "vitest";
import type { PresentParticipant, SessionState } from "@sefaria-social/session";

const mods = import.meta.glob<typeof import("./places")>("./places.ts");
async function load() {
  const mod = await mods["./places.ts"]?.();
  expect(mod, "app/src/features/presence/places.ts exists").toBeDefined();
  return mod!;
}

const person = (id: string, extra: Partial<PresentParticipant> = {}): PresentParticipant => ({
  id,
  name: `Reader ${id}`,
  isHost: false,
  canLead: false,
  following: null,
  away: false,
  ...extra,
});
const state = (
  participants: PresentParticipant[],
  spotlight: string | null = null,
  selected: Record<string, { ref: string; lang?: string }[]> = {},
) =>
  ({
    self: { id: "me", isHost: false, canLead: false },
    room: { spotlight },
    participants,
    selections: new Map(
      Object.entries(selected).map(([id, parts]) => [
        id,
        parts.map(({ ref, lang = "he" }) => ({ ref, lang, versionKey: "k", start: 0, end: 5 })),
      ]),
    ),
  }) as unknown as SessionState;
const at = (ref: string) => ({ at: { ref } });

describe("circles by segment (spec 068)", () => {
  // @feature SESS-078 A circle beside the verse each person in the room is reading
  // @ac 068/AC-002
  it("puts each member with a place beside that segment, and nobody without one", async () => {
    const { circlesBySegment } = await load();
    const map = circlesBySegment(state([person("b", at("Genesis 12:3")), person("c"), person("d", at("Genesis 12:7"))]));
    expect([...map.keys()]).toEqual(["Genesis 12:3", "Genesis 12:7"]);
    expect(map.get("Genesis 12:3")?.circles.map((c) => c.id)).toEqual(["b"]);
  });

  // @ac 068/AC-003
  it("folds followers into whom they follow, never shows the viewer, and caps a segment at three and +N", async () => {
    const { circlesBySegment } = await load();
    const map = circlesBySegment(
      state(
        [
          person("me", at("Genesis 11:4")),
          person("b", { ...at("Genesis 12:3"), isHost: true }),
          person("c", { following: "b" }),
          person("me2", { following: "b" }),
          person("e", at("Genesis 12:3")),
          person("f", at("Genesis 12:3")),
          person("g", at("Genesis 12:3")),
          person("h", at("Genesis 12:3")),
        ],
        "b",
      ),
    );
    expect(map.has("Genesis 11:4")).toBe(false);
    const seg = map.get("Genesis 12:3")!;
    expect(seg.circles.map((c) => [c.id, c.followers, c.leads])).toEqual([
      ["b", 2, true],
      ["e", 0, false],
      ["f", 0, false],
    ]);
    expect(seg.more).toBe(2);
  });

  // @ac 068/AC-003
  it("counts those who follow a follower on the circle of the one they all read with (spec 048)", async () => {
    const { circlesBySegment } = await load();
    const map = circlesBySegment(
      state(
        [
          person("x", at("Genesis 12:3")),
          person("leader", { following: "x" }),
          person("f1", { following: "leader" }),
          person("f2", { following: "leader" }),
          // two who follow each other read with nobody
          person("p", { following: "q" }),
          person("q", { following: "p" }),
        ],
        "leader",
      ),
    );
    expect([...map.keys()]).toEqual(["Genesis 12:3"]);
    expect(map.get("Genesis 12:3")!.circles.map((c) => [c.id, c.followers])).toEqual([["x", 3]]);
  });

  // @ac 068/AC-004
  it("carries what the circle is named by: name, place, followers, away", async () => {
    const { circlesBySegment } = await load();
    const map = circlesBySegment(
      state([person("b", { ...at("Genesis 12:3"), away: true, name: "רבקה" }), person("c", { following: "b" })]),
    );
    expect(map.get("Genesis 12:3")?.circles[0]).toEqual({
      id: "b",
      name: "רבקה",
      ref: "Genesis 12:3",
      followers: 1,
      away: true,
      leads: false,
      highlighting: false,
    });
  });
});

describe("circles beside the verses members highlight (spec 112)", () => {
  const V = (n: number) => ({ ref: `Genesis 12:${n}` });
  /** Beside each verse: who, how many followers, and whether marked. */
  const beside = (map: ReturnType<typeof import("./places").circlesBySegment>) =>
    Object.fromEntries([...map].map(([ref, seg]) => [ref, seg.circles.map((c) => [c.id, c.followers, c.highlighting])]));

  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-005
  it("puts one marked circle beside each verse a member selected, and leaves the one at their place as it is", async () => {
    const { circlesBySegment } = await load();
    const map = circlesBySegment(
      state([person("b", at("Genesis 12:1")), person("c", at("Genesis 12:3"))], null, {
        // two languages of one verse are one circle
        b: [V(3), { ...V(3), lang: "en" }, V(4)],
        // their own place is the one circle, marked
        c: [V(3)],
      }),
    );
    expect(beside(map)).toEqual({
      "Genesis 12:1": [["b", 0, false]],
      "Genesis 12:3": [
        ["b", 0, true],
        ["c", 0, true],
      ],
      "Genesis 12:4": [["b", 0, true]],
    });
    expect([...map].flatMap(([ref, seg]) => seg.circles.map((c) => c.ref === ref))).toEqual([true, true, true, true]);
  });

  // @ac 112/AC-005
  it("shows a follower's circle where they highlight, and counts nobody twice beside one verse", async () => {
    const { circlesBySegment } = await load();
    const map = circlesBySegment(
      state(
        [person("b", at("Genesis 12:3")), person("c", { following: "b" }), person("d", { following: "b" })],
        null,
        // the one they follow highlights at their place and elsewhere; one follower highlights in both verses too
        { b: [V(3), V(4)], c: [V(3), V(4)] },
      ),
    );
    expect(beside(map)).toEqual({
      "Genesis 12:3": [
        ["b", 1, true],
        ["c", 0, true],
      ],
      "Genesis 12:4": [
        ["b", 0, true],
        ["c", 0, true],
      ],
    });
  });

  // @ac 112/AC-005
  it("puts who highlights first within the three, in join order, counts the rest once, and never shows the viewer", async () => {
    const { circlesBySegment } = await load();
    const map = circlesBySegment(
      state(
        [
          person("me", at("Genesis 12:3")),
          person("b", at("Genesis 12:3")),
          person("c", at("Genesis 12:3")),
          person("d", at("Genesis 12:3")),
          person("e", at("Genesis 12:9")),
          person("f"),
        ],
        null,
        { me: [V(3), V(5)], f: [V(3)], d: [V(3), { ...V(3), lang: "en" }] },
      ),
    );
    expect(beside(map)["Genesis 12:3"]).toEqual([
      ["d", 0, true],
      ["f", 0, true],
      ["b", 0, false],
    ]);
    expect(map.get("Genesis 12:3")?.more).toBe(1);
    expect(map.has("Genesis 12:5")).toBe(false);
  });

  // @ac 112/AC-005
  it("says whether anyone counted in +N highlights there, and not only reads", async () => {
    const { circlesBySegment } = await load();
    const five = ["b", "c", "d", "e", "f"].map((id) => person(id, at("Genesis 12:3")));
    const hidden = (selected: Parameters<typeof state>[2]) => {
      const seg = circlesBySegment(state(five, null, selected)).get("Genesis 12:3")!;
      return [seg.more, seg.moreHighlight];
    };
    expect(hidden({})).toEqual([2, false]);
    // three who highlight are all shown: the two in +N only read
    expect(hidden({ b: [V(3)], c: [V(3)], f: [V(3)] })).toEqual([2, false]);
    expect(hidden({ b: [V(3)], c: [V(3)], e: [V(3)], f: [V(3)] })).toEqual([2, true]);
  });

  // @ac 112/AC-005
  it("lists the verses members read before those they only highlight, so that a full layer loses no reading place", async () => {
    const { circlesBySegment } = await load();
    const map = circlesBySegment(
      state([person("b", at("Genesis 12:1")), person("c", at("Genesis 12:2"))], null, { b: [V(8), V(2)] }),
    );
    expect([...map.keys()]).toEqual(["Genesis 12:1", "Genesis 12:2", "Genesis 12:8"]);
  });
});
