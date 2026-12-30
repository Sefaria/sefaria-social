# Plan: spec 110, the faces stay in view over an enlarged shared screen, and can be tucked away

## Approach

Client only: no server, contract, routing or database change, and no new dependency. The faces are drawn a second time,
inside the dialog's own element, by the components the call window already uses. Three tasks, one after the other, each a
working step: the two seams the panel needs, then the panel with Hide and Show, then moving it and the browser journey.

The owner's decision of 2026-12-24 stands: the panel starts open, at the top inline-end corner, floating over the share.

### What the code is today (read on `dev` after specs 104, 105 and 106 landed)

- `screen-stage.tsx` draws the modal `<dialog>`. The element that goes fullscreen is its child `stageContent`, a grid of
  three rows: the bar (title, Full screen, Back to the call), the share, the call's controls. Whatever must be seen in
  fullscreen has to be inside `stageContent`.
- `CallPanel.tsx` renders the dialog beside `CallFrame`, not inside it, so the dialog is outside the call window's size
  context. The call window stays mounted behind the dialog, with its tiles.
- `Tiles.tsx` draws the tiles and is the one caller of `setTilesVisible`; when it unmounts it withdraws its list. It reads
  how many tiles to draw from the call window's size context, draws a screen tile (with Enlarge) for anyone who shares, the
  owner's menu and the follow-click. `tileOrder` is the viewer first, then the others in arrival order (spec 105). The
  viewer's own camera is mirrored (spec 104) and a camera-off tile shows the photo over the initials (spec 106).
- `video-visibility.ts` is the one owner of what the call receives. It keeps two lists per call, the window's tiles and the
  dialog's one participant, and sends `media.setVisible` their union. `setVisible` is per participant: it turns all of that
  person's video on or off, camera and screen together.
- `Pill.tsx` draws the folded window: a recording badge, up to four avatars with a speaking outline and "+N", the
  microphone and Expand.
- `window-geometry.ts` already has the corner arithmetic (`snap`, logical corners, `Dir`), with the call window's place
  kept in `localStorage` under one key.
- Each camera tile registers its `<video>` in `tile-registry.ts` for the recorder's compositor, which takes the first
  registered element per participant.

### The two seams (`video-visibility.ts`, `Tiles.tsx`, `Pill.tsx`) (AC-003, AC-006)

- `video-visibility.ts` gets a third asker, `setFacesVisible(media, ids)`, next to the tiles and the stage. The media gets
  the union of the three. Without it a second `Tiles` would overwrite the window's list and, on unmount, empty it.
- `Tiles` gets one optional prop, `faces`. With it the component draws the faces panel's tiles: at most four whatever the
  window's size, "+N" for the rest, no screen tile and so no Enlarge, no owner's menu and no follow-click, and it reports
  to `setFacesVisible` instead of `setTilesVisible`. Everything else (order, names, muted mark, speaking ring, mirror,
  photo) is the same code, so the panel inherits specs 104, 105 and 106 with no copy.
- `Pill.tsx` exports its avatar row (the avatars and "+N") as `PillFaces`; `Pill` uses it, unchanged to the eye. The
  collapsed panel uses the same row.

### The panel, Hide and Show (new `FacesPanel.tsx`, `faces-panel.ts`, `faces.module.css`; `screen-stage.tsx`, `CallPanel.tsx`, `strings.ts`) (AC-001, AC-002, AC-004, AC-006)

- `FacesPanel` is rendered by `ScreenStage` inside `stageContent`, after the bar and before the share in the document, so
  it is in the fullscreen element (AC-002) and in the dialog's focus order after Back to the call.
- It is positioned over the share's row only (the grid's middle row), never over the bar or the controls, by a
  `data-corner` attribute and logical CSS properties, so top inline-end is the right in English and the left in Hebrew with
  no code.
- Open, it holds a small bar (the handle and Hide faces) and `<Tiles faces>`. It is a labelled group ("Faces"), not a
  dialog of its own.
- Collapsed, it holds `PillFaces` and a Show faces button. No `Tiles` is mounted then, so its list in `video-visibility`
  is empty and the call receives only what the window and the share ask for (AC-006). The microphone, the camera, the
  share and Leave are not repeated: they are in the dialog already.
