---
id: "101"
title: Anyone in a call can enlarge a shared screen to fill the window or the whole screen
status: proposed
features: [SESS-083]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [call]
risk: normal
contract_impact: none
---

## Problem

When someone shares their screen in a room's call, everyone sees it only as a tile in the small floating call window (spec 034
AC-006, spec 035). A page of a sefer, a slide or a source sheet shared that way is too small to read. The only way to make it
bigger is to resize the whole call window, which also enlarges every face and still leaves the share a fraction of the screen.
Viewers need to look at the shared screen large, and then go back to the call as it was.

## Acceptance criteria

- AC-001 WHEN a participant's screen share is shown as a tile THE SYSTEM SHALL show on that tile an "Enlarge" control (a real
  button, named with whose screen it is) to every participant, the sharer included for their own share
- AC-002 WHEN a viewer presses Enlarge THE SYSTEM SHALL open the shared screen in a modal dialog that fills the browser window
  over Social and the reader, showing the share as large as fits with its aspect kept and nothing cropped, the name of whose
  screen it is, a "Back to the call" button, and the call's own controls (microphone, camera, screen share, Leave call), and
  SHALL move focus into the dialog
- AC-003 WHEN the dialog is open in a browser that allows fullscreen THE SYSTEM SHALL show a "Full screen" button; pressing it
  SHALL put the dialog's content into the browser's fullscreen mode, the button then reading "Exit full screen"; pressing it
  again, or the browser's own Escape, SHALL leave fullscreen and keep the dialog open
- AC-004 WHEN the dialog is open in a browser that does not allow fullscreen THE SYSTEM SHALL show no "Full screen" button,
  and everything else in the dialog SHALL work
- AC-005 WHEN the dialog is open and not in fullscreen and the viewer presses Escape or "Back to the call" THE SYSTEM SHALL
  close it, return focus to the Enlarge button it came from, and show the share again as its tile in the call window, unchanged
- AC-006 WHEN the share being shown stops (the sharer stops sharing, leaves the call, or is removed) THE SYSTEM SHALL leave
  fullscreen if it was in it, close the dialog, and announce in a polite live region whose share ended
- AC-007 WHILE the dialog is open THE SYSTEM SHALL keep receiving the sharer's screen video even if the call window is
  collapsed to the pill or the share's tile is not among the tiles the window shows
- AC-008 WHEN the dialog closes THE SYSTEM SHALL receive video again only for the tiles the call window shows (spec 035
  AC-011), so an enlarged share that was closed costs no video while the window is a pill
- AC-009 WHEN a share starts THE SYSTEM SHALL show it as a tile and SHALL NOT open the dialog by itself; each viewer enlarges
  for themself, and one viewer's enlarging changes nothing for anyone else
- AC-010 THE SYSTEM SHALL label every new control in the interface language (English and Hebrew), and the dialog SHALL lay
  out right to left in Hebrew

## Out of scope

- Recording the shared screen. The recorder composites camera tiles only (spec 041); a shiur's video has no share in it, so a
  replay has nothing to enlarge. Recording screen shares is its own spec.
- A presenter mode: the room's owner showing one share enlarged to everyone. This spec is per viewer only.
- Opening the dialog automatically when a share starts.
- Two shares side by side, and zoom or pan inside the share.
- Any new layout for phones. The phone strip (spec 037) gets the Enlarge button on a screen tile only where it already shows
  one.
- The handle fix that the earlier, unmerged attempt carried (a press on the call window's handle starting a text drag on
  Linux Chromium). It is a separate defect in spec 035's window and is not part of this spec.

## Notes for the planner

- An earlier build of this exists on pull request 72 (old spec 074, never agreed, far behind `dev`). It is context only: read
  it for its traps, build from `dev`.
- `app/src/features/av/Tiles.tsx` draws screen tiles (`data-participant-screen`); its `Video` attaches through the media
  interface with source `"screen"`, for the local participant too (the sharer's own preview). The dialog needs the same track
  on a second element.
- `media.setVisible(ids)` (`app/src/features/av/media.ts`) enables video only for the ids it is given. Today only `Tiles`
  calls it, on every change, and clears it on unmount (the pill). The dialog must add its one participant to that set
  (AC-007) and take it out again (AC-008): one place should own the call, taking the union of what the tiles and the dialog
  ask for.
- The dialog belongs to the persistent call (`CallPanel`), outside `CallFrame`, so collapsing the window to the pill does not
  close it.
- `.claude/rules/styling-i18n.md`: an overlay is a `<dialog>` opened with `showModal()`; Escape fires `cancel`. In fullscreen
  the browser takes the first Escape to leave fullscreen, which is why AC-003 and AC-005 differ.
- Fullscreen: `element.requestFullscreen()`, `document.exitFullscreen()`, `document.fullscreenEnabled`, `fullscreenchange`
  are Baseline widely available. iPhone Safari has no element fullscreen; AC-004 covers it. No polyfill.
- No server, contract or routing change: nothing here reads or writes the URL (R1), and the enlarged state is not shared.
- The browser journey needs a real screen share: Chromium's fake capture (`--auto-select-desktop-capture-source`) worked for
  the earlier attempt.
- `mockup.html` shows the tile's button and the dialog.
