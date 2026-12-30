Feature folder: presence. Imports `lib`, `ui` and `features`; never `server`. See docs/ARCHITECTURE.md.

- `PresenceList.tsx`: who is here (spec 012), with each person's place and a link that goes there once (spec 067).
- `places.ts` + `SegmentPresence.tsx`: circles beside the verses people are reading (spec 068) and those where they selected words
  (spec 112), through the reader's SurfaceHost 1.3 `reader.segments` decoration layer, rendered by the follow bar while the viewer
  is in the room's reader.
- `highlights.ts` + `SegmentHighlights.tsx`: the words others select (spec 112), marked in each one's colour, from the avatars' palette,
  through SurfaceHost 1.4 `reader.segments.ranges`. The positions go to the reader as they came: it draws the words, or the whole
  segment lightly where it shows another language or version, and social adds nothing inside the text. At most 400 marks, by whole
  members in join order. The colour alone does not say who highlighted: the member's circle beside each verse they selected does,
  with a bar under it and "highlighting in" in its name. Those circles come first among the three, and nobody is counted twice
  beside one verse. "+N" is read out as "more reading here", or "more here" when one of them highlights. The reader takes circles
  beside at most 500 verses, reading places first, so in a very large room words can be marked without a circle.
- `e2e/shared-highlights.spec.ts` is the journey with real selections, `e2e/segment-presence.spec.ts` the one of the circles alone.

Circles and marks load with the room, in the chunk of `features/room/JoinOnArrival.tsx`, not in the surface's entry (spec 112). When
it cannot be loaded, the follow bar works without them and reports `segment_presence_not_loaded` once.
