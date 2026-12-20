Feature folder: av (audio and video calls, specs 034–039). Imports `lib`, `ui` and `features`; never `server`. Only
`livekit-engine.ts` imports `livekit-client`, and only `load-livekit.ts` imports it (dynamically), so readers who never join a
call download none of it. See docs/ARCHITECTURE.md and docs/design/audio-video.md.

Devices (spec 075): `device-memory.ts` keeps, in this browser, the ids of the microphone, camera and speaker last picked (never
their names), validated on read; the controller starts the pre-join step and a room entered directly from each remembered device
the browser still lists, and the default for one it does not. The chosen devices are the LiveKit room's capture and output
defaults. `media.ts`'s device members (`audioOutputs`, `switchDevice`, `activeDevice`, `onDevicesChanged`, `canChooseSpeaker`,
`audioOutputId`) are optional, so a fake that lacks them keeps working; `test-media.ts` is the fake engine the tests use.
