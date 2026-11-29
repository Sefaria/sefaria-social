---
id: "059"
title: "Invite by email from the same bar: a Sefaria user is told in Social, anyone else gets Sefaria's email with the link"
status: approved
features: [ROOM-056]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [room-lobby, api]
risk: high
contract_impact: api-minor
---

## Problem

The invite bar (spec 058) takes handles. The owner also wants email addresses: someone with a Sefaria account is told in Social,
like a handle; anyone else gets an email with the room's link. Social does not know anyone's email (the sign-in token carries
none) and cannot send email today. Sefaria already sends email (anymail with Mailchimp Transactional, from
`Sefaria <hello@sefaria.org>`, the same way it sends collection invitations); the owner decided that Social's email goes through
that system, sent by Sefaria (decision 0015), not a provider of Social's own.

## Acceptance criteria

- AC-001 WHEN an invitation's entry is an email address and Social's calls to Sefaria are configured THE SYSTEM SHALL, after
  answering, send Sefaria the address, the room's id and title, the inviter's name and their interface language
  (`POST <SEFARIA_INTERNAL_URL>/room-invites`, signed with `SEFARIA_INTERNAL_SECRET` like the deletion webhook); when Sefaria
  names an active account that is not the inviter and not in the room it SHALL add the same `room_invite` notification as a
  handle does
- AC-002 WHEN Sefaria has no active account with the address THE SYSTEM (Sefaria) SHALL send one email to it through Sefaria's
  own email system, in the inviter's interface language, saying who invited them, the room's title and its link (built by
  Sefaria from the room id), with every value escaped; Social SHALL ask Sefaria about an address at most once in 24 hours,
  whatever the room or the inviter, and Sefaria SHALL email it at most once in 24 hours
- AC-003 THE SYSTEM SHALL answer every email entry `invited` at once, before Sefaria is asked, so neither the answer nor its
  time tells the caller who has an account; it SHALL keep no email address, only a hash keyed with a server secret, and SHALL
  remove invitation rows after two days
- AC-004 WHILE `SEFARIA_INTERNAL_SECRET` is not set THE SYSTEM SHALL answer every email entry `unavailable` without asking
  Sefaria, and the bar SHALL say that inviting by email is not available here; handles work as before
- AC-005 WHEN Sefaria fails, refuses or takes more than 10 seconds THE SYSTEM SHALL log it without the address and leave the
  other entries unaffected; an inviter may invite at most 100 addresses a day, and the hourly limit of spec 058 counts email
  entries too, both counted under one lock per inviter so requests sent together cannot pass them

## Out of scope

- Claiming an invitation when the invitee later signs up (the link is enough: rooms are link-open); bounces, complaints and
  suppression (Sefaria's email system handles those for all its email).

## Notes for the planner

- Sefaria side (Sefaria-Project `reader-next`, the `social/` app that holds everything Sefaria serves for Social; its README
  sets the route shapes): `POST /api/social/internal/room-invites`, `X-Sefaria-Signature: sha256=<HMAC(SOCIAL_INTERNAL_SECRET,
raw body)>`, body `{email, room_id, room_title, inviter_name, lang}` (at most 2 KB). It answers 200 `{"user_id": n}` for an
  active account (found with `get_user(email)`, never by username: the username is a hash), or 202 `{"emailed": true}` after
  queueing a Celery task that sends the email through anymail/Mandrill; 400 malformed, 401 bad signature, 503 not configured.
  The link is `DOMAIN_MODULES[lang]["library"]/social/r/<room_id>`.
- Social keeps no email provider and no email template.
- Delivery runs in Social's server process after the answer; a server stopped in between loses that one call (the address is
  still counted for the day). A queue on the row (decision 0014) is the next step if that matters.
