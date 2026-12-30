---
id: "110"
title: The faces stay in view over an enlarged shared screen, and can be tucked away
status: proposed
features: [SESS-086]
owner: "@Sefaria/sefaria-social-owners"
story: 49924
surfaces: [call]
risk: normal
contract_impact: none
---

## Problem

Spec 101 lets anyone enlarge a shared screen to fill the window or the whole screen. While it is enlarged, the dialog covers
the call window, so the people disappear: you hear them but cannot see who is talking or how they react, and a chavruta
looking at a shared page together stops being face to face. In the 2026-12-22 meeting Zohar asked to keep seeing each other
while looking at the share, and Akiva asked for the faces window to sit above the enlarged share, with a way to minimise
it.

## Acceptance criteria

- AC-001 WHILE a shared screen is enlarged in the dialog (spec 101 AC-002) THE SYSTEM SHALL show the call's faces in a panel
  floating over the share, at the top inline-end corner by default: the camera tiles of the participants (initials or photo
  when a camera is off), in the call window's order, with names, muted marks and speaking rings
- AC-002 WHILE the dialog is in the browser's fullscreen mode (spec 101 AC-003) THE SYSTEM SHALL show the same panel over the
  share
- AC-003 WHILE the panel is shown THE SYSTEM SHALL show at most four faces, the rest counted as "+N", and SHALL NOT show the
  enlarged share's own tile in it
- AC-004 WHEN the viewer presses the panel's "Hide faces" button THE SYSTEM SHALL collapse it to a small pill showing the
  participants' avatars with speaking rings and a "Show faces" button; pressing that SHALL bring the panel back; the choice
  SHALL be remembered for the rest of the call
- AC-005 WHEN the viewer drags the panel by its handle THE SYSTEM SHALL move it and, on release, snap it to the nearest corner
  of the dialog, so it can be moved off whatever part of the share it covers; from the keyboard the handle SHALL offer the
  four corners
- AC-006 WHILE the panel is shown THE SYSTEM SHALL receive video for the faces in it, and WHILE it is collapsed to the pill or
  the dialog is closed THE SYSTEM SHALL receive video only as the call window does (spec 035 AC-011)
- AC-007 WHEN the dialog closes THE SYSTEM SHALL show the call window as it was before enlarging (place, size and pill state),
  unchanged by anything done to the panel
- AC-008 WHILE the dialog is open THE SYSTEM SHALL keep the panel and its controls inside the dialog's focus order, each
  control named in the interface language (English and Hebrew), at least 24 px, with a visible focus ring; the panel's
  default corner SHALL follow the inline-end rule of spec 035 AC-002 (right in English, left in Hebrew)

## Out of scope

- Redesigning the call window's own minimise and device controls, which were also called confusing in the meeting. That waits
  for the video design in progress (Bobby and Sam) and gets its own spec.
- Resizing the panel, and choosing which faces it shows.
- Showing faces beside the share (a split layout) rather than over it.
- The phone strip (spec 037).

## Notes for the planner

- Spec 101 is built: `app/src/features/av/screen-stage.tsx` draws the dialog and `screen-stage-context.ts` opens it from a
  screen tile's Enlarge button. The dialog is modal and, in fullscreen, only the fullscreened element and its children are
  visible. So raising the existing call window's z-index is not enough: the faces have to be rendered inside the dialog's
  element. Reuse `Tiles` and `Pill` (and `tileOrder`) rather than a second implementation.
- The call controls (microphone, camera, screen share, Leave) are already in the dialog (101 AC-002). Do not repeat them in
  the panel.
- Video cost: 101 AC-007 and AC-008 already manage the share's video with one owner for what the call receives ("the union
  of what the tiles and the dialog need"). The panel's faces join that union (AC-006).
- Spec 105 (faces stay in place) and spec 104 (own camera mirrored) change `Tiles.tsx` and are being built now. Plan this
  after they land, and the panel inherits both.
- AC-004's choice lives in memory for the call, not in `localStorage`.
- Add a `mockup.html` (reader tokens only) showing the panel over a share and the collapsed pill, in English and Hebrew.
