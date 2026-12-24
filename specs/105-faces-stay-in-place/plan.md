# Plan: spec 105, faces in the call window stay in place when someone starts speaking

## Approach

Client only: no server, contract, routing or database change. Two tasks: the order itself in the window and the pill
(`tileOrder`), then an order every client agrees on (the media engine lists the others by when they joined the call) with a
browser journey of three learners.

### The order in the window and the pill (`Tiles.tsx`, `Pill.tsx`) (AC-001, AC-002, AC-003, AC-004, AC-005, AC-006)

- `tileOrder` drops the speaking rank: the viewer first, then everyone else in the order the engine lists them. Nothing else
  ranks, so a speaker never moves (AC-002) and someone counted in "+N" stays counted there while speaking (AC-005).
- The engine already lists participants in the order they arrived (the fake in `test-media.ts` by `setRemote`'s order, LiveKit
  by `remoteParticipants` until the next task makes it exact), so a newcomer goes last and a leaver closes the gap (AC-003),
  and a rejoin, which is a new arrival, goes last (AC-004).
- `Pill.tsx` already calls `tileOrder`, so the pill follows the same rule (AC-006). Its comment and the function's comment say
  the new rule.
- `speakerFirst` (the phone strip, spec 037) is untouched: the strip still shows whoever is speaking (out of scope).
- Screen tiles still come before the faces, unchanged.
- The atlas: SESS-085 is the new entry; SESS-058 (the tiles, spec 034) gets a `changed` line naming spec 105, as spec 071 did
  for FEED-064. No existing test asserts the speaker in second place (searched: `tileOrder` is used only by `Tiles` and
  `Pill`, and no test reads the tile order), so nothing is superseded.

### An order everyone agrees on (`join-order.ts`, `livekit-engine.ts`) (AC-003, AC-004, AC-007)

- A new pure module `app/src/features/av/join-order.ts` exports `joinOrder(participants)`: sorts anything with an `identity`
  and an optional `joinedAt` (a `Date`, as LiveKit's `Participant.joinedAt` is) by `joinedAt`, earliest first, then by
  identity; one with no `joinedAt` yet goes after those that have one, by identity.
- `participants()` in `livekit-engine.ts` lists the local participant, then `joinOrder([...room.remoteParticipants.values()])`.
  `joinedAt` comes from the media server, the same for every client, so two viewers see the others in the same order
  (AC-007), whoever was already in the room when each arrived. A rejoin is a new session with a later `joinedAt`, so it goes
  last (AC-004).
- One Playwright journey on the real stack (three learners, as `e2e/calls.spec.ts` joins two): Dana, then Avi, then Ruth
  join; each reads the tiles' `data-participant` order; Dana leaves and rejoins and the others read her last.

## Risks

| Risk                                                                                                 | What the plan does                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two clients order the others differently (LiveKit's Map is in the order each client learned of them) | The engine sorts by the server's `joinedAt`, then identity, in a pure function with its own tests; the three-learner journey checks two viewers agree.          |
| `joinedAt` is missing for a participant just announced                                               | Those go after everyone with a time, by identity, and take their place on the next update; the unit test covers it.                                             |
| Spec 104 also changes `Tiles.tsx` (the mirror), and spec 106 will later                              | This lane builds 105 after 104 has landed on `dev`, from a build branch cut from it. The changes do not overlap: 104 touches `Video`, this touches `tileOrder`. |
| Removing the speaker rank hides a speaker who is past the window's limit                             | That is what the spec asks (AC-005): the speaking person stays in "+N". The test plays a fifth person speaking in the medium window and reads "+1".             |
| A three-browser journey is slow or flaky on CI                                                       | It reads only `data-participant` attributes and waits on them, with no media frames; `calls.spec.ts` already runs the same stack green.                         |
| The phone strip changes by accident                                                                  | `speakerFirst` is not touched; the component test checks the strip still shows the speaker.                                                                     |

## Test strategy

| Criterion | The test that proves it, and why it fails today                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `app/src/surface/call-tile-order.test.tsx`: with the fake engine, Ruth local and Dana, Avi, Eli remote in that order, the tiles read Ruth, Dana, Avi, Eli, asserted while Eli speaks. Fails today: Eli is drawn second.                                 |
| AC-002    | Same file: Eli, then Avi, then Dana speak in turn; the tiles read Ruth, Dana, Avi, Eli after each, and the speaker's tile has `data-speaking="true"`. Fails today: the speaker moves to second.                                                         |
| AC-003    | Same file: Noa joins and reads after Eli (with "+1" at medium), then Avi leaves and the rest keep their order; asserted while Eli speaks. Fails today: Eli is second.                                                                                   |
| AC-004    | Same file: Dana leaves and rejoins and reads last, asserted while Avi speaks; `join-order.test.ts`: a later `joinedAt` sorts last. Fails today: Avi is second, and `joinOrder` does not exist.                                                          |
| AC-005    | Same file: Noa, fifth, speaks at the medium size; the tiles read Ruth, Dana, Avi, Eli and "+1". Fails today: Noa is drawn second and Eli is counted.                                                                                                    |
| AC-006    | Same file: collapsed to the pill, Eli speaks; the avatars read Ruth, Dana, Avi, Eli. Fails today: Eli is second.                                                                                                                                        |
| AC-007    | `app/src/features/av/join-order.test.ts`: the same participants given in two different insertion orders come out in one order, by `joinedAt` then identity. Fails today: no such function. `e2e/call-tile-order.spec.ts` checks two real viewers agree. |
