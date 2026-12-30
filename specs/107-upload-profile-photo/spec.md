---
id: "107"
title: A learner uploads a profile photo in Rooms and it becomes their Sefaria photo too
status: proposed
features: [IDENT-109]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [settings, profile, identity]
risk: high
contract_impact: none
---

## Problem

A learner with no photo on Sefaria has no way to add one from Rooms: they would have to find Sefaria's own profile editor,
which most never open. Zohar asked in the 2026-12-22 meeting for a learner to be able to upload a headshot in their Rooms
profile and, when they do, for it to become their Sefaria photo as well, so there is one photo for one person. Spec 106 shows
the Sefaria photo throughout Rooms. This spec lets the learner set it from Rooms. Sefaria stays the only place the photo is
stored.

## Acceptance criteria

- AC-001 WHEN a signed-in learner opens `/social/settings?tab=profile` THE SYSTEM SHALL show their current avatar (photo or
  initials, as in spec 106) with an "Upload photo" button, or "Change photo" when they have one
- AC-002 WHEN the learner picks a JPEG, PNG or WebP image of at most 5 MB THE SYSTEM SHALL show a preview of it, cropped to the
  avatar's circle, with "Save" and "Cancel"
- AC-003 WHEN the learner picks a file of another type or larger than 5 MB THE SYSTEM SHALL say why in the form, in the
  interface language, and send nothing
- AC-004 WHEN the learner presses Save THE SYSTEM SHALL send the image to Sefaria's own profile-photo upload as that learner,
  and on success SHALL show the new photo as their avatar in Rooms without a page reload
- AC-005 WHEN the upload has succeeded THE SYSTEM SHALL show the same photo on the learner's Sefaria profile, because it is the
  same stored photo, not a copy
- AC-006 WHEN Sefaria refuses or fails the upload THE SYSTEM SHALL keep the old avatar, show "Your photo couldn't be saved. Try
  again." in the interface language, and keep the picked image so Save can be pressed again
- AC-007 THE SYSTEM SHALL never store the uploaded image in Social's database or object store, and never log the image, the
  request body or any credential used to send it
- AC-008 WHEN a signed-out visitor opens the profile tab THE SYSTEM SHALL ask them to sign in through the host (R17) and offer
  no upload

## Out of scope

- Removing a photo (Sefaria's own profile editor does that).
- Cropping or zooming beyond a centred square, filters, and taking a picture with the camera.
- Photos for institution profiles.
- Any change to how Sefaria stores, resizes or serves the photo: Sefaria's upload makes 250 and 80 pixel square copies, as
  today.

## Notes for the planner

- Depends on spec 106 (the `picture` field and the photo avatar). Build 106 first.
- Sefaria's upload is `POST /api/profile/upload-photo` (`reader/views.py` `profile_upload_photo`), a multipart `file`,
  authenticated by Django's session, and subject to Django's CSRF check. It answers `{ urls: [big, small] }` or `{ error }`,
  with status 200 either way. Validate the answer with zod and treat `error` as failure (AC-006).
- There are two ways to send the image. (a) The surface runs on www.sefaria.org, the same origin as Django, so the browser
  can post there directly with the learner's session cookie and the CSRF token. That needs no Django change, but it is the
  surface calling Django outside the SurfaceHost contract, so check `docs/CONTRACT.md` and `.claude/rules/surface-contract.md`
  and record the choice as a decision. (b) Django accepts the social token on that endpoint. That needs a Sefaria-Project PR,
  which is a step for a person in `docs/runbooks/setup-checklist.md`. Pick one in the plan and say why. If it turns out to need
  a host-contract member, stop: that is a spec change (`contract_impact`).
- After success, the new URL reaches `users.img` only with the learner's next token (spec 106 AC-006). For AC-004, show the
  returned `big` URL locally at once rather than waiting.
- `risk: high`: this sends a credential-bearing request on the learner's behalf. The security rules apply
  (`.claude/rules/security.md`): no logging of bodies or headers, size and type checked in the browser and again by Sefaria.
- The form lives with the name and bio fields in `app/src/features/profile/ProfileForm.tsx` (spec 025 AC-006). Hebrew
  strings are needed for every new label and message.
