// Spec 112: which marks the room's selections become. Loaded through import.meta.glob so that, on a base without the module, the
// first assertion fails.
import { describe, expect, it } from "vitest";
import { segmentRangeMarksSchema } from "@sefaria-social/host-contract";
import type { Selection, SessionState } from "@sefaria-social/session";
import type * as HighlightsModule from "./highlights";
import type * as AvatarModule from "~/ui/Avatar";

const found = import.meta.glob<typeof HighlightsModule>("./highlights.ts");
const avatar = import.meta.glob<typeof AvatarModule>("../../ui/Avatar.tsx");
async function load() {
  const mod = await found["./highlights.ts"]?.();
  expect(mod, "app/src/features/presence/highlights.ts exists").toBeDefined();
  return { marksOf: mod!.marksOf, toneOf: (await avatar["../../ui/Avatar.tsx"]!()).toneOf };
}

const part = (over: Partial<Selection[number]> = {}): Selection[number] => ({
  ref: "Genesis 12:3",
  lang: "he",
  versionKey: "key.of-this_text",
  start: 4,
  end: 19,
  ...over,
});
/** A member's largest selection: 10 segments, each in two languages. */
const largest = (chapter: number): Selection =>
  Array.from({ length: 20 }, (_, i) =>
    part({ ref: `Genesis ${chapter}:${(i >> 1) + 1}`, lang: i % 2 ? "en" : "he", versionKey: `k${chapter}-${i}` }),
  );

type Member = { id: string; following?: string | null };
/** What marksOf reads of a session's state: the members in join order, and their selections in any order. */
const room = (members: Member[], selections: [string, Selection][]) =>
  ({
    participants: members.map((m) => ({ isHost: false, canLead: false, away: false, following: null, ...m })),
    selections: new Map(selections),
  }) as unknown as SessionState;

describe("marks from the room's selections (spec 112)", () => {
  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-003
  // @ac 112/AC-004
  it("passes each part on as it came, in the colour of its member's avatar, members in the order they joined", async () => {
    const { marksOf, toneOf } = await load();
    const both = [part(), part({ lang: "en", versionKey: "k2", start: 0, end: 100_000 })];
    const one = [part({ ref: "Rashi on Genesis 12:3:1", lang: "x-any", start: 7, end: 8 })];
    const marks = marksOf(
      room(
        [{ id: "4242" }, { id: "6161" }, { id: "7171" }, { id: "8181" }],
        [
          ["8181", one],
          ["6161", both],
        ],
      ),
    );
    expect(marks).toEqual([
      { ...both[0], tone: toneOf("6161") },
      { ...both[1], tone: toneOf("6161") },
      { ...one[0], tone: toneOf("8181") },
    ]);
    expect(segmentRangeMarksSchema.parse(marks)).toEqual(marks);
  });

  // @ac 112/AC-011
  it("marks a followed member's and a follower's selection alike", async () => {
    const { marksOf, toneOf } = await load();
    const state = room(
      [{ id: "4242", following: "6161" }, { id: "6161" }, { id: "7171", following: "6161" }],
      [
        ["6161", [part()]],
        ["7171", [part()]],
      ],
    );
    expect(marksOf(state).map((m) => m.tone)).toEqual([toneOf("6161"), toneOf("7171")]);
  });

  // @ac 112/AC-003
  it("keeps to the contract's 400 marks by leaving out whole members, from the first who would not fit", async () => {
    const { marksOf } = await load();
    const members = Array.from({ length: 200 }, (_, i) => ({ id: String(1000 + i) }));
    const all = members.map((m, i): [string, Selection] => [m.id, largest(i + 1)]);
    const marks = marksOf(room(members, all));
    expect(marks).toHaveLength(400);
    expect(segmentRangeMarksSchema.safeParse(marks).success).toBe(true);
    expect(marks).toEqual(marksOf(room(members.slice(0, 20), all)));

    // The first member has one part: the twentieth then ends at 381, and the next would go over, so no part of theirs is drawn, nor
    // anything of who joined after them, however small.
    const uneven = all.map(([id, sel], i): [string, Selection] => [id, i === 0 || i > 20 ? sel.slice(0, 1) : sel]);
    const cut = marksOf(room(members, uneven));
    expect(cut).toHaveLength(381);
    expect(new Set(cut.map((m) => m.ref.split(":")[0])).size).toBe(20);
    // The same whatever order the selections arrived in.
    expect(marksOf(room(members, [...uneven].reverse()))).toEqual(cut);
  });
});
