# End-to-end tests

L4a (plan 5.5): Playwright journeys on the harness (`harness/`), projects `desktop` and `phone`, each journey in English and
Hebrew. `npm run test:e2e` builds the surface and the harness, then serves them with `harness/serve.mjs` (port 3300). The
real-reader lane (L4b) is a later milestone. Playwright tests are not run by `prove-red` (it runs Vitest only).

## Rooms (P3)

`e2e/rooms.spec.ts` is P3's exit journey: two browser contexts in one room. Playwright starts `e2e/stack/start.ts` as a
second web server: a fresh Postgres database (`E2E_DATABASE_URL`, default `postgres://localhost:5432/sefaria_social_e2e_test`;
the name must contain "test"), an RSA key generated per run behind a local JWKS on port 3299, the built Start server on
3200 and the relay under `wrangler dev` on 8787. Tests mint persona tokens with that key (`e2e/stack/tokens.ts`) and hand
them to the harness's fake host. `e2e/reader/` holds the same journey for the real reader (L4b), disabled until A1 merges.

## Calls (spec 040)

`e2e/calls.spec.ts` puts two learners in one room's call, on the desktop and phone projects, with Chromium's fake camera and
microphone. The stack (`e2e/stack/start.ts`) starts LiveKit in development mode: the `livekit-server` binary when it is on the
PATH (macOS: `brew install livekit`), otherwise the `livekit/livekit-server` container. LiveKit advertises the machine's own
network address, because Chromium gathers no loopback ICE candidates.

`e2e/room-call.spec.ts` (spec 115) opens a room's reader address and is in its call without a press, runs the call from the room's
side window, leaves it there and reloads; and has the same person come in from a second browser, which ends the first one's call.

- On macOS, Chromium launched from a sandboxed tool cannot capture its fake microphone (`getUserMedia({ audio })` never
  resolves), so the journey joins with the microphone off there and records that audio and mute were not checked. Linux (CI)
  checks them; `E2E_CALL_AUDIO=1` forces them on. `e2e/room-call.spec.ts` turns the microphone on and has no such way round, so it
  needs a browser that can capture it.
- Ports can be moved off a developer's own servers: `E2E_API_PORT`, `E2E_RELAY_PORT`, `E2E_JWKS_PORT`, `E2E_LIVEKIT_PORT`,
  `E2E_OUTAGE_API_PORT`.

## Shared highlights (spec 112)

`e2e/shared-highlights.spec.ts` (desktop only): real selections made with the mouse in one learner's page, and what the others' pages
draw. Each page notes at every frame what it draws, and when its own selection last changed, so "within a second" is the difference
between two noted moments, whatever the test runner is doing. Showing, clearing, going out of the reader and closing the page are each
timed three times, the last two from just before the test asks for them, and the median holds the limit: one stall of the machine does not
fail it, code that is too slow does. A connection that dies without closing is not part of the journey. The unit tests hold the same second with the test relay.

## A recording through an outage (spec 108)

`e2e/recording-outage.spec.ts` (desktop only) starts an API process of its own (`e2e/stack/api.ts`, port 3420 or
`E2E_OUTAGE_API_PORT`) over the stack's database, JWKS, relay, LiveKit and asset store, kills it for 25 seconds while a room's call is
being recorded, and starts it again. The journeys beside it use the stack's own API and notice nothing. The process ends with the
test, also when the test fails or its worker dies.
