# Plan: presence on segments (spec 068)

## Approach

Two tasks.

1. **Contract 1.3 in social** (`risk: high`, it touches `packages/host-contract/pinned/**`). Re-pin from the reader commit that
   adds `reader.segments` (Sefaria/Sefaria-Project `reader-next-segment-decorations`, stacked on the 1.2 branch; re-pin from
   the merge commit once it lands: only `SOURCE.json` changes). `schemas.ts` gains `segmentLayerIdSchema` and
   `segmentRefsSchema` (what social sends, checked before sending); `conformance.ts` proves they match the pinned types. The
   fake host gets `reader.segments` behaving as the reader's: it decorates `[role="group"][data-ref]` elements that carry a
   `[data-decorations]` slot, one element per rendering, cleanups when a ref or a segment goes, settling synchronously (and on a
   MutationObserver in a browser), with `segmentsSupported: false` to build a 1.2 host, and `renderSegments(refs, parent?)` to
   render segments as the reader does (AC-007). The harness renders a few Genesis segments under its reader pane, so the e2e
   can see circles. `test/architecture` adds a rule: no `[data-ref` or `role="group"` selector in `app/src` (AC-008), with its
   negative test. `docs/CONTRACT.md` describes 1.3.
2. **Circles** (`app/src/features/presence/`). `places.ts` (pure): from the session state (participants, self, spotlight)
   build `Map<ref, Circle[]>` — each member with a place and not following anyone, minus the viewer; each circle's follower
   count (members whose `following` is that person); at most three per ref plus `more: n`. `SegmentPresence.tsx`, rendered by
   the follow bar (so only in a room's reader context): opens the layer `social.presence` when `host.reader.segments` exists
   and disposes it on unmount; keeps the slot elements in a small external store; renders every circle through
   `createPortal` into them; calls `set(refs)` when the map's keys change; updates under `startTransition`. Each circle is a
   `<button>` (16px, picture or initial, hollow when away, ring for the leader) named by person, place and followers; a click
   opens a popover (rendered in the persistent mount, positioned from the circle's rect, `role="dialog"`) with name, place and
   Follow (`controller.pick`); Escape or outside click closes and returns focus. On a 1.2 host nothing renders and nothing is
   reported (AC-006).

## Risks

- Portals into elements the reader owns: the reader may remove an element at any time (a scroll); the layer's cleanup removes
  it from the store first, so React unmounts the portal before the element goes.
- A popover inside the slot would be clipped (the slot clips inline), so it renders in the persistent mount instead.
- Re-pinning from an unmerged reader branch: recorded in `SOURCE.json` and `docs/CONTRACT.md`, as 1.1 and 1.2 were.

## Tests (each fails on the base for an assertion reason)

- AC-001: `pin.test.ts`/`npm run check -w @sefaria-social/host-contract` (the recorded hashes), `schemas.test.ts` for the new
  schemas, `factory doctor`.
- AC-007: `fake-host.test.ts` (decorates, cleans up, 1.2 host has none).
- AC-008: `test/architecture/segments.test.ts` with an injected file.
- AC-002 – AC-006: `places.test.ts` (folding, self, three and +N), `SegmentPresence.test.tsx` with the fake host and the
  test relay (circle appears, moves, goes; names; popover and Follow; no circles on a 1.2 host; dispose on leave), and
  `e2e/segment-presence.spec.ts` on the harness with two personas.
