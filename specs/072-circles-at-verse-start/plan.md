# Plan: circles at the start of the verse (spec 072)

## Approach

Two tasks, after the reader publishes SurfaceHost 1.4 on a branch (Sefaria/Sefaria-Project, its own PR).

1. **Contract 1.4 in social** (`risk: high`: `packages/host-contract/pinned/**`). Re-pin from the reader commit that adds the
   `inline-start` slot and `reader.segments.slots` (re-pin from the merge commit once it lands: only `SOURCE.json` changes).
   `schemas.ts`: `segments` gains an optional `slots` (an array of strings; unknown slot names are kept, so a later reader's
   new slot does not fail validation); `conformance.ts` proves it. The fake host renders two slots per fake segment
   (`data-decorations=""` for `inline-end`, as 1.3; `data-decorations="inline-start"`), fills the one a layer asked for, lists
   both in `slots`, and takes `segmentSlots: ["inline-end"]` to build a 1.3 host. The harness places the `inline-start` slot
   at the reading-start side of each fake verse by the verse's own `dir` and renders one Hebrew verse. `docs/CONTRACT.md`
   describes 1.4.
2. **Circles** (`app/src/features/presence/`). `Avatar.tsx` exports `initialsOf` and `toneOf`. `SegmentPresence.tsx` opens its
   layer in `inline-start` when `segments.slots` includes it, else `inline-end` (spec 068's look, unchanged, under
   `data-size="small"`). In `inline-start`: 24px buttons filled with `--tone`, white initials, stacked in a column 3px apart,
   two then "+N" (`places.ts` takes the limit), followers badge on the outer block-end corner, hollow when away, a second ring
   for the leader. Movement: a module-level `Map<personId, DOMRect>` of where each person's circle last was; a circle's
   layout effect reads its rect, and when the person had another rect within the last second, sets `translate` to the
   difference without a transition, forces a style read, then clears it so the CSS transition (280ms) plays. New people fade
   in. `prefers-reduced-motion` turns both off in CSS.

## Risks

- The move measures layout: only for a circle that just mounted or changed slot, one read and one write each.
- A circle in a second panel (the same ref twice) gets its own element; each moves from that person's nearest previous
  circle, which is good enough.
- Tone on tone: white 10px initials on the six cursor tones are decorative; the name is the button's label.
