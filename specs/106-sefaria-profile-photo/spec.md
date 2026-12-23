---
id: "106"
title: A learner's Sefaria profile photo shows wherever Rooms shows them
status: proposed
features: [IDENT-108]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [profile, feed, post, notifications, call, api]
risk: normal
contract_impact: none
---

## Problem

Rooms draws every person as a coloured circle with their initials, even when they have a photo on their Sefaria profile.
A profile without a face looks unfinished, and in a feed or a call of several people, initials are hard to tell apart.
Rooms already receives the photo: Django's identity token carries a `picture` claim, which the server caches in `users.img`,
but nothing shows it. In the 2026-12-22 meeting Zohar asked for a headshot on the profile, and for the Sefaria photo to be
used when there is one. Uploading a photo from Rooms is spec 107.

## Acceptance criteria

- AC-001 WHEN a signed-in viewer calls `GET /api/v1/profiles/me`, `GET /api/v1/profiles/{profileId}` or
  `GET /api/v1/profiles?suggested=1` THE SYSTEM SHALL include for each person profile a `picture` field: the https URL of
  that person's Sefaria profile photo as last seen in their token, or `null` when they have none; institution profiles
  SHALL have `picture: null`
- AC-002 WHEN a post, a reply or an activity item is returned by the API THE SYSTEM SHALL include its author's `picture` by
  the same rule
- AC-003 WHEN a person's photo URL is known THE SYSTEM SHALL draw their avatar as that photo, cropped to the avatar's circle
  at the avatar's size, on the profile page, in Who to follow, on post cards, on a post's page, in quoted posts, in the
  composer and on the activity page
- AC-004 WHEN a person has no photo, or their photo fails to load THE SYSTEM SHALL draw the initials avatar as today, with
  no broken-image mark and no layout shift
- AC-005 WHILE a call participant's camera is off THE SYSTEM SHALL show their photo, when known, in place of the initials on
  their tile and in the pill
- AC-006 WHEN a person changes their Sefaria profile photo THE SYSTEM SHALL show the new photo once their next identity token
  reaches the Social server, with no action in Rooms
- AC-007 THE SYSTEM SHALL load avatar photos lazily with empty `alt` text (the name next to each avatar remains its label) and
  without sending the viewer's token or cookies to the photo's host

## Out of scope

- Uploading or changing a photo from Rooms (spec 107).
- Photos inside a recording: the compositor (spec 041) keeps drawing initials for cameras that are off.
- Presence circles on the text (specs 068 and 072): they stay as initials, too small for a face.
- Photos for institution profiles.

## Notes for the planner

- `app/src/server/auth/identity.ts` validates `picture` (an http or https URL, at most 2000 characters). `users.ts` upserts
  it into `users.img` on every authenticated request. AC-001 asks for https only: drop an `http:` URL to `null` when serving
  it rather than tightening the token schema.
- One component draws the avatars in the feed and profiles: `app/src/ui/Avatar.tsx`, used by PostCard, PostPage, Composer,
  QuotedPost, ProfilePage, WhoToFollow and ActivityPage. It takes `id`, `name` and `kind` today; add an optional `picture`.
  Call tiles and the pill draw initials themselves (`av/icons.tsx` `initialsOf`, `Tiles.tsx`, `Pill.tsx`). A call
  participant's picture has to come from the call token's participant metadata or from the profile. Pick one and say which
  in the plan.
- Profiles join to `users` by `user_id`. `shiurim.ts` creates person profiles with `picture: null`, which is fine, because
  the next token fills it.
- The API changes are additive (a new nullable field), so regenerate the OpenAPI client and keep older clients working.
  Validate the field with zod on the client too.
- Photo hosts: Sefaria serves profile photos from Google Cloud Storage. Use `referrerpolicy="no-referrer"` and no
  `crossorigin`, so no credentials are sent (AC-007). If the page has a Content-Security-Policy `img-src`, it must allow
  that host. Check the reader's headers before assuming.
- No new image proxy. If a photo host turns out to be blocked, that is a stop for a spec change, not a reason to add one.
