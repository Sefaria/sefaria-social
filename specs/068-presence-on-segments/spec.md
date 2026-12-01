---
id: "068"
title: In a room's reader, a small circle beside a verse shows who is reading there (SurfaceHost 1.3 decorations)
status: proposed
features: [HOST-010, SESS-078]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [presence, host-integration, session]
risk: high
contract_impact: host-minor
---

## Problem

Spec 067 carries each room member's place (a segment ref) and lists it in the room window. Reading with others, the place
that matters is in the text: when I am on Genesis 11 and a friend is on Genesis 12:3, I want to see a mark beside 12:3 as I
read, live, without opening a list. Social cannot draw beside the reader's verses: it talks to the reader only through the
SurfaceHost contract and may not touch the reader's markup. The reader's SurfaceHost 1.3 adds an optional member for this,
`reader.segments` (decoration layers: the reader places a slot beside each segment and hands the surface an element in it).
This spec pins 1.3 in social and draws a circle per person beside the verse they are reading. Step C of
`docs/plans/segment-presence.md`.

## Acceptance criteria

- AC-001 WHEN the pinned host contract is updated THE SYSTEM SHALL carry SurfaceHost 1.3 with an optional
  `reader.segments: { layer(id, { slot: "inline-end", mount(el, ref): Unmount }): { set(refs): void; dispose(): void } }`,
  with the reader commit it came from and its hashes recorded, the conformance check passing and `factory doctor` passing
- AC-002 WHILE the viewer is in a room's reader context and the host offers `reader.segments`, WHEN another member's place
  (spec 067) is a segment the reader shows, THE SYSTEM SHALL show a circle for that member (their picture, else their
  initial) beside that segment, move it within 1 s when their place changes, and remove it when their place becomes none or
  they leave the room
- AC-003 WHEN members follow someone THE SYSTEM SHALL show no circle of their own and show the count of the followed
  person's followers in the room on that person's circle ("+2"); the viewer never sees a circle for themselves; one segment
  shows at most three circles and then one "+N" for the rest
- AC-004 WHEN a circle is shown THE SYSTEM SHALL make it a button whose accessible name gives the person, their place and,
  when they have followers, how many ("Reader B, reading Genesis 12:3, 2 following"); a member who is away is drawn hollow and
  named as away; the room's leader carries the lead mark; colour is never the only difference
- AC-005 WHEN the viewer activates a circle (click, Enter or Space) THE SYSTEM SHALL open a small popover with the person's
  name, their place and a Follow button, and move nothing; Follow follows that person as clicking them in the room window does
  (spec 048) and closes the popover; Escape or a click outside closes it, returning focus to the circle
- AC-006 WHEN the host does not offer `reader.segments` (SurfaceHost 1.0 – 1.2), THE SYSTEM SHALL draw no circles and report
  nothing; WHEN the viewer leaves the room's reader context, leaves the room, or the room ends, THE SYSTEM SHALL dispose the
  layer so every circle goes
- AC-007 WHEN tests and the harness run THE SYSTEM SHALL offer `reader.segments` on the fake host, behaving as the reader's
  (one element per rendered segment whose ref is in the set, cleanups run when it goes), with segments a test can render, and
  a way to build a 1.2 host without it
- AC-008 WHEN the architecture tests run THE SYSTEM SHALL fail on any code under `app/src` that queries the reader's segment
  markup (`[data-ref]`, `[role="group"]` selectors) instead of using `host.reader.segments`

## Out of scope

- The reader's side (the slot in each segment, the registry that fills it, the 1.3 contract text): a Sefaria-Project
  `reader-next` PR, agreed by the reader's owner. This spec pins what that PR publishes.
- Circles in a broadcast's relay room, segment actions ("discuss this"), other slots than `inline-end`.
- Hiding one's place, places per panel, Hebrew labels for the place (spec 067's choices hold).

## Notes for the planner

- Contract rules (PLAN 4.2): a minor adds optional members only; the surface checks for the member, never the minor number
  alone. Re-pin with the `contract-sync` skill (`packages/host-contract/pinned/**` is protected: hence `risk: high`).
- The circles render from the persistent mount's one React root through portals into the elements the layer hands over (no
  root per segment). Room updates go through `startTransition`. The popover renders outside the slot (the slot is clipped
  inline), in the persistent mount.
- Grouping is a pure function (`app/src/features/presence/places.ts`): participants, the viewer and the spotlight in, a map
  of segment ref to circles out (followers folded, self removed, three and "+N").
- Mockup: `mockup.html` beside this spec.
