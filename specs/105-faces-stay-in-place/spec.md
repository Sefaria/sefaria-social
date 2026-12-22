---
id: "105"
title: Faces in the call window stay in place when someone starts speaking
status: proposed
features: [SESS-085]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [call]
risk: normal
contract_impact: none
---

## Problem

In a call of three or more, the call window moves the tiles each time someone starts speaking: the learner's own tile stays
first and whoever is speaking jumps to second, pushing the others along. In a lively chavruta of three or four, the faces
shuffle every few seconds, so you lose track of who is where and your eye is pulled off the text. Akiva asked in the
2026-12-22 meeting for the order of the faces to stay fixed. The speaking ring (spec 034) already shows who is talking, so
moving the tile adds nothing.

## Acceptance criteria

- AC-001 WHILE a call has three or more participants THE SYSTEM SHALL order the tiles in the call window as: the viewer's own
  tile first, then every other participant in the order they joined the call, earliest first
- AC-002 WHEN a participant starts or stops speaking THE SYSTEM SHALL keep every tile in the same position, showing only the
  speaking ring on and off
- AC-003 WHEN a participant joins THE SYSTEM SHALL add their tile after everyone already in the call, and WHEN a participant
  leaves THE SYSTEM SHALL remove their tile and keep the others in the same relative order
- AC-004 WHEN a participant leaves and joins the same call again THE SYSTEM SHALL place their tile last, as a new arrival
- AC-005 WHILE there are more participants than the window size holds THE SYSTEM SHALL show the first ones in the AC-001 order
  and count the rest as "+N", even when someone in the "+N" is speaking
- AC-006 WHILE the call window is collapsed to the pill THE SYSTEM SHALL order its avatars by the same rule (AC-001 to AC-004)
- AC-007 WHEN two participants look at the same call THE SYSTEM SHALL show each of them the other participants in the same
  relative order (each sees their own tile first)

## Out of scope

- The phone strip (spec 037), which shows one tile: it keeps showing whoever is speaking, as it does today.
- Screen-share tiles, which keep coming before the faces as they do today.
- Pinning or dragging tiles into a chosen order, and an "active speaker large" layout. Spec 035 AC-003 describes the default
  size as "the active speaker large, others in a strip". The window draws an even grid instead, and this spec does not change
  that.

## Notes for the planner

- `tileOrder` in `app/src/features/av/Tiles.tsx` ranks `local` 0, `speaking` 1, the rest 2. Dropping the speaking rank and
  keeping the stable index gives AC-001 and AC-002. `Pill.tsx` uses the same function (AC-006). `speakerFirst` (the phone
  strip) stays as it is.
- `participants()` in `livekit-engine.ts` lists the local participant, then `room.remoteParticipants` in the Map's insertion
  order. That is the order LiveKit learned of each participant, which is close to join order but not guaranteed to match it
  for someone already in the room when the viewer arrives. AC-007 asks for an order everyone agrees on. Sort by
  `joinedAt` (a LiveKit participant attribute) and break ties by identity, rather than trusting the Map. Check the test
  engine (`test-media.ts`) exposes the same.
- This changes behaviour that spec 034 and spec 035 built: SESS-058 or SESS-060's atlas entry gets a `changed` line for spec
  105, as 071 did for FEED-064. Any existing test that asserts the speaker moves to second place is superseded, not deleted
  silently.
