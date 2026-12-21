---
id: "079"
title: A recorded session becomes a shiur that its recorder finds on their profile, shares by link, and anyone replays
status: approved
features: [SHIUR-014, API-054]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [profile, shiur, recording, api]
risk: normal
contract_impact: api-minor
---

## Problem

Recording a session works end to end: the recording becomes an asset (spec 051), it is processed into a seekable file with
chapters (052), and its page at `/social/rec/<id>` replays it in the reader for anyone holding the link, signed out included
(053, decision D2). What is missing is everything around it. Finishing a recording makes no shiur: a shiur (spec 063) exists
only if someone calls `POST /api/v1/shiurim` by hand, so the recorder's list stays empty. Nothing lists a person's shiurim:
the profile shows posts and Claude assets only, and the one way back to a recording is the room's lobby, which a person
outside the room cannot open. And neither the recording page nor the shiur page offers Share. The owner decided on
2026-12-13 that an asset stands alone and is viewed self-guided from a link or from its creator's profile; this spec makes
that true for a recorded session.

## Acceptance criteria

- AC-001 WHEN a recording is finished (it becomes ready, spec 041 AC-003) and it belongs to no shiur THE SYSTEM SHALL create,
  in the same transaction, one shiur owned by the recorder, titled with the recording's title (the room's title), with
  visibility `unlisted` (open to anyone with its link), holding that recording.
- AC-002 WHEN a recording that already belongs to a shiur is finished, or the same recording is finished twice (a retry, or the
  recorder's finish and the stale finaliser at the same moment) THE SYSTEM SHALL leave it in the shiur it has and create no
  second shiur.
- AC-003 WHEN the owner of a shiur sends `PATCH /api/v1/shiurim/{shiurId}` with a title (1 to 200 characters after trimming)
  and/or a visibility (`private`, `unlisted`, `public`) THE SYSTEM SHALL change those fields and answer the shiur; a body with
  neither field, an unknown field value or a title outside the length SHALL be answered 400 and change nothing.
- AC-004 WHEN anyone other than the owner, signed in or signed out, sends that `PATCH`, or the shiur id is unknown THE SYSTEM
  SHALL answer 404 with the same body in every one of those cases and change nothing, so the answer never says whether a
  private shiur exists.
- AC-005 WHEN anyone, signed in or not, asks `GET /api/v1/profiles/{profileId}/shiurim` THE SYSTEM SHALL answer that person's
  `public` shiurim only, newest first, each with its id, title, created time and its ready recordings (id, title, start time,
  length); `unlisted` and `private` shiurim SHALL never appear there, also when the asker is their owner; an unknown profile
  SHALL be 404.
- AC-006 WHEN a person's profile page is shown to anyone THE SYSTEM SHALL list that person's public shiurim under "Shiurim",
  each a link to its shiur page with its date and total length, and show no "Shiurim" heading when there are none.
- AC-007 WHEN a signed-in person views their own profile page THE SYSTEM SHALL also list every shiur they own under "Your
  shiurim", newest first, each with a link to its shiur page, its date and a labelled visibility choice with three options
  ("Only me", "Anyone with the link", "Public on my profile") showing the current one.
- AC-008 WHEN the owner changes that visibility choice THE SYSTEM SHALL save it at once, move the shiur into or out of
  "Shiurim" on the same page without a reload, and, when saving fails, put the choice back to what it was and say that it was
  not saved.
- AC-009 WHEN a shiur page or a recording page is shown THE SYSTEM SHALL offer Share (the existing share menu of spec 027: copy
  the link, and the system share sheet where the browser has one) carrying that page's own address.
- AC-010 WHEN someone who was never a member of the recorded room, signed in or signed out, opens a shared link to an unlisted
  or public shiur, or to its recording, and plays it THE SYSTEM SHALL replay it in the reader with the recorded video and
  audio, the reader moving to each recorded place within one second of the moment it was reached in the recording.
- AC-011 WHEN someone other than the owner opens the link of a shiur whose owner has made it private THE SYSTEM SHALL show the
  same not-found page as for an unknown shiur.
- AC-012 WHEN the "Your shiurim" list, its visibility choice or Share is used with the keyboard alone, or in a Hebrew
  interface THE SYSTEM SHALL make every control reachable and operable by keyboard with a visible focus, announce a saved or
  failed change in a polite live region, and show every label in Hebrew, laid out right to left.

## Out of scope

- Recordings finished before this change: they get no shiur and stay reachable by their recording link and from the room's
  lobby, as today (owner's answer, 2026-12-21).
- A feed card for a public shiur and telling followers about it: a separate spec, after the follows-only feed rule is shaped
  (owner's answer, 2026-12-21).
- Deleting a shiur, merging two recordings into one shiur, trimming, and a shiur's own transcript or chapters (they stay on
  the recording).
- Listing a room's shiurim in its lobby beyond what the lobby shows today.
- Changing who may open a recording page: a ready recording stays open to anyone holding its link (D2), whatever its shiur's
  visibility.
- Share to named networks (WhatsApp, LinkedIn) and embedding on another site.

## Notes for the planner

- No migration is expected: `shiurim` (with `visibility`) and `session_recordings.shiur_id` exist since spec 063. The column's
  default is `private`; AC-001 sets `unlisted` explicitly, as `POST /api/v1/shiurim` does.
- The finish path is `finishRecording` in `app/src/server/services/recordings.ts`, and the stale finaliser that finishes a
  recording whose recorder left. Both must make the shiur. For AC-002, lock the recording row (`for update` where `shiur_id` is
  null) so two finishes cannot both create one; `docs/plans/shiur.md` section 4.5 already requires finalising to be safe to run
  twice.
- The shiur needs an owner profile: reuse `ensurePersonProfile`.
- `PATCH` validates its body with a zod schema beside `ShiurVisibility` in `app/src/server/api/contracts.ts`. Ownership is
  decided on the server from the verified identity only, never from the body. The 404 of AC-004 follows spec 063's rule for
  private shiurim.
- `GET /api/v1/profiles/{profileId}/shiurim` is a new public endpoint: it needs a line in
  `app/src/server/http/public-routes.ts` saying why it is public, which a human reviewer must see (the file's own rule). It
  answers the same for every asker, so it may be cached briefly.
- "Your shiurim" reads the existing `GET /api/v1/shiurim` (the caller's own). The lists reuse the look of the Claude assets
  section (`app/src/features/profile/ClaudeAssets.tsx`).
- Share is `app/src/features/share/ShareMenu.tsx`. Build the address through the host (R1); do not read `location`.
- For AC-010 the browser test can check audio by `webkitAudioDecodedByteCount` (Chromium) and the file's `A_OPUS` track;
  whether it is audible depends on the browser's fake microphone, which macOS sandboxes refuse.
- The unmerged branch `b/078-recorded-assets` (pull request 75) built an earlier form of this against `main`; it is context
  only and is not to be merged.
