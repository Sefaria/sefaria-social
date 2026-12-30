Feature folder: session. Imports `lib`, `ui` and `features`; never `server`. See docs/ARCHITECTURE.md.

The room window (`FollowBar.tsx`) shows Join call, or the call's own controls while the viewer is in the room's call (spec 115);
both come from `features/av/CallButton.tsx`.
