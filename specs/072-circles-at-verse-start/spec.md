---
id: "072"
title: Each person's circle sits at the start of the verse they read, with initials and colour, and glides when they move
status: proposed
features: [HOST-011, SESS-080]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [presence, host-integration, session]
risk: high
contract_impact: host-minor
---

## Problem

Spec 068 draws a 16px circle with one letter in a slot after the verse, between the text and the connections dot. In a real
room it is hard to see and hard to read: the circle is too small for a name, every person is the same colour, it sits on the
far side of the verse from where reading starts, and when someone reads on it disappears and reappears instead of moving. The
person who asked for it wants every member's circle visible at the start of the verse, on the side the verse's own text starts
from (right for Hebrew, left for English), a proper circle with initials ("Akiva Berger" is AB), with room around it, and
moving smoothly between verses. The 1.3 slot is 16px wide, clipped, and at the end of the verse, so this needs a second slot
from the reader: SurfaceHost 1.4.

## Acceptance criteria

- AC-001 WHEN the pinned host contract is updated THE SYSTEM SHALL carry SurfaceHost 1.4, where a decoration layer's `slot` may
  be `"inline-start"` as well as `"inline-end"` and `reader.segments` has an optional `slots` listing the slots the reader
  offers, with the reader commit and hashes recorded, the conformance check passing and `factory doctor` passing
- AC-002 WHILE the viewer is in a room's reader and the host's `reader.segments.slots` includes `"inline-start"`, WHEN circles
  are drawn THE SYSTEM SHALL open its layer in the `inline-start` slot, so each circle is at the start of its verse on the side
  that verse's text starts from; WHEN the host offers `reader.segments` without that slot (SurfaceHost 1.3) THE SYSTEM SHALL
  keep spec 068's 16px circles in `inline-end`
- AC-003 WHEN a circle is drawn in the `inline-start` slot THE SYSTEM SHALL draw it 24px across and round, filled with that
  person's colour (the same colour their avatar has everywhere in Social) with their initials in white: the first letters of
  the first and last words of their name, one letter for a one-word name, "?" for no name, whole characters for Hebrew
- AC-004 WHEN one verse has several people THE SYSTEM SHALL stack their circles down the margin from the verse's first line, 3px
  apart, at most two circles and then one "+N" for the rest; a person's followers stay a "+N" count on that person's circle,
  placed on its outer corner where it does not cover the initials
- AC-005 WHEN a member is away THE SYSTEM SHALL draw their circle hollow (their colour as the outline and the initials); WHEN a
  member leads the room THE SYSTEM SHALL draw a second ring in their colour around their circle; the accessible names, the
  popover and Follow are as spec 068 AC-004 and AC-005
- AC-006 WHEN a person's place changes to another verse on the page THE SYSTEM SHALL move their circle from where it was to
  where it is now in one continuous motion of about 280ms, WHEN a person arrives THE SYSTEM SHALL fade their circle in, and
  WHEN the viewer prefers reduced motion THE SYSTEM SHALL do both at once with no motion
- AC-007 WHEN tests and the harness run THE SYSTEM SHALL offer both slots on the fake host with `slots`, an `inline-start` slot
  that follows each fake verse's own direction, and a way to build a 1.3 host that offers only `inline-end`

## Out of scope

- The reader's side: the `inline-start` slot in each segment (beyond the verse number where the panel has room, in the number's
  place on a phone, at the edge of running text), the 1.4 contract text and `slots`. A Sefaria-Project `reader-next` PR, agreed
  by the reader's owner. This spec pins what that PR publishes.
- Pictures in circles, choosing one's own colour, circles for the viewer themself, circles in a broadcast's relay room.
- Changing who gets a circle: spec 068 AC-003 holds (followers fold into the person they follow; never one's own).

## Notes for the planner

- Contract rule (PLAN 4.2): the surface checks for the member (`slots` includes `"inline-start"`), never the minor number.
- Colour and initials are `app/src/ui/Avatar.tsx`'s (`toneOf`, `initials`); export them, do not copy them. The tones are 3:1 or
  more on white; the initials are decorative (`aria-hidden`), the button's name carries the person.
- The move is first-last-invert-play on the individual `translate` property (Baseline widely available): remember each
  person's last on-screen rectangle, and when their circle mounts in another slot start it from there. Nothing is measured
  while no circle moved. The reader's `inline-start` slot does not clip.
- The slot's side is the reader's business (it follows the verse's own `dir`); Social uses logical properties only and never
  reads the reader's markup (spec 068 AC-008 holds).
- Mockup: `mockup.html` beside this spec (light and dark, English and Hebrew, a wide panel and a phone).
