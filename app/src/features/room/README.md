Feature folder: room. Imports `lib`, `ui` and `features`; never `server`. See docs/ARCHITECTURE.md.

`enter.ts` is the one press of Start, Join and Enter. `arrive.ts` (spec 115), started by the persistent mount, joins the room's
call for every other way in: a live card, Enlarge, the room's address, a reload. An address alone never turns on a microphone or
camera, and someone who left the call is not put back while they stay in the room. The
owner of a broadcast is not joined: a broadcast has a call of its own.
