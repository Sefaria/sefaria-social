---
id: "112"
title: In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
status: proposed
features: [HOST-013, SESS-090]
owner: "@Sefaria/sefaria-social-owners"
story: 49937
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

- Builds on spec 067 (a member's place in presence) and spec 068 (SurfaceHost 1.3, the circles). The reader's half is
  SurfaceHost 1.4, merged into Sefaria-Project's `reader-next` as `de7dee689a76e02e91cd9c4b415bd2ca32351f7b`
  (pull request 4405): `reader.selection` and `reader.segments.ranges`. Check for the members, never for the minor alone.
- The reader decides whether a range matches what it shows (AC-003 against AC-004), and how it is drawn. Social never
  computes or adjusts a position.
- The selection is moment-scoped and never personal: R13 and R14 hold. Nobody outside the room's members learns of it.
- `mockup.html` shows two members' highlights in one verse, an overlap, the whole-verse fallback, and Hebrew.

Chosen without asking:

- The two members are the reader's as merged: a selection is a list of parts `{ ref, lang, versionKey, start, end }`, and a
  mark is a part with a `tone`.
- `lang` follows the contract's own rule (1 to 16 characters), not only Hebrew and English: the reader also shows other
  languages.
- A selection of more than 10 segments is not shared at all, and any earlier highlight of that member goes. It is not cut to
  the first 10, which would show the others something the member did not select.
- A highlight takes its colour from the avatars' palette (`toneOf`), by the member's id in the room. A profile's avatar is
  coloured by another id, so it can differ from the colour on that member's profile. The reader sets its strength so the text
  keeps its contrast.
- A member who selected a verse in two languages is marked in both. A viewer who shows one of them sees the words marked and the
  verse washed lightly as well.
- A member with a highlight comes first among the three circles a verse can show, so the highlight can be told whose it is.
- Beside one verse nobody is shown or counted twice. The number of followers stands only on the circle beside a member's own place,
  and leaves out a follower who highlights in that verse, since they have a circle of their own there. A highlighting circle
  elsewhere has no number.
- A highlighting circle is light inside, so spec 068's hollow circle and light ring would not show on it. There, a member who is away
  has a dashed ring and the room's leader a second ring.
- A broadcast's room shares no selections (a broadcast is out of scope).
- A selection made before the member entered the room's reader, or before they went out of it and back, is not shared until it
  changes (AC-007 read strictly).
- While a selection is extended without a pause, the earlier highlight, which it normally contains, stays until 300 ms after the
  last change.
- A reader takes at most 400 marks, and a full room with the largest selections would make about 4,000. The members' highlights are
  drawn in the order they joined, up to the first one that would not fit whole: that member's and those of everyone who joined
  after them are not drawn until there is room. A member's highlight is never shown in part. It takes at least 21 other members
  highlighting at once.
- A reader takes circles beside at most 500 verses. The verses members read come first, then those they only highlight, in the order
  the members joined. When there are more, the last highlighted verses have marked words and no circle. It takes more than 100 other
  members, each reading a different verse, while about 40 of them highlight ten other verses each.
