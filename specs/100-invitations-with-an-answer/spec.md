---
id: "100"
title: An invited person accepts or declines an invitation to a room, and the inviter sees who answered
status: proposed
features: [ROOM-057, API-055]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [room-lobby, notifications, api]
risk: high
contract_impact: api-minor
---

## Problem

A member can tell people about a room by @handle or email (specs 058, 059), and the person told sees "Rachel invited you to Daf
Yomi" with a Join button in Activity. But an invitation has no answer. The invitee cannot say no, the inviter cannot see whether
the people they invited are coming, and the only record (`room_invites`, the rate-limit ledger) is removed after two days. For
two people arranging a chavruta this is the missing half: the one who invites has to ask again somewhere else.

## Acceptance criteria

- AC-001 WHEN a member invites a person by @handle (spec 058), or an invited email address belongs to a Sefaria account (spec
  059), THE SYSTEM SHALL keep one invitation for that person and room with the status `pending`, kept as long as the room;
  inviting again a person who declined SHALL make their invitation `pending` again and record the new inviter; a person
  already in the room is answered `member` and gets no invitation, and the once-a-day notification rule and the limits of
  specs 058 and 059 are unchanged
- AC-002 WHEN the invitee opens Activity THE SYSTEM SHALL show Join and Decline beside a pending invitation; Join SHALL accept
  it, make them a member and enter the room without a second Join in the lobby (spec 049); Decline SHALL mark it declined
  without joining; an answered invitation SHALL say "Accepted" or "Declined" in place of the buttons
- AC-003 WHEN a person with a pending or declined invitation to a room joins it any other way (its link, the lobby's Join) THE
  SYSTEM SHALL mark that invitation accepted
- AC-004 WHEN a member opens Invite people in the room's lobby THE SYSTEM SHALL list the people invited, each with Waiting,
  Accepted or Declined and, once answered, when: the room's owner sees every invitation to the room, any other member only the
  ones they sent; the list is read when the card opens and again after each send, and a member who has sent none and is not the
  owner sees no list
- AC-005 WHEN an invitation was made from an email address THE SYSTEM SHALL leave it out of the list of AC-004 until the
  invitee accepts it, so that neither the list nor its timing tells the inviter that the address has an account or whose it is
  (spec 059 AC-003)
- AC-006 THE SYSTEM SHALL let only the invitee answer: `POST /api/v1/invitations/{invitationId}/accept` answers the room as
  joining does, `POST /api/v1/invitations/{invitationId}/decline` answers 204; anyone else, or an unknown id, is answered 404
  `invitation.not_found`; the same answer twice is idempotent; a declined invitation can be accepted later; declining an
  accepted one answers 409 `invitation.already_accepted`
- AC-007 WHEN a caller sends `GET /api/v1/rooms/{roomId}/invitations` THE SYSTEM SHALL answer the invitations AC-004 and AC-005
  allow that caller, each with the invitee's id, handle and name, the status, and when it was sent and answered; a caller who
  is not a member, or an unknown room, answers 404 `room.not_found`
- AC-008 WHEN a room is deleted THE SYSTEM SHALL delete its invitations, and WHEN a user is deleted (the user-deleted webhook,
  spec 008) THE SYSTEM SHALL delete every invitation they sent or received
- AC-009 THE SYSTEM SHALL make Join and Decline usable by keyboard alone with accessible names that include the room's title
  ("Join Bava Metzia 21", "Decline Bava Metzia 21"), announce the answer in a polite live region, and give every new label and
  status in English and Hebrew, laid out by `dir`

## Out of scope

- What a room is for (session, chavruta, shiur): a separate spec, to be reconciled with spec 050's room / broadcast / just me.
- Telling the inviter in Activity when someone answers; the answer is in the lobby's list.
- A status for an email invitation to an address with no account: Social keeps no addresses (spec 059), so that person joins
  with the link and appears as a member.
- Who sends the invitation email (decision 0015, the revision of spec 059).
- Closed or invite-only rooms (decision 0008: an invitation tells, it does not admit), revoking an invitation, scheduling and
  calendars.

## Notes for the planner

- A new table `room_invitations` (`room_id` → rooms on delete cascade, `invitee_user_id`, `inviter_user_id`, `status`
  pending|accepted|declined with a check, `via` handle|email, `created_at`, `responded_at`, unique (`room_id`,
  `invitee_user_id`)). `room_invites` stays the two-day ledger for the limits (`services/invites.ts`); do not lengthen it.
- `via` is what AC-005 reads. An invitation first made by email and later repeated by handle becomes `handle`; the reverse
  stays `handle`.
- `tellPerson` / `deliver` in `services/invites.ts` write the invitation in the same transaction as the notification; the
  once-a-day rule suppresses the notification, never the invitation row. Joining (`POST /rooms/{roomId}/members`) marks it
  accepted in the join's transaction.
- `NotificationDto` gains `invitation: { id, status } | null`; a `room_invite` notification from before this spec has none and
  keeps spec 058's Join to the lobby. Additive, so **api-minor**; a surface built before this spec ignores the field.
- 404 for another person's invitation, not 403, so ids cannot be probed. The user-deleted path needs both columns covered
  (`api.user-deleted.int.test.ts` already covers `room_invites`).
- `risk: high`: a migration, and a deletion path.
- Old work for context only, not to be merged: branch `b/076-invitations` (its room kind and spec 077 are not part of this).