- The panel's state (`collapsed`, `corner`) is kept by `useScreenStage` in `CallPanel`, which outlives the dialog, so
  closing and enlarging again finds the same state (AC-004). It is plain React state: nothing is written to
  `localStorage`. It goes back to the default when the call ends (the view is `off`, `prejoin` or `ended`) and is kept
  through `reconnecting`.
- Focus: Hide faces moves focus to Show faces and back, so the keyboard user is never left on a removed button.
- Strings in English and Hebrew: the group's name, Hide faces, Show faces. The panel takes `dir` from the dialog.
- Colours and spacing come from the reader's tokens only (`faces.module.css` is a new CSS module).

### Moving it, and the journey (`FacesPanel.tsx`, `faces-panel.ts`, `faces.module.css`, `strings.ts`, `e2e/screen-share.spec.ts`) (AC-005, AC-007, AC-008)

- The handle is a real `<button>`. Dragged (pointer capture, a transform while moving), it snaps on release to the corner
  of the share's row nearest the panel's centre, using `snap` from `window-geometry.ts` with that row's box as the area.
  A press without a drag, or Enter or Space, opens a menu of the four corners (`role="menu"`, the existing corner names);
  Escape closes the menu and stops there, so it does not close the dialog. Each move is announced in a polite live region.
- The corner is part of the panel's state, so it is kept for the call like Hide. It never calls `savePlacement`, and the
  call window's component is not touched, so the window's place, size and pill state cannot change (AC-007).
- The handle, Hide faces, Show faces and the menu items are at least 24 px with the reader's focus ring (AC-008).
- The Playwright journey in `e2e/screen-share.spec.ts` gains a second test on the real stack: B enlarges A's share and sees
  both faces with frames arriving, goes fullscreen and still sees them, hides and shows them, drags the panel to another
  corner, and in Hebrew finds the panel on the left with its controls named in Hebrew and at least 24 px.

## Risks

| Risk                                                                                                                                   | What the plan does                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A second `Tiles` overwrites the window's video list, and on unmount empties it, so the window's tiles go black after the dialog closes | The panel reports to its own list (`setFacesVisible`); the media gets the union of three. A test mounts both, unmounts the panel's and reads what the fake media was told.                                                                                                           |
| Hidden faces keep costing video                                                                                                        | Collapsed, no `Tiles` is mounted in the panel, so its list is empty. A test folds the window, hides the faces and expects the sharer alone. With the window open behind the dialog its tiles still receive video, as spec 101 left it; the criterion says "as the call window does". |
| The panel covers Back to the call or the call's controls                                                                               | It is placed inside the share's row of the dialog, not over the bar or the controls; the journey presses Back with the panel in each top corner.                                                                                                                                     |
| The panel is invisible in fullscreen                                                                                                   | It is a child of `stageContent`, the element that goes fullscreen; the component test asserts that parent, and the journey reads it in Chromium's fullscreen.                                                                                                                        |
| The recorder draws the wrong element now that a camera has two `<video>` elements                                                      | The compositor takes the first registered element per participant, which is the window's tile when the window is open. When the window is a pill the panel's element is the only one, and it is the same track. The existing recording tests run in the last task's verify.          |
| Moving the panel moves the call window                                                                                                 | The panel has its own state and never reads or writes the window's saved place. A test compares the window's `data-size`, `data-corner` and the stored value before and after.                                                                                                       |
| Escape in the corner menu closes the whole dialog                                                                                      | The menu handles Escape itself and stops the event; a test presses Escape with the menu open and expects the dialog still there.                                                                                                                                                     |
| jsdom has no layout, so a drag cannot be measured in the component test                                                                | The component test stubs the boxes it needs and asserts the corner; the real drag and the real left and right are asserted in Chromium by the journey.                                                                                                                               |
| The same camera track attached to two elements stops one of them                                                                       | LiveKit's `attach` takes several elements (spec 101 already attaches the share twice). The journey waits for frames in the panel and in the window's tile after closing.                                                                                                             |
| Four faces on a narrow window cover most of the share                                                                                  | The panel has a fixed small width with a cap relative to the dialog, and can be hidden or moved. Resizing it is out of scope in the spec.                                                                                                                                            |
| Another build edits `strings.ts` or `Tiles.tsx` at the same time                                                                       | The changes add lines and one prop; whichever lands second merges `dev` first.                                                                                                                                                                                                       |

