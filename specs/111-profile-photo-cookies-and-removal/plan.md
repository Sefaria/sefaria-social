# Plan: spec 111, a profile photo is fetched without cookies, and a removed photo stops showing

## Approach

Two small, independent changes: one on the server, one in the two components that draw a photo.

### T-001 A removed photo is cleared by the learner's own requests, never by a stand-in (AC-004, AC-005)

- `app/src/server/services/person-profile.ts` has one entry point, `ensurePersonProfile(db, identity)`, used both for the
  caller's real identity (profiles, posts, invites, Claude assets, a shiur its teacher makes) and for a stand-in built in
  `shiurim.ts` for a recording's owner (`picture: null`). Its `refreshDisplay` therefore guesses: a null photo only
  refreshes the name. That guess is why a removed photo stays.
- The plan makes the difference explicit. `ensurePersonProfile(db, identity)` is for the caller only and refreshes the
  whole display row, so a token without a photo clears it (the same write `upsertDisplay` in `users.ts` already does; it
  calls that). A new `ensureProfileOfUser(db, userId, name)` finds or creates the profile and does not touch the display
  row at all. `shiurForRecording` in `shiurim.ts` calls the new one.
- Tests, real Postgres: in `app/src/api.profiles.int.test.ts`, a learner with a saved photo sends a token without one on
  `GET /api/v1/profiles/me`, and a second viewer then reads `picture: null` (AC-004); the existing test that calls
  `ensurePersonProfile` with a null photo and expects the photo kept is rewritten against `ensureProfileOfUser`. In
  `app/src/api.recording-shiur.int.test.ts`, a recording whose owner has a saved photo is finished by the stale path, with
  no request from the owner, and the owner's `picture` is unchanged (AC-005).

### T-002 Photos are requested without credentials (AC-001, AC-002, AC-003)

- `app/src/ui/Avatar.tsx` and `ParticipantPhoto` in `app/src/features/av/Tiles.tsx` (used by the tile and by `Pill.tsx`)
  add `crossOrigin="anonymous"` to the `<img>`; `referrerPolicy="no-referrer"`, `loading="lazy"` and the empty `alt`
  stay. With that attribute the browser sends no cookies and shows the image only when the host answers with
  `Access-Control-Allow-Origin`; otherwise the `error` event fires and the existing handler leaves the initials (AC-002).
  The unit tests in `Avatar.test.tsx` and `Tiles.test.tsx` that assert the attribute is absent flip.
- `e2e/profile-photo.spec.ts`: a learner whose token carries a photo on a test host. The browser is given a cookie for
  that host. With the host answering with `Access-Control-Allow-Origin`, the photo shows on the profile, on a call tile
  and in the pill, and the request the page made carries no `Cookie`, no `Authorization` and no `Referer` (AC-001,
  AC-003). With the host answering without it, the initials show and there is no broken image (AC-002).
- `docs/features/features.json`: IDENT-110 becomes `built` with its tagged tests; IDENT-108 gets a `changed` line; one
  `CHANGELOG.md` line.
- AC-003 for Sefaria's real photo host cannot be proved by a test in this repository: it depends on the bucket's CORS
  rule. `docs/runbooks/setup-checklist.md` has the check as a step for a person, with the command. T-002 must not be
  promoted to main until that step is ticked (see Risks).

## Risks

| Risk                                                                                                                                                     | What the plan does                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sefaria's photo bucket does not answer with `Access-Control-Allow-Origin`, so after T-002 every photo falls back to initials                             | A person runs the check in `docs/runbooks/setup-checklist.md` before approving the build; if it fails, the bucket gets a CORS rule first. The fallback is initials, never a broken page |
| A browser that already cached a photo from a request without CORS may reuse it for the new request and fail it, if the host does not send `Vary: Origin` | The checklist step also asks for `Vary: Origin`. Where it is missing, affected viewers see initials until their cached copy expires; nothing breaks                                     |
| Older accounts have photos on other hosts that may refuse                                                                                                | They fall back to initials (AC-002). How many cannot be counted from this repository; the rooms database holds the addresses if a count is wanted                                       |
| A caller of `ensurePersonProfile` that is really a stand-in is missed, and wipes someone's photo                                                         | Every call site is listed above and checked in T-001; only `shiurForRecording` builds an identity for someone else, and the AC-005 test covers it                                       |
| The learner's photo is cleared only when they next open Rooms                                                                                            | Stated in the spec's out of scope; no change here                                                                                                                                       |

## Test strategy

| Criterion | Test that proves it, and why it fails today                                                                                                                                                                                                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `e2e/profile-photo.spec.ts`: the photo request has no `Cookie` header though the browser holds one for that host. Fails today: the cookie is sent. `Avatar.test.tsx`, `Tiles.test.tsx`: `crossorigin` is `anonymous`. Fail today: they assert it is absent                                          |
| AC-002    | `e2e/profile-photo.spec.ts`: a host without the CORS header gives initials and no broken image. Fails today: the photo shows, because nothing asks for CORS                                                                                                                                         |
| AC-003    | `e2e/profile-photo.spec.ts`: a host with the CORS header shows the photo on a profile, a tile and the pill. Passes only together with AC-001's assertion; the real bucket is the checklist step                                                                                                     |
| AC-004    | `api.profiles.int.test.ts`: a token without a photo on `GET /api/v1/profiles/me` clears a saved photo. Fails today: the photo is kept                                                                                                                                                               |
| AC-005    | `api.recording-shiur.int.test.ts`: a recording finished without its owner's request leaves the owner's photo. Fails only if T-001 is done wrongly; it guards the change. `api.profiles.int.test.ts`: `ensureProfileOfUser` does not write the display row. Fails today: the function does not exist |
