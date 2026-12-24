---
id: "112"
title: In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
status: proposed
features: [HOST-013, SESS-087]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [presence, host-integration, session]
risk: high
contract_impact: host-minor
---

## Problem

Two people learning together in a room point at words. In the 2026-12-22 session Akiva selected a phrase in Shulchan Arukh
with his cursor and asked Zohar whether he could see it; he could not. Today a room shares each member's place, down to the
verse (specs 067 and 068: a circle beside the verse), but not the words they are pointing at. A havruta needs "look at
these three words" to work without reading them aloud.

Social cannot do this alone. It talks to the reader only through the SurfaceHost contract, which has no way to learn what
the viewer has selected and no way to mark words inside a verse; the decoration slot of SurfaceHost 1.3 sits beside the
text, not in it. This spec asks for a contract minor that adds both, pins it, and uses it: what one member selects in the
room's reader is shown to the other members as a highlight on the same words, with that member's circle beside the verse.

## Acceptance criteria

- AC-001 WHEN the pinned host contract is updated THE SYSTEM SHALL carry a SurfaceHost minor with two optional members: one
  that reports the viewer's current selection inside segment text, and one that marks ranges of words inside segments; with
  the reader commit it came from and its hashes recorded, the conformance check passing and `factory doctor` passing
- AC-002 WHILE a member is in a room's reader context, WHEN they select text inside one or more segments and the selection
  has been still for 300 ms THE SYSTEM SHALL send the room that selection as segment refs with a language and a start and
  end position in each, and never the selected text itself
- AC-003 WHEN another member's selection arrives and the viewer's reader shows those segments in the same language and
  version THE SYSTEM SHALL highlight exactly those words within 1 second, in that member's colour, without moving the
  viewer's page, changing the viewer's own selection or changing what a copy of the text contains
- AC-004 WHEN the viewer's reader shows those segments in a different language or version, so the positions cannot be
  matched THE SYSTEM SHALL mark the whole segment lightly in that member's colour instead, and never highlight the wrong words
- AC-005 WHILE a member has a selection THE SYSTEM SHALL show that member's circle beside each selected segment (spec 068's
  circle, with a highlight mark that does not rely on colour), and the circle's accessible name SHALL say they are
  highlighting and where ("Reader B, highlighting in Genesis 12:3")
- AC-006 WHEN a member clears their selection, selects elsewhere, leaves the room's reader context, leaves the room, or
  their connection drops THE SYSTEM SHALL remove their highlight for everyone within 1 second
- AC-007 WHEN a member selects anything that is not segment text (the header, a side panel, the call window, a note, a
  search box), or selects text while not in a room's reader context THE SYSTEM SHALL send nothing
- AC-008 THE SYSTEM SHALL accept from one member at most one selection at a time, covering at most 10 segments, each ref and
  position validated on the relay and again on receipt; anything else is dropped and the member's earlier highlight removed
- AC-009 WHEN the host does not offer the two new members THE SYSTEM SHALL send and draw no highlights, report nothing, and
  leave places and circles (specs 067 and 068) working as today
- AC-010 WHEN tests and the harness run THE SYSTEM SHALL offer both new members on the fake host, behaving as the reader's,
  with a way for a test to make a selection and to read which ranges are marked, and a way to build a host without them
- AC-011 WHEN a member follows another member THE SYSTEM SHALL show the followed member's highlights like anyone's, and a
  follower's own selection SHALL be shared like anyone's

## Out of scope

- The reader's side: reporting the selection, drawing a range inside a verse, and the contract text. That is a
  `reader-next` pull request in Sefaria-Project, agreed by the reader's owner; this spec pins what it publishes and cannot
  be built before it.
- Highlights that stay after the selection is cleared, saved highlights, and notes on a highlight.
- Highlights in a recording's replay and in a broadcast. The recorded timeline does not carry them in this spec.
- Showing a highlight to someone who is not on that page (no scrolling to it, no notice).
- Matching words across languages or versions (AC-004 marks the verse instead).
- Hiding one's own highlights from the room.

## Notes for the planner

- Model this on spec 068, which pinned SurfaceHost 1.3 for the circles: re-pin with the `contract-sync` skill
  (`packages/host-contract/pinned/**` is protected, hence `risk: high`), check for the members and never for the minor
  number alone, and extend the architecture test that forbids querying the reader's markup. `docs/plans/segment-presence.md`
  is the plan that spec followed; this feature wants the same kind of page before the reader's pull request is written.
- A shape to propose to the reader's owner, not a decision: `reader.selection: { get(): SegmentSelection | null;
  subscribe(cb): Unsubscribe }` where a selection is a list of `{ ref, lang, versionKey, start, end }` in positions the
  reader defines over a segment's plain text; and on `reader.segments`, a range layer
  `ranges(id): { set(marks: { ref, lang, versionKey, start, end, tone }[]): void; dispose(): void }`. The reader decides
  how to draw (the CSS Custom Highlight API is only newly available across browsers, so it needs the fallback the browser
  support rule asks for). The reader, not social, decides whether a range matches what it shows (AC-003 against AC-004).
- Transport: the selection travels like a place (spec 067): a presence field in `packages/session/src/protocol.ts`,
  validated on the relay with the same character rules as a place, sent only on change. It is moment-scoped and never
  personal: R13 and R14 hold, and nothing about display settings is sent beyond the language and version the positions
  refer to.
- The selection is never sent as text (AC-002): the receiving reader already has the words. That keeps the message small
  and means no user-chosen string crosses the relay.
- Colour: reuse the per-person tone the circles use (`toneOf`). The highlight must pass contrast with the text on it in
  both themes, and the circle's highlight mark must not rely on colour (AC-005).
- A mockup is needed before the plan is approved: `mockup.html` beside this spec, tokens only, showing two members'
  highlights in one verse, an overlap, the whole-verse fallback, and Hebrew.
- Likely two builds if the plan passes eight tasks: the contract pin with the fake host first, then transport and drawing.
