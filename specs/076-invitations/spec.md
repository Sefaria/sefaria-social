---
id: "076"
title: Invite people to a session, a chavruta or a shiur, and see who accepted or declined
status: proposed
features: [ROOM-057, API-081]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [room-lobby, notifications, api]
risk: high
contract_impact: api-minor
---

## Problem

A member can tell people about a room by @handle or email (specs 058, 059) and by sharing its link (specs 011, 044), and the
person told sees "Rachel invited you to Daf Yomi" with a Join button in Activity. But an invitation has no answer: the invitee
cannot say no, nobody can see whether the people invited are coming, and `room_invites` rows (the rate-limit ledger) are deleted
after two days. Every room is also the same kind of thing, while people invite each other to three different things: a session
(a group learning together), a chavruta (two partners) and a shiur (a lesson someone teaches).

## Acceptance criteria

- AC-001 WHEN a person starts a room THE SYSTEM SHALL let them say what it is: a session (the default), a chavruta or a shiur;
  the owner SHALL be able to change it in the room's settings; rooms that exist today SHALL be sessions. The lobby SHALL show the
  kind under the title, and the invitation SHALL name it ("Rachel invited you to the chavruta Bava Metzia 21").
- AC-002 WHEN a member invites a person by @handle (spec 058), or an invited address belongs to a Sefaria account (spec 059), THE
  SYSTEM SHALL keep an invitation for that person and room with the status `pending` until the person answers, kept as long as
  the room; inviting someone again who declined SHALL make the invitation `pending` again (the once-a-day notification rule of
  spec 058 is unchanged). Someone already in the room is answered `member` and gets no invitation, as today.
- AC-003 WHEN the invitee opens Activity THE SYSTEM SHALL show, beside a pending invitation, Join and Decline buttons; Join SHALL
  accept the invitation, make them a member and enter the room (spec 049), and Decline SHALL mark it declined without joining;
  once answered the row SHALL say "Accepted" or "Declined" instead of the buttons. This replaces spec 058 AC-002's Join, which
  opened the lobby for a second Join there; an invitation from before this spec (none kept) keeps that Join.
- AC-004 WHEN a person joins a room any other way (its link, the lobby's Join) and has a pending invitation to it THE SYSTEM SHALL
  mark that invitation accepted.
- AC-005 WHEN the owner, or a member who sent invitations, opens the room's Invite people card THE SYSTEM SHALL list the people
  invited, each with their status (Waiting, Accepted, Declined) and when they answered: the owner sees everyone invited to the
  room, any other member only the people they invited themselves. The list is read when the card opens and after each invite.
- AC-006 THE SYSTEM SHALL let only the invitee answer an invitation: answering someone else's invitation, or one that does not
  exist, is answered 404 `invitation.not_found` (so ids cannot be probed); answering twice with the same answer is idempotent;
  a declined invitation can still be accepted later, an accepted one cannot be declined (leave the room instead). Deleting the
  room deletes its invitations; deleting a user (the user-deleted webhook) deletes every invitation they sent or received.
- AC-007 THE SYSTEM SHALL make the new controls usable by keyboard alone, with accessible names that include the room's title
  ("Join Bava Metzia 21", "Decline Bava Metzia 21"), announce an answer politely, and give every new label in English and
  Hebrew.

## Out of scope

- Who sends an invitation email (open PRs #45 and #46 move that from Resend to Sefaria); this spec changes nothing about email
  delivery. An email invitation to an address with no account stays a link: the person joins with it, and no status is kept,
  because Social keeps no addresses (spec 059).
- Making rooms closed (decision 0008: rooms stay link-open; an invitation tells, it does not admit).
- Telling the inviter in Activity when someone answers (the status is in the Invite card).
- Linking a shiur-kind room to a published shiur (spec 063); scheduling (spec 077).

## Notes for the planner

- A new table `room_invitations` (room_id → rooms on delete cascade, invitee_user_id, inviter_user_id, status
  pending|accepted|declined, created_at, responded_at, unique (room_id, invitee_user_id)); `room_invites` stays the short-lived
  ledger for limits. `rooms.kind` text not null default 'session' with a check.
- `tellPerson` in `services/invites.ts` writes the invitation in the same transaction as the notification; `joinRoom` marks it
  accepted. `NotificationDto` gains `invitation: { id, status } | null` and `room.kind`.
- Endpoints: `POST /api/v1/invitations/{invitationId}/accept` (answers the room, as `POST /rooms/{id}/members` does),
  `POST /api/v1/invitations/{invitationId}/decline` (204), `GET /api/v1/rooms/{roomId}/invitations`.
- `POST /api/v1/rooms` and `PATCH /api/v1/rooms/{roomId}` accept an optional `kind`; `RoomDto` gains `kind`.
