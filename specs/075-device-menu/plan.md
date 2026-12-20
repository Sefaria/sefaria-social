# Plan: spec 075, choose the microphone, camera and speaker from the call

## Approach

The spec was written and built once already, as one task in pull request 73 (branch `b/075-device-menu`, never approved,
never merged). This plan takes the same spec through the factory: three tasks instead of one, each with its tests first,
its own review and its own pull request into the build branch, landing on `dev`. The code on `b/075-device-menu` is a
reference the builders may read and reuse where it passes the tests and the review; it is not merged. The files it changed
under `app/src/features/av` are the same on `dev` today as they were when it was written.

The order follows what the learner sees: first the choice is remembered (through the pre-join step that exists), then the
panel that switches devices mid-call, then what happens when a device goes away or the browser refuses.

### Seams (`media.ts`, `livekit-engine.ts`, `test-media.ts`)

All new members are optional, so a fake that lacks them keeps working (the spec's note):

- `DeviceKind`; `DeviceList.audioOutputs`; `CallMedia.switchDevice(kind, id)`, `activeDevice(kind)`,
  `onDevicesChanged(cb)`; `MediaEngine.canChooseSpeaker()`; `ConnectOptions.audioOutputId`.
- LiveKit 2.23: `room.switchActiveDevice(kind, id, true)` (exact: it fails rather than falling back), mapped through
  `asPermissionError`; `room.getActiveDevice(kind)`; `RoomEvent.MediaDevicesChanged`; the speaker chosen at connect;
  `canChooseSpeaker` is `"setSinkId" in HTMLMediaElement.prototype`.
- `test-media.ts`, the fake engine, plays a device list, switching, unplugging and denial. Tests use it through the
  persistent mount, never a mock of our own modules.

### Memory (`device-memory.ts`, `call-controller.ts`) (AC-003)

`rememberedDevices()` and `rememberDevice(kind, id)` under their own storage key, next to the on/off choice of spec 049.
Only ids are stored: they are opaque strings per origin; labels are never stored. What is read back is validated (an object
of three optional strings) and anything else is ignored, and storage that throws is treated as empty. On `open` (pre-join)
and `enter` (joining a room's call directly) the controller pre-selects each remembered id the browser still lists and the
default for one it does not. `choose` in the pre-join step remembers.

### The panel (`DeviceMenu.tsx`, new; `Controls.tsx`) (AC-001, AC-002, AC-006, AC-007)

- A disclosure inside the call window, not a modal, like the tile menu (spec 039): a "Devices" button with `aria-expanded`
  and `aria-controls`, and a group of labelled native `<select>`s. Escape closes it and returns focus to the button.
- Microphone and Camera for a viewer who publishes; Speaker only where `canChooseSpeaker()`; a broadcast's view-only viewer
  gets the Speaker chooser only, and their devices are listed only when the panel opens, so spec 043's "no device is asked
  for" still holds.
- Picking a device calls the controller's `switchDevice(kind, id)`, which switches through the engine, remembers the id,
  and updates `lastDevices` so a reconnect uses the new device. A track that is off uses the new device when turned on.
- Unnamed devices (no permission yet) are shown as "Microphone 1", "Camera 2": never an empty option.
- Strings in English and Hebrew in `strings.ts`; styles in `av.module.css` with the existing tokens; logical properties so
  the panel mirrors in Hebrew. No new dependency.

### Unplugging and refusals (`call-controller.ts`, `DeviceMenu.tsx`) (AC-004, AC-005, AC-008)

- On `onDevicesChanged` the controller lists again. When the device in use is gone it switches to the browser's default of
  that kind (or the first listed), sets a notice ("Your microphone was disconnected. Using the default microphone.") and
  refreshes the choosers.
- A failed switch keeps the call and the device in use. Blocked by the browser: a notice naming the kind of device and how
  to allow it. Busy or gone: a notice that says so. The notice is in a live region so a screen reader hears it.
- A report of a failed switch is `{ kind: "device_<kind>_<reason>" }` and nothing else: no device name, no id (spec 034
  AC-012). A test reads everything the reporter received.

## Tasks

Three tasks, one at a time, in id order. See `tasks.yaml`.

| Task  | What it delivers                                                           | Criteria                       | Finishes |
| ----- | -------------------------------------------------------------------------- | ------------------------------ | -------- |
| T-001 | The device seams, the fake engine, and remembered devices through pre-join | AC-003                         |          |
| T-002 | The Devices panel: choosers, switching mid-call, names, keyboard, Hebrew   | AC-001, AC-002, AC-006, AC-007 |          |
| T-003 | Unplug and refusal notices, reports without names or ids, the atlas entry  | AC-004, AC-005, AC-008         | SESS-082 |

## Test strategy

`app/src/surface/device-menu.test.tsx` (jsdom, the persistent mount, the fake engine) holds the acceptance tests; each
fails today because the control, the memory or the notice does not exist. `e2e/devices.spec.ts` runs in CI's `e2e-harness`
job against Chromium's fake devices and a real LiveKit.

| Criterion | Test, and why it fails today                                                                                                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | In a call: a Devices button; opened, Microphone and Camera choosers list the fake devices with the one in use selected; Speaker only with support; a viewer gets Speaker only. Today: no such button                        |
| AC-002    | Pick another microphone: the fake engine received the switch, the selection follows, the call state is unchanged; with the camera off, turning it on uses the picked one. End to end: LiveKit reports the new active device |
| AC-003    | Choose a camera in pre-join, leave, open pre-join again: it is selected. Remove it from the list: the default is selected. Enter a room directly: the remembered microphone is used. Today: defaults every time             |
| AC-004    | Remove the device in use from the fake list and fire the change: the default is in use, the notice names the microphone, the chooser no longer lists the old one                                                            |
| AC-005    | The fake refuses a switch as blocked: the notice says the browser is blocking it, the old device is still selected, the call is still joined. As busy: the notice says so                                                   |
| AC-006    | A list with empty labels shows "Microphone 1", "Microphone 2", "Camera 1"; no option has empty text                                                                                                                         |
| AC-007    | The button's `aria-expanded` follows the panel; Escape closes it and focus is on the button; in Hebrew every label is the Hebrew string                                                                                     |
| AC-008    | After a blocked and a busy switch, everything the reporter received holds the kind and the reason and contains no device label and no device id                                                                             |

Unplugging cannot be played with Chromium's fake devices, so AC-004 is proved in jsdom only.

## Risks

| Risk                                                                          | What the plan does about it                                                                                                           |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| The old branch's code is reused without being checked                         | Each task writes its tests first and goes through the independent review and CI like new code; the branch is a reference, not a merge |
| `switchActiveDevice` behaves differently when a track is muted or unpublished | The end-to-end test switches in a real call; the jsdom test covers a track that is off                                                |
| A remembered id no longer exists (permission reset, another machine)          | Only ids the browser still lists are used; otherwise the default (AC-003), with a test                                                |
| A device name or id reaches a report or a log                                 | Reports carry the kind and the reason only; a test reads everything the reporter received                                             |
| A broadcast's viewer is asked for a device                                    | Their devices are listed only when the panel opens, and only the speaker; spec 043's tests keep passing                               |
| Storage is unavailable or holds something else                                | What is read is validated and anything else ignored; a throwing storage is treated as empty                                           |
| The speaker chooser appears where the browser cannot route audio              | It is shown only when `setSinkId` exists; a test with and without it                                                                  |
| Pull requests 72 (spec 074) and 75 (spec 078) change the same call files      | They are not on `dev`; whichever is built later is built on top of this one, so the conflict is resolved in a build, not in a merge   |
| This is the first build that lands on `dev` (spec 092)                        | If landing is refused, the build stops with the reason and the owner is told; the build branch stays as it is                         |
