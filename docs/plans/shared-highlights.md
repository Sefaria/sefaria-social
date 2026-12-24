# Shared highlights: the words one learner selects, shown to the room

Status: **proposal** for the reader's owner (not a spec, not a decision). It goes with spec 112 in this repository
(`specs/112-shared-highlights-in-a-room/`). Every interface, name, number and limit below is proposed; the reader's owner
decides the contract text, and Rooms pins whatever the reader publishes. Nothing in Rooms is built before that.

## 1. What the person sees

Dana and Avi are in a room, both reading Genesis 12 in the same Hebrew version. Dana drags across three words of 12:3. A
third of a second after she stops, Avi sees the same three words washed in Dana's colour, and Dana's circle (spec 068)
beside 12:3 with a small highlight mark. Dana clicks elsewhere: the wash and the mark go, for everyone, within a second.

- It is the live selection, nothing more. It is not saved, has no note, and goes when the selection goes, when Dana
  leaves the room's reader, leaves the room, or drops off.
- If Avi reads 12:3 in English only, the positions mean nothing on his page. He sees the whole of 12:3 marked lightly in
  Dana's colour and never a guess at the words.
- Avi's page does not move, his own selection is untouched, and copying 12:3 gives the verse's text and nothing else.
- Only selections inside segment text are shared. A selection in the header, a side panel, a note or a search box is
  never reported.
- The selected words never leave Dana's browser. Only where they are does: a segment ref, a language, a version key and
  two positions. Avi's reader already has the words.

## 2. Why the reader has to change

Rooms is a surface. It may not read the page's selection or touch the reader's markup (the reason spec 068 has the
architecture rule `checkReaderMarkup`); spec 112 extends that rule to `getSelection`, `selectionchange`, `Range` and the
CSS highlight registry. SurfaceHost 1.3 lets Rooms draw **beside** a segment, in a slot, and has no way to learn what the
viewer selected and no way to mark words **inside** a segment. Both need the reader:

1. Only the reader knows which DOM text belongs to which segment, language and version, and how its rendering (vowels,
   cantillation, footnote markers, inline notes) maps back to the version's text.
2. Only the reader can draw inside its text without breaking its memoised segments, its selection handling or copy.

## 3. Proposed contract text (a SurfaceHost minor, two optional members)

Proposed as 1.4. Rooms checks for the members, never for the minor number.

```ts
reader: {
  // …existing members…
  /**
   * Since 1.4 (optional). The viewer's selection, when it lies inside segment text: null otherwise. Read-only. The surface
   * never learns the reader's markup or the selected text.
   */
  selection?: SegmentSelectionApi;
  /** Since 1.3; gains the optional `ranges` in 1.4. */
  segments?: SegmentDecorations;
}

/** Since 1.4. */
export interface SegmentSelectionApi {
  /** The selection now. Null when nothing is selected, or when either end of the selection is outside segment text. */
  get(): SegmentSelection | null;
  /** Fires when `get()` would answer differently. May fire often while a selection is dragged; the surface debounces. */
  subscribe(cb: () => void): Unsubscribe;
}

/** Since 1.4. One part per segment and language the selection covers, in reading order. Never empty. */
export type SegmentSelection = readonly SegmentRange[];

/** Since 1.4. A run of a segment's text. */
export interface SegmentRange {
  /** The segment's ref, as the reader writes it ("Genesis 12:3"): what `segments.layer().set` takes. */
  ref: string;
  /** The language of the text the positions count over. */
  lang: "he" | "en";
  /**
   * Names the exact text the positions count over. Opaque to the surface: 1–64 characters of letters, digits, `.`, `-`
   * and `_`. Two readers give the same key for a segment exactly when they hold the same text for it.
   */
  versionKey: string;
  /** Positions in the segment's plain text (see "Positions"), 0 ≤ start < end ≤ the text's length. */
  start: number;
  end: number;
}

export interface SegmentDecorations {
  layer(id: string, opts: SegmentLayerOptions): SegmentLayer; // 1.3, unchanged
  /**
   * Since 1.4 (optional). Opens a layer of marks drawn on the words of segments. `id` as for `layer` (`social.highlights`);
   * opening an id that is open closes the old one first. A bad id gives a layer that does nothing, and a report.
   */
  ranges?(id: string): SegmentRangeLayer;
}

/** Since 1.4. */
export interface SegmentRangeMark extends SegmentRange {
  /** The mark's colour: `#rrggbb`. The reader draws it as a wash it controls, so the text on it keeps its contrast. */
  tone: string;
}

