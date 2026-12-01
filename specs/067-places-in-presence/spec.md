---
id: "067"
title: In a room you see where each person is reading, and can go there
status: proposed
features: [SESS-076, SESS-077]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [presence, session, room-lobby]
risk: normal
contract_impact: none
---

## Problem

In a room, the presence list says who is here, whom each person follows and who is away, but not where anyone is reading.
Someone reading on their own is invisible as a place: to see it you have to follow them, which moves your own reader. The
room cannot tell you either: a reader's place travels only on the state channel, and only to the people who follow them
(`packages/session/src/client.ts`). This spec carries one short place per person in the room's presence, and shows it in the
list with a way to go there once. It is step B of `docs/plans/segment-presence.md`; the circles beside segments (step C) and
the reader's decoration contract (step A) are separate specs and build on this one.

## Acceptance criteria

- AC-001 WHILE a member is in a room and not following anyone, WHEN their reader settles on a segment (the reading-line
  anchor of the first text panel), THE SYSTEM SHALL send that segment ref to the room as their place within 1 s of settling,
  and send one message per settled change, not one per scrolled segment
- AC-002 WHEN a member is on a private page (search, sign-in, register, password, any page under /social), is following
  someone, or their reader shows no text, THE SYSTEM SHALL send their place as none; a place is only ever a segment ref, never
  a URL, a version, search words or panel layout
- AC-003 WHEN a member's place changes, THE SYSTEM SHALL send every member of the room that one change (a `moved` message
  naming the member and the place), and include each member's place in the full participant list sent on join and
  reconnect; WHEN the place is the same as the one the room holds, THE SYSTEM SHALL send nothing
- AC-004 WHEN a member sends a place that is not a string, is longer than 200 characters or contains control characters,
  THE SYSTEM SHALL drop it (the room keeps the last good place) and count every place message against the connection's
  existing presence rate limit; WHEN a status arrives without a place, THE SYSTEM SHALL keep the place the room holds
- AC-005 WHEN a `participants` or `moved` message from the room fails validation in the client, THE SYSTEM SHALL ignore it,
  keep the list as it was, and report one `room_message_invalid` error
- AC-006 WHILE a room's presence list is shown (the lobby and the room window), THE SYSTEM SHALL show under each other
  person's name their place ("Genesis 12:3"), or "Following <name>" when they follow someone, or nothing when their place is
  none, updating within 1 s of the room's change; places and names are rendered as text with `dir="auto"`
- AC-007 WHEN the viewer activates another person's place in the list, THE SYSTEM SHALL take the viewer's reader to that ref
  once without following that person; if the viewer was following someone, they are then on their own (the spec 048 rule for
  moving away); the Follow button keeps its spec 014 behaviour, with a constant label and `aria-pressed`
- AC-008 WHEN a member leaves the room or their connection closes, THE SYSTEM SHALL remove their place from every other
  member's list along with their entry

## Out of scope

- Circles beside segments in the text (step C of the plan) and the reader's segment-decoration contract (step A).
- A switch to hide one's place: in this spec, joining a room shares your place with that room's members, as it already shares
  whom you follow. Revisit with step C if the owner wants it.
- One place per panel: a reader with several text panels sends the first panel's place only.
- A Hebrew label for the place: the list shows the reader's English segment ref, with `dir="auto"`, in both interfaces.
- Any change to Django, the server's API or the database: places live only in the room (the relay's Durable Object).

## Notes for the planner

- Protocol (`packages/session/src/protocol.ts`): `status` gains an optional `at: { ref: string } | null`; `participants`
  entries gain `at`; a new room → client `{ type: "moved"; id; at }`. Additive: same `PROTOCOL_VERSION`, extend
  `protocol.contract.test.ts`. The room (`room.ts`) already broadcasts nothing for a no-op status
  (`room.test.ts` "broadcasts nothing for a presence status that changes nothing"); `moved` follows the same rule.
- Validation: `incoming.ts` (client side) and the room's envelope parser; refs are opaque strings, never parsed by the relay.
- Source of the place: the `sefaria.scroll` moment slice, read through `publicView` (`packages/session/src/outgoing.ts`), the
  same anchor `app/src/features/session/place.ts` uses for spec 048. Debounce trailing ~500 ms; always send on join and
  reconnect.
- UI: `app/src/features/presence/PresenceList.tsx` (used by `RoomLobbyPage` and `FollowBar`). "Go there" uses
  `host.reader.commands` (R1: never `history`/`location`). Strings in English and Hebrew.
- The relay deploys with the session package; check `packages/relay` tests still pass with the new message.
- Tests: room unit tests (moved, no-op, bad place, rate limit, leave), client tests (debounce, private page → none, following
  → none, invalid message), PresenceList test, and an e2e on the test relay with two personas: B scrolls to Genesis 12:3 and
  A's list says so; A clicks it and A's reader is at 12:3 and not following B.