## Test strategy

| Criterion | The test that proves it, and why it fails today                                                                                                                                                                                                                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `app/src/surface/faces-panel.test.tsx` (the real call panel on the fake media, as `screen-stage.test.tsx`): with Dana sharing and Ruth speaking, the dialog holds a group at `data-corner="top-end"` with a tile each for the viewer, Dana and Ruth in that order, their names, and Ruth's tile marked speaking. Fails today: the dialog has no such group (the query is null). |
| AC-002    | Same file: the group is inside `[data-screen-stage-content]`, the element `requestFullscreen` is called on, and is still there after `fullscreenchange`. `e2e/screen-share.spec.ts` sees it in Chromium's fullscreen. Fails today: no group.                                                                                                                                    |
| AC-003    | `app/src/features/av/Tiles.test.tsx`: `Tiles` with `faces` and six people, one sharing, draws four tiles, "+2" and no screen tile. Fails today: the prop is ignored and the sharer's screen tile is drawn. Also in `faces-panel.test.tsx` through the dialog (fails: no group).                                                                                                 |
| AC-004    | `faces-panel.test.tsx`: Hide faces leaves avatars and a Show faces button and no tiles; Show faces brings the tiles back; after Hide, Back to the call and Enlarge again, the panel is still collapsed. Fails today: there is no Hide faces button to press.                                                                                                                    |
| AC-005    | Same file: a pointer drag of the handle released in the bottom inline-start quarter sets `data-corner="bottom-start"`; pressing the handle opens a menu with four items, and choosing one sets that corner. The journey drags for real. Fails today: no handle.                                                                                                                 |
| AC-006    | `Tiles.test.tsx`: a window `Tiles` and a faces `Tiles` on one fake media; after the faces one unmounts the media is still told the window's ids. Fails today: the unmount sends an empty list. `faces-panel.test.tsx`: window folded, dialog open, the media is told Dana and Ruth; after Hide faces, Dana alone. Fails today: Ruth is never asked for.                         |
| AC-007    | `faces-panel.test.tsx`: window at medium, bottom inline-end; enlarge, move and hide the panel, Back to the call; the window's `data-size`, `data-corner` and the stored placement are what they were. Fails today: there is no panel to move, so the test stops at the handle.                                                                                                  |
| AC-008    | Same file in Hebrew: the handle and Hide faces are buttons inside the dialog, after Back to the call in document order, with their Hebrew names, the dialog is `dir="rtl"` and the group is at `top-end`. The journey measures 24 px and that the panel's box is in the left half. Fails today: the buttons and strings do not exist.                                           |

## Tasks

### T-001 Tiles can draw as the faces panel, and the faces get their own say in what video the call receives

- Criteria: AC-003, AC-006
- Depends on: none
- Verify: `npm run typecheck`, `npm run lint`, `npm run test:arch`, `npm test -- Tiles screen-stage camera-mirror`

The two seams: `setFacesVisible` in `video-visibility.ts` as a third asker, the `faces` prop of `Tiles`, and `PillFaces`
exported from `Pill.tsx`. Nothing a person sees changes yet.

### T-002 The faces panel floats over the enlarged share, in fullscreen too, and can be hidden to a pill for the rest of the call

- Criteria: AC-001, AC-002, AC-003, AC-004, AC-006
- Depends on: T-001
- Verify: `npm run typecheck`, `npm run lint`, `npm run test:arch`, `npm test -- faces-panel screen-stage Tiles call`

`FacesPanel` inside the dialog's `stageContent`, open at the top inline-end corner, with Hide faces and Show faces, its state
kept by `useScreenStage` for the call, and its strings in English and Hebrew.

### T-003 The panel moves to any corner by drag or keyboard, leaves the call window as it was, and the journey runs in a real browser

- Criteria: AC-005, AC-007, AC-008
- Depends on: T-002
- Verify: `npm run typecheck`, `npm run lint`, `npm test -- faces-panel screen-stage Tiles call recording`, `npm run test:e2e -- screen-share call-window calls`
- Completes: SESS-086

The handle (drag, and the menu of four corners), its announcement, the sizes and focus rings, and the Playwright journey on
the real stack. It sets SESS-086 to `built` and adds the changelog line.
