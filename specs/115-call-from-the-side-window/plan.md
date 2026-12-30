# Plan for spec 115

## Approach

Entering a room and joining its call meet in one place instead of in each button. The room controller says when the viewer came
into a room and whether a press or an address brought them (`onEntered`). `features/room/arrive.ts`, started by the persistent
mount, listens: it asks the rooms API whether the room offers calls and whether the viewer owns it, and calls the existing
`CallController.enter`. `enterRoom` keeps its own earlier call to `enter`, so Start, Join and Enter connect as early as today;
`enter` for a room already being entered does nothing.

What must survive a reload is one small record per room in this tab (`sessionStorage`, validated on read): in the call, with
the microphone and camera as they are, or left. The call controller writes it; `arrive.ts` reads it and forgets a room once the
viewer is out of it. Other tabs of the browser are asked over a `BroadcastChannel` before joining.

The side window renders the call's `Controls` in a short form (Microphone, Camera, Leave call), from the call panel's lazily
loaded chunk, so the entry does not grow by them.

## Risks

| Risk                                                         | Answer                                                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| A microphone opens without a press                           | An address alone joins with both off for everyone; tests assert the connect options            |
| Two tabs or devices push each other out of the call in turns | T-001 lands first: a duplicate identity ends the call here                                     |
| Someone who left is pulled back in                           | The record is written on Leave call and read before every automatic join; tested over a reload |
| Existing tests assert the opposite (034/AC-010)              | The specs change first, in commits of their own; the tests follow                              |
| The entry's size budget                                      | Controls stay in the lazy chunk; `npm run surface:budget`                                      |

## Test strategy

| Criterion      | Test                                                                          | Why it fails today              |
| -------------- | ----------------------------------------------------------------------------- | ------------------------------- |
| AC-001, AC-002 | `app/src/surface/room-call.test.tsx`: card, Enlarge, address                  | no connection is made           |
| AC-003, AC-007 | same file: the options the engine is connected with                           | no connection is made           |
| AC-004         | same file: leave, enlarge, reload; leave the room and come back               | the last step does not join     |
| AC-005         | `call-controller.test.ts` (moved elsewhere), `room-call.test.tsx` (other tab) | the call goes to reconnecting   |
| AC-006         | `room-call.test.tsx`, beside the same steps with calls on                     | the second half does not join   |
| AC-008         | `room-call-controls.test.tsx`                                                 | the side window has no controls |
| AC-009         | `e2e/room-call.spec.ts` (CI: needs LiveKit)                                   | the call is not joined          |

## Tasks

### T-001 One person, one connection to a call

- Criteria: AC-005
- Depends on: none
- Verify: `npm test -- call-controller machine livekit-engine`, `npm run typecheck`
- Completes: SESS-087

LiveKit's duplicate identity ends the call with the reason `elsewhere`, a line that says so and Rejoin, instead of reconnecting.

### T-002 Coming into a room joins its call

- Criteria: AC-001, AC-002, AC-003, AC-004, AC-005, AC-006, AC-007
- Depends on: T-001
- Verify: `npm test -- room-call call`, `npm run test:arch`, `npm run typecheck`
- Completes: SESS-088

`onEntered` on the room controller, the tab's record of the call, the question to other tabs, and `arrive.ts`. The way the case
of 29 December happens goes into the pull request.

### T-003 The side window runs the call

- Criteria: AC-008, AC-009
- Depends on: T-002
- Verify: `npm test -- room-call-controls room-window`, `npm run build:surface`, `npm run surface:budget`
- Completes: SESS-089

The short form of `Controls` in the room's side window, and the browser journey.
