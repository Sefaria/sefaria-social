# Plan: spec 076

## Approach

- Migration `0017_room_invitations.sql`: `rooms.kind` (text, default 'session', check session|chavruta|shiur) and the durable
  `room_invitations` table (unique room + invitee, status check, room cascade, indexes on invitee and inviter).
- `services/invitations.ts` (new): `recordInvitation(tx, …)` (upsert: a declined one goes back to pending), `acceptInvitation`,
  `declineInvitation` (only the invitee; anything else is `invitation.not_found`), `acceptPendingOnJoin(tx, …)`,
  `listRoomInvitations` (owner: all; member: those they sent).
- `services/invites.ts`: `tellPerson` calls `recordInvitation` (also for spec 059's email-to-account path).
- `services/rooms.ts`: `kind` on create/rename/DTO; `joinRoom` accepts a pending invitation.
- `services/notifications.ts`: the DTO gains `room.kind` and `invitation { id, status }` (joined on room + recipient).
- `services/users.ts`: user deletion removes invitations sent or received.
- Contracts, routes, OpenAPI client regenerated.
- Surface: `StartRoom` (kind chooser), `RoomSettings` (change kind), lobby kind line, `InvitationList` in the Invite card,
  Activity Join/Decline with status, strings in English and Hebrew.

## Risks

- The migration is a protected path (risk: high). It adds a column with a default and a new table; nothing is rewritten.
- Join from Activity must still enter the room (spec 049): it accepts, then goes to the lobby with the pending-join flag so the
  lobby's own enter runs, the same path the link uses.
