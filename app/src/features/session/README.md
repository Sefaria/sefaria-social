Feature folder: session. Imports `lib`, `ui` and `features`; never `server`. See docs/ARCHITECTURE.md.

The room window (`FollowBar.tsx`) shows Join call, or the call's own controls while the viewer is in the room's call (spec 115);
both come from `features/av/CallButton.tsx`.

`selection.ts` hands the session client what the viewer has selected, from the reader's SurfaceHost 1.4 `reader.selection` (spec 112):
positions, never words. In a room only, not in a broadcast. The others' selections are in the client's state, `selections`.
