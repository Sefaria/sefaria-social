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
const state = (participants: PresentParticipant[], spotlight: string | null = null) =>
  ({ self: { id: "me", isHost: false, canLead: false }, room: { spotlight }, participants }) as unknown as SessionState;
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
    });
  });
});

// @ac 072/AC-004
describe("circles by segment, at the start of a verse (spec 072)", () => {
  // @feature SESS-080 Circles at the start of the verse, with initials and each person's colour, gliding between verses
  // @ac 072/AC-004
  it("takes the number of circles a verse shows: two and +N at the start of a verse, three otherwise", async () => {
    const { circlesBySegment, MAX_CIRCLES_AT_START } = await load();
    const four = state(["b", "c", "d", "e"].map((id) => person(id, at("Genesis 12:4"))));
    expect(MAX_CIRCLES_AT_START).toBe(2);
    const atStart = circlesBySegment(four, MAX_CIRCLES_AT_START).get("Genesis 12:4")!;
    expect([atStart.circles.map((c) => c.id), atStart.more]).toEqual([["b", "c"], 2]);
    const after = circlesBySegment(four).get("Genesis 12:4")!;
    expect([after.circles.map((c) => c.id), after.more]).toEqual([["b", "c", "d"], 1]);
  });
});
