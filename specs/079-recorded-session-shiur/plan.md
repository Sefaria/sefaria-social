# Plan: spec 079, a recorded session becomes a shiur its recorder finds on their profile, shares by link, and anyone replays

## Approach

Everything the spec needs to store already exists: the `shiurim` table with its `visibility`, and
`session_recordings.shiur_id` (spec 063). No migration. The work is four steps in the order a recorder meets them: the
shiur is made when the recording finishes, the owner can change it and anyone can list a person's public ones, the profile
shows both lists, and the shiur and recording pages can be shared and replayed by someone outside the room.

The unmerged branch `b/078-recorded-assets` (pull request 75) built an earlier form of this against `main`. Builders may
read it; nothing is merged from it.

### The shiur is made on finish (`recordings.ts`, `shiurim.ts`) (AC-001, AC-002)

- One helper in `shiurim.ts`, `shiurForRecording(tx, recording)`, runs inside the transaction that makes the recording
  ready. It does nothing when the recording has a `shiur_id`; otherwise it inserts a shiur (`teacher_user_id` the
  recorder, the recording's title or the room's, `visibility: "unlisted"`) and sets `shiur_id`.
- `finishRecording` already locks the row (`forUpload` takes it `for update`) and refuses a second finish with 409, so
  the helper sees the row once.
- `finaliseStale` has no caller identity and updates many rows in one statement. It keeps that statement, takes back the
  ids it made ready with their owner and title (`returning`), and calls the helper for each in the same transaction. Its
  `where` (status `recording`) is what makes a finish and a stale finalise at the same moment safe: whichever takes the
  row second finds it no longer `recording` and does nothing.
- The owner's profile: `ensurePersonProfile` with the recorder's id and their `user_display` name. In the stale path the
  recorder is not the caller, so the name comes from `user_display`; a recorder with no row there gets the existing
  fallback name.

### Changing a shiur, and a person's public shiurim (`contracts.ts`, `shiurim.ts`, routes) (AC-003, AC-004, AC-005)

- `ShiurPatch` beside `ShiurVisibility`: a strict object, `title` (trimmed, 1 to 200) and `visibility` both optional, and a
  refinement that at least one is present. `updateShiur` endpoint, `PATCH /api/v1/shiurim/{shiurId}`, signed in only.
- The service reuses `ownShiur`, which already answers `shiur.not_found` for an unknown id and for someone else's shiur
  alike. A signed-out `PATCH` must give that same 404 and not the usual 401, so the endpoint is declared the way spec 063
  declares its private reads; the builder confirms how `defineEndpoint` expresses "404 when there is no identity" and, if
  it cannot, stops with `spec-change` and says so, not a 401.
- `GET /api/v1/profiles/{profileId}/shiurim`: public, `public` shiurim of that profile's user, newest first, each with id,
  title, created time and its ready recordings. It is a new, smaller response (`ProfileShiurim`), not the full `Shiur`: no
  pinned assets, no visibility. An unknown profile, or an institution's, is 404 and an empty list respectively. One line in
  `public-routes.ts` with its reason; `api.routes.int.test.ts` lists the public endpoints and gains the same line.
- `npm run api:generate` rewrites `packages/api-client/openapi.json` and `src/schema.ts`; `npm run build` rewrites
  `routeTree.gen.ts` for the new route file. Both are committed. The change is additive (`api-minor`).

### The profile lists (`ProfileShiurim.tsx`, new; `ProfilePage.tsx`, `social-api.ts`) (AC-006, AC-007, AC-008, AC-012)

- `social-api.ts` gains `profileShiurim(profileId)`, `myShiurim()` and `updateShiur(shiurId, patch)`.
- `ProfileShiurim` renders "Shiurim" (no heading when the list is empty) for every viewer, and "Your shiurim" on the
  viewer's own profile. One component owns both lists so a visibility change moves a shiur between them without a reload:
  the choice is applied at once, the `PATCH` is sent, and on failure the choice goes back and the live region says it was
  not saved.
- The visibility choice is a native `<select>` with a visible label naming the shiur ("Who can see <title>"), so it is
  keyboard-operable and announced with no extra code. One polite live region for "Saved" and "Not saved".
- Looks: the list, heading and muted classes of `claude-assets.module.css`, the reader's tokens, logical properties so it
  mirrors in Hebrew. Strings in English and Hebrew in `strings.ts`. Links are `HostLink` (R1).

### Share, the owner's private page, and replay from outside the room (`ShiurPage.tsx`, `RecordingPage.tsx`) (AC-009, AC-010, AC-011, AC-012)

- `ShareMenu` (spec 027) on both pages with the page's own path (`/social/s/<id>`, `/social/rec/<id>`); it builds the
  address through the host. The menu is used as it is on `dev` today, with the entries it has.
