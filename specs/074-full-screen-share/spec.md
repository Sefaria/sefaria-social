---
id: "074"
title: Anyone in a call can enlarge a shared screen to fill the window or the whole screen
status: proposed
features: [SESS-081]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [call]
risk: normal
contract_impact: none
---

## Problem

When someone shares their screen in a room's call, everyone sees it only as a tile in the small floating call window (spec 034
AC-006, spec 035). A page of a sefer, a slide or a source sheet shared that way is too small to read. There is no way to make
it bigger other than resizing the whole call window, which also enlarges every face and still leaves the share a fraction of
the screen. Viewers need to look at the shared screen large, and then go back to the call as it was.

## Acceptance criteria

- AC-001 WHEN a participant's screen share is shown as a tile THE SYSTEM SHALL show on that tile an "Enlarge" control (a real
  button, labelled with whose screen it is) to every participant, the sharer included for their own share
- AC-002 WHEN a viewer presses Enlarge THE SYSTEM SHALL open the shared screen in a modal `<dialog>` (`showModal()`) that fills
  the browser window over Social and the reader, showing the share as large as fits with its aspect kept, the name of whose
  screen it is, a "Back to the call" button, a "Full screen" button where the browser allows fullscreen, and the call's own
  controls (microphone, camera, screen share, Leave call); focus moves into the dialog
- AC-003 WHEN the viewer presses "Full screen" THE SYSTEM SHALL put the dialog's content into the browser's fullscreen mode, the
  button then reading "Exit full screen"; pressing it again, or the browser's own Escape, SHALL leave fullscreen and keep the
  dialog open
- AC-004 WHEN the dialog is open and not in fullscreen and the viewer presses Escape or "Back to the call" THE SYSTEM SHALL close
  it, return focus to the Enlarge button it came from, and show the share again as its tile in the call window, unchanged
- AC-005 WHEN the share being shown stops (the sharer stops sharing, leaves, or is removed) THE SYSTEM SHALL close the dialog and
  leave fullscreen if it was in it, and announce that the share ended
- AC-006 WHILE the dialog is open THE SYSTEM SHALL keep receiving the sharer's video even if the call window is collapsed to the
  pill or the share's tile is not among the tiles the window shows
- AC-007 THE SYSTEM SHALL label every new control in the interface language (English and Hebrew), and the dialog SHALL work in
  right-to-left

## Out of scope

- Recording the shared screen. The recorder composites camera tiles only (spec 041); screen shares are not in a shiur's video,
  so a replay has nothing to enlarge. Recording screen shares would be its own spec.
- Pinning a share for everyone (a presenter mode the host controls), side-by-side shares, zoom and pan inside the share.
- The phone strip (spec 037) gains the Enlarge control on its tile only if a screen tile is shown there; no other phone layout
  change.

## Notes for the planner

- `app/src/features/av/Tiles.tsx` draws screen tiles (`data-participant-screen`); the `Video` component attaches through
  `media.attach(participantId, "screen", el)`, which the LiveKit engine supports for the local participant too (the sharer's
  preview). `track.attach` accepts several elements, so the tile and the dialog can show the same track.
- `media.setVisible(ids)` enables video only for the ids it is given (spec 035 AC-011), and Tiles sets it on every change and
  clears it on unmount (the pill). The dialog must add its participant to that set (AC-006): keep the two requests in one place.
- The dialog belongs to the persistent call (`CallPanel`), outside `CallFrame`, so collapsing the window does not close it.
  `.claude/rules/styling-i18n.md`: an overlay is a `<dialog>` with `showModal()`; Escape fires `cancel`. In fullscreen the
  browser takes the first Escape to leave fullscreen.
- Fullscreen: `element.requestFullscreen()` / `document.exitFullscreen()`, `document.fullscreenEnabled`, `fullscreenchange`
  (Baseline widely available; iPhone Safari has no element fullscreen, so the button is hidden there).
