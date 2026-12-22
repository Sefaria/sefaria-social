# Plan: spec 100, invitations with an answer

## Approach

Today an invitation is a `room_invite` notification and a row in `room_invites`, the two-day ledger the limits count on.
This plan adds a second, lasting record beside it, one row per room and invitee, and gives it an answer. The ledger, the
limits and the once-a-day notification rule (specs 058, 059) are not changed.

The order is server first, then the two places a person sees it: the invitee in Activity, the inviter in the lobby. The
branch `b/076-invitations` built an earlier version of this; builders may read it, and nothing of it is merged. Its room
kind, schedule and calendar parts are not in this spec.

### The record (`schema.ts`, migration `0017_room_invitations.sql`) (AC-001, AC-008)

A new table `room_invitations`: `id`, `room_id` (references rooms, on delete cascade), `invitee_user_id`,
`inviter_user_id`, `status` (`pending`, `accepted` or `declined`, with a check), `via` (`handle` or `email`, with a check),
`created_at`, `responded_at`, unique on (`room_id`, `invitee_user_id`), and an index on `inviter_user_id`. It only adds a
table, so the migration rules pass without a contract note. Deleting a room removes its invitations by the cascade.
`deleteUserData` in `users.ts` deletes every row where the user is the inviter or the invitee, and
`test/integration/schema-walk.ts` seeds both columns so the walk test covers them.

### Writing an invitation (`services/invitations.ts`, new; `invites.ts`) (AC-001)

`recordInvitation(tx, { roomId, inviteeUserId, inviterUserId, via })` is one upsert, called from `tellPerson` in
`invites.ts`, in the same transaction as the notification and before the once-a-day check returns, so a suppressed
notification still leaves the row:

- no row: insert `pending`;
- `declined`: back to `pending`, with the new inviter, the new `via`, a new `created_at` and no `responded_at`;
- `pending` or `accepted`, same `via` or a repeat by email: unchanged;
- `pending` with `via` `email`, repeated by handle: `via` becomes `handle`, and the inviter and `created_at` become those
  of the handle invitation. The row is now the invitation of the member who named the person. Without this the first
  inviter would find a named person in their list who they only ever invited by address (AC-005).

`tellPerson` takes `via`: `handle` from the bar's handle entries, `email` from `deliver`. A member, the inviter
themselves and an unknown handle are answered as today and never reach `tellPerson`.

### Answering (`invitations.ts`, `rooms.ts`, two routes) (AC-003, AC-006)

- `joinRoom` in `rooms.ts` marks the caller's invitation to that room `accepted` (from `pending` or `declined`) in the
  join's transaction, so the link, the lobby's Join and the accept endpoint all go through one place.
- `POST /api/v1/invitations/{invitationId}/accept`: finds the row by id **and** the caller as invitee, else 404
  `invitation.not_found`; then `joinRoom`, and answers the room. Accepting twice answers the room again.
- `POST /api/v1/invitations/{invitationId}/decline`: the same lookup; `declined` already answers 204; `accepted` answers
  409 `invitation.already_accepted`; otherwise one update `where status = 'pending'`, 204.
- Two new error codes in `errors.ts`. The contracts are added to `contracts.ts`, and the OpenAPI document and the
  generated client types are regenerated (`npm run api:generate`).

### The notification carries the invitation (`notifications.ts`) (AC-002)

`listNotifications` left-joins `room_invitations` on the notification's room and its recipient, and `NotificationDto`
gains `invitation: { id, status } | null`. A `room_invite` from before this spec has no row and gets `null`. The field
is additive (api-minor).

### The inviter's list (`invitations.ts`, one route) (AC-004, AC-005, AC-007)

`GET /api/v1/rooms/{roomId}/invitations`: `membership` first, so a non-member and an unknown room both answer 404
`room.not_found`. The owner gets every invitation to the room, any other member those where they are the inviter. A row
with `via` `email` is left out unless its status is `accepted`; this filter is in the query, for the owner too. Each item
has the invitee's person profile id, handle and name, the status, and when it was sent and answered. Newest first, at
most 200.

### Activity (`ActivityPage.tsx`, `InvitationActions.tsx`, new) (AC-002, AC-009)

A `room_invite` whose `invitation` is `pending` shows two buttons, Join and Decline, named with the room's title. Join
calls accept and then `enterRoom` (spec 049), so the person is in the room and its call with no lobby step. Decline calls
decline. Either way the buttons are replaced by "Accepted" or "Declined", and the same text goes to a polite live
region. A failed call leaves the buttons and says so. A notification with `invitation: null` keeps spec 058's link to
the lobby. Strings in English and Hebrew in `strings.ts`; logical CSS properties so the row mirrors in Hebrew.

### The lobby (`InvitationList.tsx`, new; `InvitePanel.tsx`, `InviteBar.tsx`) (AC-004, AC-005, AC-009)

`InvitePanel` reads the list when it mounts and again each time `InviteBar` reports a send. `InvitationList` renders
nothing for an empty answer, so a member who sent none and is not the owner sees no list. Each row: the person's name and
handle, then Waiting, Accepted or Declined, and the time once answered (`RelativeTime`). The client filters nothing: what
the server leaves out (AC-005) never reaches it.

