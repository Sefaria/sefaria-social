Feature folder: av (audio and video calls, specs 034–039). Imports `lib`, `ui` and `features`; never `server`. Only
`livekit-engine.ts` imports `livekit-client`, and only `load-livekit.ts` imports it (dynamically), so readers who never join a
call download none of it. See docs/ARCHITECTURE.md and docs/design/audio-video.md.

Devices (spec 075): `device-memory.ts` keeps, in this browser, the ids of the microphone, camera and speaker last picked (never
their names), validated on read; the controller starts the pre-join step and a room entered directly from each remembered device
the browser still lists, and the default for one it does not. The chosen devices are the LiveKit room's capture and output
defaults. `media.ts`'s device members (`audioOutputs`, `switchDevice`, `activeDevice`, `onDevicesChanged`, `canChooseSpeaker`,
`audioOutputId`) are optional, so a fake that lacks them keeps working; `test-media.ts` is the fake engine the tests use.
In a call, `DeviceMenu.tsx` (a disclosure in the control bar, not a modal) lists the devices and switches through the
controller's `switchDevice`, which calls LiveKit's `switchActiveDevice(kind, id, exact)`, remembers the id and keeps it for a
reconnect; a switch that fails keeps the device in use. A broadcast's view-only viewer gets the speaker only, listed when the
panel opens. When the browser's devices change (`onDevicesChanged`, LiveKit's `MediaDevicesChanged`) the controller lists them
again; a device in use that is gone gives way to the browser's default of its kind (or the first listed), not remembered, so the
one picked is still tried next time. "In use" is the device the controller knew before the change, since LiveKit may already
have moved off one that went away when it emits the event. What happened to a device is the controller's `deviceNotice()`
(`unplugged`; `lost`: no other device of the kind could be used; `denied`: the browser blocks it; `unavailable`: busy or gone),
shown by `DeviceMenu.tsx` in a live region above the controls. A failed switch is reported as `{ kind: "device_<kind>_<reason>" }`
only: no device name or id, in reports or logs.

Coming into a room (spec 115): `call-record.ts` keeps, in this tab's sessionStorage, whether the person is in a room's call (with
their microphone and camera) or left it, so a reload can tell; the controller writes it for a room's call only. `call-tabs.ts`
asks this browser's other tabs whether the same person is already in the call. Both are read by `features/room/arrive.ts`.

The room's side window (spec 115) runs the call with the same buttons: `CallButton.tsx` with `controls` shows Join call, or, while
the viewer is in this room's call, `RoomCallControls.tsx` (`Controls.tsx` in its short form). That is in the call panel's chunk,
loaded through `CallSlot.tsx`, so the entry does not carry it.

The enlarged screen (spec 101) and the faces over it (spec 110): `screen-stage.tsx` draws a modal dialog beside the call window.
`FacesPanel.tsx` lies over the share's row of that dialog, inside the element that goes full screen, and draws the window's own
tiles (`<Tiles faces>`: at most four, no shared screens, none of the window's controls) or, hidden, the pill's avatars
(`PillFaces`). Whether the faces are hidden and in which corner they sit (`faces-panel.ts`) is React state in `useScreenStage`:
it lasts for the call, through a reconnect, and is not stored. The panel's handle moves it: dragged (`use-faces-drag.ts`,
snapped by `window-geometry.ts` over the share's row) or from a menu of the four corners. `video-visibility.ts` is the one owner
of whose video the call receives: the union of the window's tiles, the enlarged screen's participant and the faces.
