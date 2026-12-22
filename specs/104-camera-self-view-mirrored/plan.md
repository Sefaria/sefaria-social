# Plan: spec 104, your own camera shows as a mirror, while everyone else sees you the right way round

## Approach

Client only, and CSS on two `<video>` elements: no server, contract, routing, database or track change. What is published,
what others receive and what the recorder draws stay exactly as the camera captures them; only the learner's own picture of
their own camera is drawn flipped. Two tasks: the mirror itself with its component tests, then the browser journey that reads
the real computed style in Chromium and completes the atlas entry.

### The mirror (`Tiles.tsx`, `PreJoin.tsx`, `av.module.css`) (AC-001, AC-002, AC-003, AC-004, AC-005, AC-006)

- `Video` in `Tiles.tsx` gets a `mirror` prop (default false). `Tiles` passes `mirror={p.local}` on the camera tile only; the
  screen tile and the enlarged screen dialog (`screen-stage.tsx`, spec 101) never pass it, so a screen share is never flipped,
  the sharer's own included (AC-005). The decision keys on `source === "camera"` and `local` together, not on the participant.
- A mirrored `<video>` gets the class `videoMirror` and `data-mirror=""` (so tests can find it without reading CSS modules).
  The class is `transform: scaleX(-1)`, a physical transform: it does not change with `dir`, so the Hebrew interface does not
  flip it back (AC-006). No logical property is involved.
- The pre-join preview `<video data-preview>` in `PreJoin.tsx` always shows the learner's own camera, so it always carries the
  same class and attribute (AC-002).
- Every window size draws its camera tiles through the same `Tiles` and `Video`, so small, medium, large, custom and the phone
  strip all get it from one place (AC-001). The pill draws initials, never video (spec 035 AC-011), so there is nothing to
  flip there; the test checks it shows no `<video>` at all.
- The recorder's compositor (spec 041) draws the elements in `tile-registry.ts` with `drawImage`, which reads the decoded
  frame and ignores CSS. The registered element is the very `<video>` that now carries the mirror class, so the test renders
  the tiles, takes the registered element, runs the compositor on a fake 2D context and checks that the frame is drawn with
  positive source and destination widths and no `scale` or `setTransform` call (AC-004). Nothing in the compositor changes.

### The browser journey (`e2e/camera-mirror.spec.ts`) (AC-001, AC-003, AC-005, AC-006)

- Two learners on the real stack with Chromium's fake camera, as `e2e/calls.spec.ts` joins them. Dana's own tile reads
  `getComputedStyle(video).transform` = `matrix(-1, 0, 0, 1, 0, 0)` in small, medium and large; Avi's view of Dana's tile
  and Dana's view of Avi's tile read `none`.
- Dana shares her screen (the fake capture `e2e/screen-share.spec.ts` uses): her own screen tile and Avi's view of it read
  `none`.
- With the interface in Hebrew, Dana's own tile still reads `matrix(-1, 0, 0, 1, 0, 0)`.

## Risks

| Risk                                                                      | What the plan does                                                                                                                                                        |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The mirror leaks to the screen share because both use `Video`             | Only the camera tile in `Tiles` passes `mirror`, and only for the local participant. A test renders the local learner's camera and screen tiles together and checks both. |
| The recording comes out flipped                                           | The compositor reads frames with `drawImage`, which ignores CSS. A test runs it on the registered, mirrored element with a fake context and checks no flip is drawn.      |
| A logical property or `dir` flips the picture back in Hebrew              | `scaleX(-1)` is physical. A component test in Hebrew and the browser journey in Hebrew both check it.                                                                     |
| jsdom does not apply CSS modules, so a unit test cannot see the transform | Component tests read `data-mirror`; the browser journey reads the computed `transform` in Chromium, where the CSS really applies.                                         |
| The fake camera does not deliver frames on CI's runner                    | The journey reads the computed style of the element, which does not need frames; `calls.spec.ts` already runs the same fake camera green in CI.                           |
| Spec 105 changes `Tiles.tsx` next, and spec 106 later                     | This lane builds 105 only after 104 is on `dev`; the change here is a prop and a class, small to merge around.                                                            |

## Test strategy

| Criterion | The test that proves it, and why it fails today                                                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `app/src/surface/camera-mirror.test.tsx`: the local learner's camera tile `<video>` has `data-mirror`, in small, medium and large; the pill has no `<video>`. Fails today: no element carries `data-mirror`.            |
| AC-002    | Same file: the pre-join preview `<video data-preview>` has `data-mirror`. Fails today: the preview is a plain `<video>`.                                                                                                |
| AC-003    | Same file: with Dana local and Avi remote, Dana's tile has `data-mirror` and Avi's does not. Fails today on the first half. `e2e/camera-mirror.spec.ts` reads the computed transform from both sides.                   |
| AC-004    | Same file: the registered camera element is the mirrored one, and the compositor draws it on a fake context with positive widths and no `scale` or `setTransform`. Fails today: the registered element is not mirrored. |
| AC-005    | Same file: the local learner's camera tile is mirrored while their own screen tile and the enlarged screen dialog's video are not. Fails today: the camera tile is not mirrored.                                        |
| AC-006    | Same file in Hebrew: the container has `dir="rtl"` and the camera tile still has `data-mirror`. Fails today: no mirror. The journey checks the computed transform in Hebrew.                                            |