- AC-011 holds on `dev` for the API (`getShiur` answers 404 for private). What is new is the owner: "Your shiurim" links
  to the shiur page, and for a private shiur the public read is 404 for the owner too. When that read is 404 and the
  viewer is signed in, the page looks the id up in `myShiurim()` and shows it if it is theirs; anyone else keeps the
  not-found page. No new endpoint.
- AC-010 is a browser run on the stack (`e2e/recording.spec.ts`): the owner records and finishes; a fresh signed-out
  context that was never in the room opens the shiur link from the owner's list, follows it to the recording and plays;
  the reader reaches each recorded place within a second, the video advances, and audio is checked by
  `webkitAudioDecodedByteCount`. The same context opens the link after the owner makes the shiur private and gets the
  not-found page.

## Risks

| Risk                                                                                             | What the plan does                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A finish and the stale finaliser run at the same moment and two shiurim are made                 | Both paths change the row only while its status is `recording`, under a row lock; the second finds it `ready` and stops. An integration test runs the two concurrently against real Postgres and counts the shiurim.                        |
| A signed-out `PATCH` answers 401 and so says more than the 404 of AC-004                         | The test sends the same `PATCH` as owner of another shiur, as nobody, and to an unknown id, and compares status and body. If the endpoint layer cannot give 404 without an identity, the build stops with `spec-change`.                    |
| The new public endpoint leaks unlisted or private shiurim                                        | Its query filters on `visibility = 'public'` only and never reads the caller's identity; the test asks as the owner and still gets public ones only. The line in `public-routes.ts` is called out in the pull request for a human reviewer. |
| The owner cannot open their own private shiur from "Your shiurim"                                | The shiur page falls back to the owner's own list on a 404 when signed in; a component test covers owner and non-owner.                                                                                                                     |
| A private shiur's recording link still opens                                                     | Left as the spec says (out of scope, decision D2). The "Only me" option's help text does not promise more than hiding the shiur page and the profile listing.                                                                               |
| Generated files drift (`openapi.json`, `schema.ts`, `routeTree.gen.ts`)                          | T-002 regenerates and commits them; `api.contract.test.ts` and the build fail when they differ.                                                                                                                                             |
| The browser test cannot hear audio on a sandboxed macOS runner                                   | Audio is asserted by decoded byte count in Chromium on CI's Linux runner, as the spec's note allows; not by loudness.                                                                                                                       |
| Spec 100 (invitations) is built at the same time and both touch `strings.ts` and `features.json` | No migration here, so no numbering clash. Whichever build lands second rebases those two files; both are append-only edits.                                                                                                                 |

## Test strategy

| Criterion | Test, and why it fails today                                                                                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `api.recording-shiur.int.test.ts`: finish a recording, read `GET /api/v1/shiurim` as the recorder. Fails today: the list is empty.                                                          |
| AC-002    | Same file: finish a recording already in a shiur; run a finish and `finaliseStale` concurrently. Fails today on the count (0 where 1 is expected) for the concurrent case.                  |
| AC-003    | `api.shiur-visibility.int.test.ts`: owner `PATCH` with title, visibility, both; bad bodies get 400 and the row is unchanged. Fails today: the route has no `PATCH` handler.                 |
| AC-004    | Same file: non-owner, signed out, unknown id get the same 404 body. Fails today: no handler.                                                                                                |
| AC-005    | Same file: public only, newest first, also for the owner; unknown profile 404; the public list test in `api.routes.int.test.ts`. Fails today: no route.                                     |
| AC-006    | `profile-shiurim.test.tsx`: a profile with public shiurim shows "Shiurim" with links, date and length; none shows no heading. Fails today: no section.                                      |
| AC-007    | Same file: own profile shows "Your shiurim" with the labelled choice at its current value. Fails today: no section.                                                                         |
| AC-008    | Same file: changing the choice calls `updateShiur`, moves the shiur between lists; a rejected call restores the choice and announces it. Fails today: no control.                           |
| AC-009    | `shiur-page.test.tsx`, `RecordingPage.test.tsx`: Share is present and copies the page's own address. Fails today: no Share on either page.                                                  |
| AC-010    | `e2e/recording.spec.ts`: a signed-out non-member opens the shiur link and replays. Fails today: the owner's list holds no shiur to link from.                                               |
| AC-011    | `shiur-page.test.tsx` (owner sees their private shiur, others the not-found page) and the same browser run after the owner picks "Only me". Fails today: the owner gets the not-found page. |
| AC-012    | `profile-shiurim.test.tsx` (label, focus order, live region, Hebrew strings and `dir`) and the keyboard-only pass in the browser run. Fails today: no controls.                             |

## Tasks

Four tasks, one at a time, in id order. See `tasks.yaml`.
