# Plan: spec 101, anyone in a call can enlarge a shared screen to fill the window or the whole screen

## Approach

Client only: no server, contract, routing or database change. Three tasks, one after the other, each a working step: the
button and the dialog, then what happens around it (the share ending, the folded window), then fullscreen and the browser
journey.

An earlier build is on pull request 72 (branch `b/074-full-screen-share`, against `main`). Builders may read it for its
traps; nothing is merged from it, and its handle fix for the call window is not part of this spec.

### The button and the dialog (`Tiles.tsx`, `CallPanel.tsx`, new `screen-stage.tsx`) (AC-001, AC-002, AC-005, AC-009, AC-010)

- `CallPanel` keeps one piece of state: whose screen is enlarged (a participant id or none) and the button the viewer came
  from. It hands an `enlarge(participantId, button)` function down through a small context (`screen-stage-context.ts`).
  `Tiles` draws the Enlarge button on a screen tile only where that context exists, so tiles used elsewhere are unchanged.
- The button is a real `<button>` in the tile's corner, named with whose screen it is (`Enlarge Dana's screen`), at least
  24 px with a focus ring, drawn for the sharer's own tile too.
- `screen-stage.tsx` is the dialog: a `<dialog>` opened with `showModal()` (the repository's overlay rule), sized to the
  viewport. It is rendered by `CallPanel` beside `CallFrame`, not inside it, so it is not a child of the floating window.
  It holds the share (`object-fit: contain`), whose screen it is, Back to the call, and the existing `Controls`.
- The `Video` element in `Tiles.tsx` is exported and reused, with a `fit` prop; the media's `attach` already accepts a
  second element for the same track, and works for the viewer's own share.
- Closing: the dialog's `cancel` event (Escape) and Back both clear the state and call `focus()` on the remembered button.
  The tile was never removed, so "its tile, unchanged" needs no work beyond not touching it.
- Nothing opens the dialog but the button (AC-009); the state is local to the viewer and is never sent anywhere.
- Strings in English and Hebrew in `strings.ts`; the dialog takes `dir` from the interface language and uses logical
  properties only.

### Around the dialog (`video-visibility.ts`, `screen-stage.tsx`) (AC-006, AC-007, AC-008)

- Today `Tiles` alone calls `media.setVisible(ids)`, and clears it when it unmounts (the pill). A new module,
  `video-visibility.ts`, becomes the only caller: the tiles report their ids, the dialog reports its one id, and the module
  gives the media the union. `Tiles` and the dialog each report on mount and change and withdraw on unmount.
- So with the window folded and the dialog open the union is the sharer alone (AC-007), and when the dialog closes the
  union is empty again (AC-008).
- When the enlarged participant has no screen any more (stopped, left, removed: in all three the participant's `screen`
  goes false or the participant disappears from the list), `CallPanel` leaves fullscreen if it is in it, clears the state
  and writes "<name> stopped sharing their screen" into a polite live region that lives outside the dialog, so it is
  still there to be read after the dialog closes. The name is taken before the participant is gone.
- The viewer's own share is never in `setVisible` (it is local); the dialog for it reports nothing.

### Fullscreen and the browser journey (`screen-stage.tsx`, `e2e/screen-share.spec.ts`) (AC-003, AC-004, AC-010)

- A Full screen button, drawn only when `document.fullscreenEnabled` is true. It calls `requestFullscreen()` on the
  dialog's content element and `document.exitFullscreen()` to leave; the label follows `fullscreenchange`, so the
  browser's own Escape (which the page never sees as a key) flips it back too.
- In fullscreen the browser takes Escape, so the dialog stays (AC-003). A `cancel` that arrives while
  `document.fullscreenElement` is set is prevented, so no browser closes the dialog on that first Escape.
- One Playwright journey on the real stack: A shares (Chromium's fake capture), B enlarges, goes fullscreen and back,
  returns with Escape, A enlarges her own, A stops and B's dialog closes with the announcement.

## Risks

| Risk                                                                                      | What the plan does                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The enlarged share goes black when the window folds to the pill                           | One module owns `setVisible` and sends the union of the tiles' ids and the dialog's id. A test folds the window with the dialog open and reads what the fake media was told.                 |
| Video keeps arriving after the dialog closes over a pill                                  | The dialog withdraws its id on close and unmount; the same test closes the dialog and expects an empty list.                                                                                 |
| Escape in fullscreen closes the dialog instead of only leaving fullscreen                 | `cancel` is prevented while `document.fullscreenElement` is set; the label follows `fullscreenchange`. Covered in the component test and, with a real browser, in the journey.               |
| The announcement is lost because its live region was inside the dialog that just closed   | The live region belongs to `CallPanel`, outside the dialog, and is present before the text changes.                                                                                          |
| Focus is lost when the Enlarge button is gone at close (the sharer stopped, tile removed) | On a normal close focus returns to the button. When the share ended and the button no longer exists, focus goes to the call window's section, which gets `tabindex="-1"` for this.           |
| A modal dialog makes the rest of the page inert, so the call's controls must be inside it | The dialog renders the existing `Controls` component itself; the test presses Leave call and the microphone from inside it.                                                                  |
| The dialog does not cover the reader's header inside the real reader                      | A modal `<dialog>` is in the browser's top layer, above every stacking context. Checked in the harness only; inside `reader-next` it is not run by this build, and the pull request says so. |
| jsdom has no `showModal` or fullscreen                                                    | The component tests stub both on the prototype, as the repository's other dialog tests do, and assert our calls and state. The real behaviour is asserted in Chromium by the journey.        |
| The fake screen capture does not work on CI's Linux runner                                | The same launch flags ran green in CI for the earlier attempt. If capture is refused there, the build stops with `ci-red` after two fixes; the plan does not swap the journey for a mock.    |
| Spec 100 (invitations) is being built at the same time and also edits `strings.ts`        | Both add lines and neither changes the other's; whichever lands second merges `dev` first. No shared component.                                                                              |
| Earlier tasks' tests are not tagged, so the atlas entry ends with one test file           | Every task tags its test file `@feature SESS-083` and lists it in the atlas entry in the same pull request; `factory atlas` fails otherwise.                                                 |

## Test strategy

| Criterion | The test that proves it, and why it fails today                                                                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `app/src/surface/screen-stage.test.tsx`: with a sharer and a viewer in the fake media, each one's screen tile has a button named for the sharer. Fails today: the tile has no button.                                           |
| AC-002    | Same file: pressing Enlarge opens a `dialog` that is modal, holds the sharer's screen video, the name, Back to the call and the four controls, with focus inside. Fails: no dialog.                                             |
| AC-003    | Same file: Full screen calls `requestFullscreen` on the content and reads Exit full screen after `fullscreenchange`; leaving keeps the dialog. `e2e/screen-share.spec.ts` reads `document.fullscreenElement`. Fails: no button. |
| AC-004    | Same file: with `document.fullscreenEnabled` false the dialog has no Full screen button and Back and the controls work. Fails: no dialog.                                                                                       |
| AC-005    | Same file: Escape (`cancel`) and Back each close the dialog, `document.activeElement` is the Enlarge button, the screen tile is still there. Fails: no dialog.                                                                  |
| AC-006    | Same file, three cases (stops, leaves, removed): `exitFullscreen` is called, the dialog closes, the live region holds the sharer's name. Fails: no dialog and no such text.                                                     |
| AC-007    | Same file: with the dialog open, fold the window to the pill; the fake media's last `setVisible` holds the sharer. Fails today: `Tiles` unmounts and sends an empty list.                                                       |
| AC-008    | Same file: then close the dialog; the last `setVisible` is empty. Fails: there is no dialog to close, so the test cannot reach the state.                                                                                       |
| AC-009    | Same file: a share starts with two viewers mounted and no dialog exists; after one enlarges, nothing is sent through the media or the API. Fails: no Enlarge button to press.                                                   |
| AC-010    | Same file in Hebrew: the three controls carry the Hebrew strings and the dialog has `dir="rtl"`. Fails: the strings do not exist.                                                                                               |