## Tasks

Four tasks, one at a time, in id order. See `tasks.yaml`.

| Task  | What it delivers                                                                  | Criteria                       | Finishes |
| ----- | --------------------------------------------------------------------------------- | ------------------------------ | -------- |
| T-001 | The table, writing an invitation, joining accepts, accept and decline, deletion   | AC-001, AC-003, AC-006, AC-008 |          |
| T-002 | The room's invitations for the owner and the sender, email-made ones left out     | AC-005, AC-007                 | API-055  |
| T-003 | Join and Decline in Activity, by keyboard, announced, in English and Hebrew       | AC-002, AC-009                 |          |
| T-004 | The list under Invite people in the lobby, the end-to-end run and the atlas entry | AC-004, AC-005, AC-009         | ROOM-057 |

## Risks

| Risk                                                                                       | What the plan does                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The list, or its timing, tells an inviter that an address has an account (spec 059 AC-003) | The filter is in the server's query and applies to the owner. An email-made row appears only once accepted. A later invitation by handle takes the row over (inviter and sent time), so the first inviter's list does not change. Tests in T-002 read the list as the owner and as the sender, before and after acceptance. |
| A migration on a protected path                                                            | It only creates a table and an index; `migration-rules.test.ts` and `db.int.test.ts` check it. The spec is `risk: high`, so a code owner reviews it.                                                                                                                                                                        |
| Another spec in flight (079) also adds migration `0017`                                    | Whichever build lands on `dev` second regenerates its migration with the next number before its last pull request; the builder checks `origin/dev` at the start of T-001.                                                                                                                                                   |
| A deleted user's invitations stay behind                                                   | `deleteUserData` deletes by inviter and by invitee; the schema walk seeds both and fails if a user column is not covered.                                                                                                                                                                                                   |
| Decline and join arrive at the same moment                                                 | Decline updates only `where status = 'pending'`; joining sets `accepted` whatever came before. The end state is a member with an accepted invitation.                                                                                                                                                                       |
| Another person's invitation id is probed                                                   | The lookup is by id and invitee together; anyone else gets the same 404 as an unknown id.                                                                                                                                                                                                                                   |
| A surface built before this spec meets the new field                                       | `invitation` is additive; the old Activity page ignores it and keeps the link to the lobby. `npm run api:breaking` in CI checks the document.                                                                                                                                                                               |
| A second member invites, by handle, a person already waiting from someone else             | The row stays with the first inviter (AC-001: one invitation per person and room), so the second member's own list does not show it; the owner's does. The spec asks for this; the plan does not change it.                                                                                                                 |

## Test strategy

| Criterion | The test that proves it, and why it fails today                                                                                                                                                                                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `api.invitations.int.test.ts`: after an invitation by handle the invitee's notification has `invitation.status` `pending`; a second invitation within the day adds no notification and keeps one invitation; a decline then a new invitation gives `pending` again. `api.email-invites.int.test.ts`: an address with an account gets a pending invitation. Fails today: the notification has no `invitation`. |
| AC-002    | `surface/invitations.test.tsx` (jsdom, fake APIs): Join calls accept and enters the room; Decline calls decline; the buttons become "Accepted" or "Declined". `e2e/invitations.spec.ts` runs it in two browsers. Fails today: no Decline button.                                                                                                                                                              |
| AC-003    | `api.invitations.int.test.ts`: the invitee joins with `POST /rooms/{roomId}/members`, from pending and from declined, and the notification then says `accepted`. Fails today: no `invitation`.                                                                                                                                                                                                                |
| AC-004    | `features/room/invitation-list.test.tsx`: the list is read on mount and after a send, shows the three statuses, and is absent for an empty answer. Fails today: the component does not exist (loaded through `import.meta.glob`, so the first assertion fails).                                                                                                                                               |
| AC-005    | `api.email-invites.int.test.ts`: an email-made invitation is absent from the owner's and the sender's list while pending and declined, and present once accepted; a later handle invitation moves it to the handle inviter. Fails today: the route is not served.                                                                                                                                             |
| AC-006    | `api.invitations.int.test.ts`: accept answers the room and makes a member; decline answers 204; another user and an unknown id get 404 `invitation.not_found`; repeats are idempotent; declined then accepted works; declining an accepted one is 409. Fails today: the routes are not served.                                                                                                                |
| AC-007    | `api.invitations.int.test.ts`: the owner sees every invitation, a member only their own, with id, handle, name, status and times; a non-member and an unknown room get 404 `room.not_found`. Fails today: the route is not served.                                                                                                                                                                            |
| AC-008    | `api.invitations.int.test.ts`: deleting the room leaves no invitation. `api.user-deleted.int.test.ts` and the schema walk: the webhook removes rows by inviter and by invitee. Fails today: the walk's expected list has no `room_invitations`.                                                                                                                                                               |
| AC-009    | `surface/invitations.test.tsx`: the buttons are reached and pressed by keyboard, are named "Join Bava Metzia 21" and "Decline Bava Metzia 21", the answer is in an `aria-live="polite"` region, and the Hebrew interface gives Hebrew labels with `dir="rtl"`. `invitation-list.test.tsx`: the statuses in Hebrew. Fails today: no such buttons or list.                                                      |
