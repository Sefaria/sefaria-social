# Plan: spec 074

## Approach

- `app/src/features/av/video-visibility.ts` (new): the one place that turns "ids the tiles show" plus "the id the stage shows"
  into `media.setVisible(union)`. `Tiles` reports its ids there instead of calling `setVisible` itself; the stage adds its own.
- `app/src/features/av/screen-stage.tsx` (new): a small context (`ScreenStageContext`: `enlarge(participantId, from)`) and the
  `ScreenStage` dialog. `CallPanel` holds the state and renders the dialog outside `CallFrame`, so the pill does not close it.
  The dialog: `showModal()` on open, `cancel` (Escape) closes it, focus returns to the Enlarge button; a wrapper element goes
  fullscreen (`requestFullscreen`), with the button text following `fullscreenchange`. It closes (leaving fullscreen) and
  announces when its participant no longer shares.
- `Tiles.tsx`: export `Video`; each screen tile gets the Enlarge button (`data-action=enlarge-screen`).
- Strings in English and Hebrew; styles in `av.module.css` with reader tokens.

## Files

`app/src/features/av/{Tiles.tsx, CallPanel.tsx, screen-stage.tsx, screen-stage-context.ts, video-visibility.ts, icons.tsx, av.module.css}`, `app/src/surface/screen-stage.test.tsx`,
`app/src/features/shell/strings.ts`, `e2e/screen-share.spec.ts`, `docs/features/**`.

## Risks

- `setVisible` refactor: tiles behaviour must stay as spec 035 AC-011 says (`Tiles` tests and the rooms e2e cover it).
- jsdom has no `showModal` or fullscreen: component tests stub them; the e2e run in Chromium covers the real thing.
- Real screen capture in headless Chromium needs `--auto-select-desktop-capture-source`/fake UI flags; the e2e uses the fake
  media engine (`test-media.ts`) where a real share cannot be started.

## Tests

- `app/src/surface/screen-stage.test.tsx` (jsdom, the persistent mount with the fake media engine): Enlarge on a remote and the local screen tile (AC-001); opening
  calls `showModal`, shows name, Back, Full screen, controls (AC-002); Full screen calls `requestFullscreen` and the label
  flips (AC-003); cancel closes and refocuses (AC-004); the participant's `screen` turning false closes and announces (AC-005);
  visibility union keeps the id with the tiles unmounted (AC-006); Hebrew labels and `dir` (AC-007).
- `e2e/screen-share.spec.ts` (Chromium): two people in a call, one shares, the other enlarges, Escape, stop sharing.