/** Since 1.4. */
export interface SegmentRangeLayer {
  /**
   * The marks this layer shows now; replaces the set before. For each rendering of a segment whose ref a mark names:
   * when the rendering shows that `lang` and `versionKey` and the positions fall inside its text, exactly those words are
   * marked; otherwise the mark is unmatched there, and the whole segment is marked lightly in the mark's tone. A mark is
   * never drawn on other words. A ref the reader is not showing is kept and drawn when it comes on the page. At most 400
   * marks; anything malformed is left out and reported.
   */
  set(marks: readonly SegmentRangeMark[]): void;
  /** Removes the layer and everything it drew. */
  dispose(): void;
}
```

### Positions

The one thing both ends must agree on. Proposed rule:

- A position is an offset in UTF-16 code units into the segment's **plain text for that version**: the version's stored
  text with markup removed, footnote markers, footnote bodies and inline notes left out, and nothing else changed.
- It does **not** depend on display settings. A reader showing Hebrew without vowels or cantillation, or with different
  punctuation, reports and draws in the same positions as one showing them: the reader maps between what it renders and
  the plain text. (If the reader cannot map a rendering, that rendering is unmatched: whole segment, lightly.)
- `start` and `end` never split a surrogate pair. Rooms does not check this; the reader rounds outward when drawing.
- `versionKey` changes whenever the plain text could differ: another version, another language, an edited text. A short
  hash of the plain text, or the version's id with its revision, both work. It is opaque, so it is never shown and cannot
  carry a title.

### What the reader guarantees

| Guarantee                                  | Why Rooms needs it                                                                                              |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Same text, same key, same positions        | AC-003: Avi sees exactly Dana's words                                                                           |
| Unmatched is never drawn on words          | AC-004: a different language or version marks the whole segment lightly, decided by the reader, per rendering   |
| A mark is not text                         | AC-003: not selected, not copied, not read twice by a screen reader, and it does not change the DOM's text      |
| A mark moves nothing                       | AC-003: no layout change, no scroll, no re-render of the segment, the viewer's own selection untouched          |
| Selection outside segment text is null     | AC-007: header, side panel, notes, search boxes, the surface's own windows (the call window) are never reported |
| Overlaps are drawn                         | Two members on the same words: both tones stay visible (mixed, or one over the other; the reader decides)       |
| Contrast holds                             | Text on any `tone` wash passes WCAG AA in every theme; the reader controls the wash's strength                  |
| Limits are enforced and excess is reported | A hostile room member cannot make the reader do unbounded work                                                  |

### Limits (proposed)

- `selection.get()`: at most 50 parts; a larger selection (select all) is reported as null. Rooms shares at most 10
  segments (spec 112 AC-008) and sends nothing for more.
- `ranges(id).set`: at most 400 marks (200 members in a room, most with none), each ref 1–200 characters without control
  characters, positions integers 0 ≤ start < end ≤ 100 000.
- `tone`: exactly `#` and six hex digits.

### Drawing, and browser support

The reader decides how to draw. The CSS Custom Highlight API fits (no DOM change, so copy, selection and memoised
segments are untouched), but it is only Baseline **newly available**, not widely available. This project's browser-support
rule (CLAUDE.md, "Browser support") allows it only with a fallback that still gives a working page, listed with a removal
date. Proposed fallback where `CSS.highlights` is missing: every mark is drawn as unmatched (the whole segment, lightly),
which needs only a class on the reader's own segment element. The room still learns where Dana is pointing, to the verse.
The reader's owner decides whether the reader follows the same rule; Rooms records the fallback in `docs/decisions/` when
it pins.

## 4. What Rooms does with it (spec 112, for context)

- Reads `reader.selection` only while the viewer is in a room's reader context, validates it, waits until it has been
  still for 300 ms, and sends it to the room as a presence field (as spec 067 sends a place). Clearing is sent at once.
- The relay's room validates every part again (ref with the place rules, language, key, positions, at most 10 segments),
  keeps one selection per member, and tells the others only when it changed. A bad one clears the member's highlight.
- Each client validates what arrives, turns every other member's selection into marks with that member's tone, and calls
  `ranges("social.highlights").set(marks)`. It disposes the layer on leaving the room's reader.
- The member's circle is drawn beside each selected segment through the 1.3 slot, with a mark that does not rely on
  colour.
- Without both members (an older reader) Rooms sends nothing, draws nothing and reports nothing.

## 5. Steps, in order

1. **This page is agreed or changed** by the reader's owner (section 6 has the open questions).
2. **Reader pull request** in Sefaria-Project (`reader-next`): the contract text, `reader.selection`, `segments.ranges`,
   the position mapping, the drawing with its fallback, limits and its own tests (copy, selection, render counter, RTL,
   a segment shown in two panels, vowels off). Out of scope for spec 112; Rooms does not open or change it.
3. **Pin**: spec 112's first task re-pins `packages/host-contract/pinned/` from that pull request's merge commit with the
   `contract-sync` skill. Every other task of spec 112 waits for this one.
4. **Rooms build**: the fake host and harness, the protocol and room, the client, the marks, the circles, the journey test.
5. **Reader and Rooms ship in either order**: the members are optional, and Rooms without them behaves as today.

## 6. Open questions for the reader's owner

1. **Positions over plain text, not over what is rendered** (section 3). Is the mapping through vowel and cantillation
   settings practical in `reader-next`? If not, the alternative is that such a rendering is always unmatched.
2. **Who draws the unmatched mark.** Proposed: the reader, per rendering, because only it knows what each panel shows.
   The alternative (the reader tells the surface, the surface asks for a whole-segment mark) costs a round trip and can
   flash the wrong state. Does the surface need to be told at all? Proposed: no.
3. **`tone` as a colour or as an index** into a palette the reader owns. A colour keeps the highlight the same as the
   member's circle without a shared palette; an index gives the reader full control of contrast.
4. **`versionKey`'s recipe**: a hash of the plain text, or version id and revision.
5. **A selection that starts in one panel and ends in another, or covers both languages of a bilingual segment.**
   Proposed: one part per segment and language, in reading order; across panels is null.
6. **The fallback** where the CSS Custom Highlight API is missing: whole segment lightly (proposed), or wrapped spans.
