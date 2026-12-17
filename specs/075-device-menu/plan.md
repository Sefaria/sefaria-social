# Plan: spec 075

## Approach

- `media.ts`: `DeviceKind`; optional `DeviceList.audioOutputs`, `CallMedia.switchDevice/activeDevice/onDevicesChanged`,
  `MediaEngine.canChooseSpeaker`, `ConnectOptions.audioOutputId`.
- `livekit-engine.ts`: list audio outputs; `switchDevice` → `room.switchActiveDevice(kind, id, true)` through
  `asPermissionError` (false → no-device); `activeDevice` → `room.getActiveDevice`; `onDevicesChanged` →
  `RoomEvent.MediaDevicesChanged`; speaker chosen at connect; `canChooseSpeaker` → `"setSinkId" in HTMLMediaElement.prototype`.
- `device-memory.ts`: `rememberedDevices()` / `rememberDevice(kind, id)` under `social.callDeviceIds`.
- `call-controller.ts`: on `open` and `enter`, pre-select remembered devices the list still has; `choose` remembers; new
  `switchDevice(kind, id)`, `activeDevice(kind)`, `deviceNotice()`, `canChooseSpeaker()`; on `onDevicesChanged` re-list, and when
  an active device is gone switch to `default` (or the first) with an "unplugged" notice; failures set a "denied"/"failed" notice
  and report `{ kind: "device_<kind>_<reason>" }` only.
- `DeviceMenu.tsx` (new): the Devices disclosure, rendered by `Controls` (Speaker only for a viewer).
- `test-media.ts`: the fake engine plays devices, switching, unplugging and denial.
- Strings (English, Hebrew), styles in `av.module.css`.

## Files

`app/src/features/av/{media.ts, livekit-engine.ts, device-memory.ts, call-controller.ts, Controls.tsx, DeviceMenu.tsx,
test-media.ts, icons.tsx, av.module.css}`, `app/src/features/shell/strings.ts`, `app/src/surface/device-menu.test.tsx`,
`e2e/devices.spec.ts`, `docs/features/**`.

## Risks

- LiveKit's `switchActiveDevice` when the track is muted or unpublished: covered by the e2e with Chromium's fake devices
  (Chromium offers one fake camera and fake microphones; unplugging cannot be played there, so AC-004 is proved in jsdom).
- Remembered ids are opaque and may not survive a browser's permission reset; then the default is used (AC-003).

## Tests

- `device-menu.test.tsx` (jsdom, persistent mount, fake engine): AC-001 (with and without speaker support, viewer), AC-002
  (switch calls the media and the selection follows), AC-003 (memory across two calls, a vanished id falls back), AC-004
  (unplug → default + notice), AC-005 (denied, busy), AC-006 (names), AC-007 (Escape, focus, Hebrew), AC-008 (report data).
- `e2e/devices.spec.ts` (Chromium + LiveKit): open Devices in a real call, the fake devices are listed, switching the
  microphone keeps the call and LiveKit reports the new active device.
