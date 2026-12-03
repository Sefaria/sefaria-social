# Plan: places in presence (spec 067)

## Approach

Three layers, each its own task, in order.

1. **Protocol and room** (`packages/session`). `protocol.ts`: `Place = { ref: string }`; `status` gains `at?: Place | null`;
   `participants` entries gain `at: Place | null`; new room → client `{ type: "moved"; id; at }`. `room.ts`: each member
   holds `at` (null on join); `parsePresence` reads `at` leniently: a valid place or null is kept, anything else (wrong type,
   over 200 characters, control characters) is treated as absent, so the status still counts against the rate limit and
   its `following`/`away` still apply, while the room keeps the last good place (AC-004). `handlePresence`: if `following` or
   `away` changed, broadcast the full list (which now carries places); else if only the place changed, broadcast `moved`;
   else nothing (AC-003). Leaving already broadcasts the list without the member (AC-008).
2. **Client** (`packages/session/src/client.ts`, `incoming.ts`). New options: `place?: (snapshot) => string | null` (which
   ref is this reader's place) and `report?: (name) => void`. The client subscribes to its `publicView` of the API; on each
   change it recomputes the candidate place and sends it in a `status` after 500 ms of quiet (trailing), one message per
   settled change (AC-001). The place sent is null while the reader follows someone (status `live`/`leader-away`), while
   `canPublish()` is false (the viewer is not in the room's reader context), on a private page (the public view shows the
   last public snapshot, so the client also checks `isPrivateUrl` on the real URL), and when no segment ref is found
   (AC-002). `incoming.ts` parses `moved` and the `at` of participants; an invalid presence message is dropped and
   `report("room_message_invalid")` is called once per client (AC-005). A `moved` replaces the one entry (a new array, so
   `useSyncExternalStore` sees it). A public `breakAway()` lets the app put a follower on their own before it moves the
   reader (AC-007). App wiring: `place.ts` exports `anchorRef(snapshot)` (the first panel's `sefaria.scroll` ref, the anchor
   spec 048 already reads); `sessions.ts` passes it and `host.report`.
3. **UI** (`PresenceList.tsx`, `controller.ts`, `FollowBar.tsx`, `RoomLobbyPage.tsx`, strings). Each other person's entry
   gets a place line: a `ReaderRefLink`-style link to the ref (text in `<bdi dir="auto">`), or the existing "following X"
   (AC-006). Activating it calls `controller.goTo(roomId, ref)`: `client.breakAway()`, then `host.reader.commands.go` to a
   one-panel workspace on the ref (AC-007). Follow keeps its label and `aria-pressed`.

## Risks

- The relay runs `room.ts` in its Durable Object: the relay tests (`npm run test:relay`) must still pass; the new message is
  additive, and old clients ignore `moved` (their `parseRoomEnvelope` returns null for an unknown presence type).
- A busy scroller: the debounce plus the room's change-only rule plus the existing per-connection limit bound the traffic.
- Privacy: places pass through the same `publicView` as the follow stream, plus the `canPublish` gate.

## Tests (each fails on the base for an assertion reason)

- AC-003, AC-004, AC-008: `room.test.ts` (moved sent once, no-op silent, bad place kept, rate-limit count, list on join,
  leave removes) — the base has no `moved`/`at`.
- AC-001, AC-002, AC-005: `client.test.ts` with fake timers (one status after a scroll burst; null on search, while
  following, without `canPublish`; invalid `moved` reported once and ignored), `place.test.ts` (`anchorRef`).
- AC-006, AC-007: `PresenceList.test.tsx` (place line, link activation calls `onGo`), `controller` test for `goTo`, and
  `e2e/room-places.spec.ts` (two personas on the harness: B's `localMove` with a `sefaria.scroll` anchor at Genesis 12:3
  shows in A's list; A activates it, A's location is Genesis 12:3 and A is on their own).
