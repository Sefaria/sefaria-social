Feature folder: presence. Imports `lib`, `ui` and `features`; never `server`. See docs/ARCHITECTURE.md.

- `PresenceList.tsx`: who is here (spec 012), with each person's place and a link that goes there once (spec 067).
- `places.ts` + `SegmentPresence.tsx`: circles beside the verses people are reading (spec 068), through the reader's
  SurfaceHost 1.3 `reader.segments` decoration layer, rendered by the follow bar while the viewer is in the room's reader.
  They load with the room, in the chunk of `features/room/JoinOnArrival.tsx`, not in the surface's entry (spec 112).
