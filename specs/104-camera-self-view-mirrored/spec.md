---
id: "104"
title: Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
status: proposed
features: [SESS-084]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [call, room-lobby]
risk: normal
contract_impact: none
---

## Problem

In a room's call, a learner's own camera tile shows them the way others see them, not the way a mirror does. Every common
video-call product shows your own picture mirrored, so here raising your right hand moves the hand on the "wrong" side of
the tile. People find it disorienting and reach for the camera settings. Akiva raised it in the 2026-12-22 meeting ("the
video is mirror imaged, not the typical one; make it the opposite of what it is now"). Only the learner's view of their own
camera should flip. A sefer or a whiteboard held up to the camera must still read correctly for everyone else and in a
recording.

## Acceptance criteria

- AC-001 WHILE a learner's camera is on in a call THE SYSTEM SHALL show their own camera tile to them flipped left to right (a
  mirror image), in every window size and in the pill where a picture shows
- AC-002 WHILE a learner is on the pre-join step with the camera preview showing THE SYSTEM SHALL show the preview flipped left
  to right, the same as their tile after joining
- AC-003 WHILE a learner's camera is on THE SYSTEM SHALL show every other participant that learner's camera unflipped (as the
  camera captures it), and SHALL show the learner every other participant's camera unflipped
- AC-004 WHEN a session with the learner's camera on is recorded THE SYSTEM SHALL record that camera unflipped
- AC-005 THE SYSTEM SHALL never flip a screen share, the sharer's own preview of it included
- AC-006 THE SYSTEM SHALL keep the flip the same in the English and the Hebrew interface (it follows the camera, not the
  writing direction)

## Out of scope

- A setting to turn the mirror off (other products have one; add it only if people ask).
- Flipping anything sent to other participants: the published track stays as the camera captures it.
- Virtual backgrounds, blur and camera effects (a separate spec).

## Notes for the planner

- Nothing flips video today: `Video` in `app/src/features/av/Tiles.tsx` attaches the track to a plain `<video>`, and
  `PreJoin.tsx` attaches the preview the same way. A CSS `transform: scaleX(-1)` on the local participant's camera `<video>`
  (and on the preview) is enough; `CallParticipant.local` already says which tile is the learner's own.
- The recorder (spec 041) composites camera tiles by drawing the registered `<video>` elements onto a canvas
  (`tile-registry.ts`); `drawImage` ignores CSS transforms, so AC-004 should hold without change. Test it, do not assume it.
- Screen tiles use the same `Video` component with `source="screen"`: the flip must key on `source === "camera"` and `local`,
  not on the participant alone (AC-005). The enlarged screen dialog (spec 101) is a screen share too.
- Use a physical transform, not a logical property, so the Hebrew interface does not flip it back (AC-006).
