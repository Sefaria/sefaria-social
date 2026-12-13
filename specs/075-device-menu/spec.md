---
id: "075"
title: Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
status: proposed
features: [SESS-082]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [call]
risk: normal
contract_impact: none
---

## Problem

A learner picks a microphone and camera only in the pre-join step (spec 034 AC-004), and only when they come in through it:
entering a room joins its call directly (spec 049) with the browser's default devices. Once in a call there is no way to change
device. A learner who joins on a laptop's built-in microphone and then plugs in a headset has to leave the call and come back,
and the speaker output cannot be chosen at all. The choice is also forgotten: next time it is the defaults again. When a device
is unplugged mid-call, or the browser blocks it, nothing says what happened.

## Acceptance criteria

- AC-001 WHILE the viewer is in a call and publishes (not a broadcast's view-only viewer) THE SYSTEM SHALL offer a "Devices"
  control beside the call's controls that opens a panel with a Microphone and a Camera chooser listing the devices the browser
  reports, the one in use selected, and a Speaker chooser WHERE the browser can route audio to a chosen output
  (`HTMLMediaElement.setSinkId`); a broadcast's viewer SHALL get the Speaker chooser only
- AC-002 WHEN the viewer picks another microphone, camera or speaker in the panel THE SYSTEM SHALL switch to it without leaving
  the call (LiveKit `switchActiveDevice`): a published microphone or camera keeps being published from the new device, one that
  is off uses the new device when turned on, and the rest of the call is untouched
- AC-003 WHEN the viewer picks a device in the panel or in the pre-join step THE SYSTEM SHALL remember it in this browser, and on
  the next call (pre-join, or entering a room's call directly) SHALL use each remembered device that the browser still lists,
  and the default for one it does not
- AC-004 WHEN the device in use is unplugged during a call (it disappears from the browser's list) THE SYSTEM SHALL switch to the
  browser's default device of that kind, show the viewer a notice naming what happened ("Your microphone was disconnected. Using
  the default microphone."), and refresh the choosers
- AC-005 WHEN switching to a device fails because the browser blocks access THE SYSTEM SHALL keep the call and the device in use,
  and show a notice that says the browser is blocking that kind of device and how to allow it; WHEN it fails because the device
  cannot be opened (busy or gone) THE SYSTEM SHALL say so and keep the device in use
- AC-006 WHEN the browser has not granted access (device names are empty) THE SYSTEM SHALL name devices "Microphone 1",
  "Camera 2" and so on, never an empty option
- AC-007 THE SYSTEM SHALL let the panel be used by keyboard alone: the Devices button says whether it is open, Escape closes the
  panel and returns focus to the button; every label is in the interface language (English and Hebrew)
- AC-008 THE SYSTEM SHALL keep device names and ids out of reports and logs (spec 034 AC-012); a report of a failed switch names
  only the kind of device and the kind of failure

## Out of scope

- Background blur and virtual backgrounds. Feasible with LiveKit's `@livekit/track-processors` (MediaPipe segmentation in a
  worker), but it is a new dependency, loads a model and WASM at run time (from a CDN unless self-hosted), and costs CPU on
  every frame; it needs its own spec with a performance budget and a decision on where the model is served from.
- Choosing devices for the recorder's mix (it mixes the viewer's own microphone track, whichever device it comes from).
- Audio processing settings (noise suppression, echo cancellation toggles) and camera resolution.

## Notes for the planner

- `media.ts` gains optional members (so fakes that lack them keep working): `DeviceList.audioOutputs`,
  `CallMedia.switchDevice(kind, id)`, `activeDevice(kind)`, `onDevicesChanged(cb)`, `MediaEngine.canChooseSpeaker()`, and
  `ConnectOptions.audioOutputId`. LiveKit 2.23: `Room.getLocalDevices(kind)`, `room.switchActiveDevice(kind, id, exact)`,
  `room.getActiveDevice(kind)`, `RoomEvent.MediaDevicesChanged`. `switchActiveDevice` with `exact` fails rather than silently
  falling back; map its errors through `asPermissionError`.
- Memory: `device-memory.ts` already keeps the owner's on/off choice (spec 049). Device ids go under their own key; ids are
  per-origin opaque strings, labels are not stored.
- The controller keeps `lastDevices` for reconnects; a mid-call switch must update it so a reconnect uses the new device.
- The panel is a disclosure inside the call window (not a modal): a button with `aria-expanded` and a group of labelled
  `<select>`s, like the tile menu (spec 039).
