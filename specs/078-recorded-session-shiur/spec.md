---
id: "078"
title: A recorded session becomes a shiur that its recorder finds on their profile, shares by link, and anyone replays
status: proposed
features: [SHIUR-014, API-084]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [profile, shiur-page, recording-page, api]
risk: normal
contract_impact: api-minor
---

## Problem

Recording a session works end to end: the recording becomes a public asset (spec 051), it is processed into a seekable file
with chapters (052), and its page at `/social/rec/<id>` replays it in the reader with the video and the text in step, for a
member, for anyone else signed in and for someone signed out (053). Run in a browser on 2026-12-14, every one of those steps
held. What breaks is everything around it:

- Finishing a recording makes no shiur. A shiur (spec 063) can only be made by calling `POST /api/v1/shiurim` by hand, so the
  recorder's shiur list stays empty and the shiur page never exists.
- Nothing lists a person's recordings or shiurim. The profile shows posts and Claude assets only; the only way back to a
  recording is the room's lobby, which a person outside the room cannot open.
- The recording page and the shiur page have no Share: the link works for anyone, but nothing offers it.

## Acceptance criteria

- AC-001 WHEN a recording is finished (it becomes ready, spec 041 AC-003) and it belongs to no shiur THE SYSTEM SHALL create, in
  the same transaction, a shiur owned by the recorder, titled with the recording's title (the room's title), unlisted (open to
  anyone with its link, decision D2), holding that recording; a recording already in a shiur SHALL stay where it is, and no
  recording SHALL ever make a second shiur.
- AC-002 WHEN the owner of a shiur sends `PATCH /api/v1/shiurim/{shiurId}` with a new title (1 to 200 characters) and/or a
  visibility (`private`, `unlisted`, `public`) THE SYSTEM SHALL change it and answer the shiur; anyone else, or an unknown shiur,
  SHALL get 404 and nothing changes.
- AC-003 WHEN anyone, signed in or not, asks `GET /api/v1/profiles/{profileId}/shiurim` THE SYSTEM SHALL answer that person's
  public shiurim, newest first, each with its id, title, created time and its ready recordings (id, title, start, length);
  unlisted and private shiurim SHALL never appear there; an unknown profile SHALL be 404.
- AC-004 WHEN a profile page is shown THE SYSTEM SHALL list that person's public shiurim under "Shiurim", each a link to its
  shiur page with its date and length; on the viewer's own page it SHALL also list all their own shiurim under "Your shiurim",
  each with a link, its date and a labelled visibility choice (Only me, Anyone with the link, Public on my profile) that saves
  on change and says so when it fails.
- AC-005 WHEN a shiur page or a recording page is shown THE SYSTEM SHALL offer Share (the existing share menu: copy the link, and
  the system share sheet where there is one) with that page's own address, so the person can send it.
- AC-006 WHEN someone who is not a member of the recorded room, signed in or signed out, opens the shared link and plays it
  THE SYSTEM SHALL replay it in the reader with the recorded video and audio, the reader moving to each recorded place within
  one second of the moment it was reached in the recording.
- AC-007 THE SYSTEM SHALL make every new control usable by keyboard alone, with labels in English and Hebrew.

## Out of scope

- Shiurim made from recordings before this change: they keep no shiur until their owner makes one (a backfill would publish
  nothing, since the default is unlisted, but it is left for the owner to decide).
- Deleting a shiur, merging two recordings into one shiur, and a shiur's own transcript or chapters (they stay on the recording).
- Listing a room's shiurim in its lobby, and a feed card for a new public shiur.

## Notes for the planner

- No migration: `shiurim` and `session_recordings.shiur_id` exist (spec 063).
- The finish path is `services/recordings.ts` `finishRecording`; reuse `ensurePersonProfile` so the shiur has an owner profile.
- The profile lists reuse the Claude assets section's look (`features/profile/ClaudeAssets.tsx`).
- The audio check in the browser test reads `webkitAudioDecodedByteCount` (Chromium) and the file's `A_OPUS` track; whether the
  audio is audible depends on the browser's fake microphone, which macOS sandboxes refuse (a known limit of the local run).
