---
id: "070"
title: A live room stays inside Social, its text beside Social's page, until the person leaves
status: approved
features: [SESS-079]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [session, room-lobby, host-integration]
risk: normal
contract_impact: none
---

## Problem

The owner wants a live room to feel like opening a post's text: the reader beside Social's page, with Social's sidebar and feed
still there, never out of Social by accident. Today Enter room navigates the reader to the room's text with
`ctx=social.room.<id>` (R9) and Social's page is unmounted; only the follow bar stays. Ordinary reader links (a book title, the
table of contents) drop the context, a link to a page Django serves (Topics, Texts in some hosts, a sheet) reloads the whole page
and ends the session, and an asset's "Open beside the text" is a bare link that does the same. The owner also asked (review of the
plan) that only an explicit action ends the session: closing a pane, Escape, opening the feed or Back inside Social change what is
shown and keep the person in the room, with a visible way back to the room.

Entering is unchanged (R9: one push of the target with the room's context); on a reader with SHL-079 the room's text then shows
beside Social with the room's page in the column. Reader-next does its half (Sefaria-Project `reader-next`, SHL-079): a room's context is beside Social's page, Social's moves between
its own pages change only the column (new history entries with the same reader address), `openBeside` keeps the room's context,
reader links keep a `social.*` context, pages Django serves open in a new tab inside one, and nothing in the reader's shell ends the
session (Escape does nothing in a room; the text's close button and a phone's floating button show Social instead).

## Acceptance criteria

- AC-001 WHILE the person is in a room THE SYSTEM SHALL treat Leave (the follow bar's Leave) as the only action that ends the
  session, and Minimise as the only one that leaves the room's text while keeping the session; both take the room's context off the
  reader's address first (a `replace` to the reader's own address without `ctx`, from the reader state's snapshot) and only then,
  when no own place was kept, move to the room's page (a `replace`), so a reader that keeps Social's pages in the column during a
  room still leaves it
- AC-002 WHILE the person is in a room and Social's page in the column is not that room's page THE SYSTEM SHALL show at the top of
  Social's layout a "Return to room" link to `/social/r/<roomId>`
- AC-003 WHILE the person is in a room and its lobby is shown THE SYSTEM SHALL show "You're in this room" in place of Enter the room
- AC-004 WHEN a person in a room opens a text or an asset beside the text from Social (a post's ref link, "Open beside the text")
  THE SYSTEM SHALL open it through the host (`openBeside` when the host has it, else `navigate` with the room's context), never as
  a full page load, and SHALL count it as the person's own move: a follower stops following until they follow again (spec 048), and
  a leader's move reaches those who follow them as any move does
- AC-005 WHEN the person is not in a room THE SYSTEM SHALL open "Open beside the text" through the host too (`openBeside` when the
  host has it, else `navigate`), so the asset comes in beside Social's page instead of replacing the document

## Out of scope

- A shiur's or a broadcast's context, the reader's own Leave or close controls (reader-next, SHL-079), and any contract change:
  every member used here exists in contract 1.1.
- Back past the entry that entered the room: it leaves the room's text for the page the person entered from, as before (R10); the
  connection and the call stay while the session is live (R12), and Enter the room returns.

## Notes for the planner

- Routing: R10 changes (Back steps through Social's pages and the reader's moves inside the room on a reader with SHL-079; Back past
  the entry is the old R10) and R12 gains the order of AC-001. Update docs/ROUTING.md and docs/CONTRACT.md (the 1.1 host's behaviour
  in a room's context, no type change).
- Deploy order: this spec before the reader's SHL-079 change. On a reader without it everything here behaves as today (the context
  comes off first, then the room's page); a reader with it and a Social build without AC-001 cannot leave a room to its page.
- `room-reader.ts` gains `localMove()`, which calls the client's local-input callbacks as the reader's own input does (the pane is
  `data-reader-state-ui`, so a click there is not input); the controller exposes it as `localMove()` for the current room.
