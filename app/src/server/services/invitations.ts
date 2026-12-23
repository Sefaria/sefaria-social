// Invitations with an answer (spec 100). Beside the two-day ledger the limits count on (`room_invites`, specs 058 and 059),
// each person invited to a room has one invitation, kept as long as the room: pending until they answer. Only the invitee
// answers; anyone else, and an id that does not exist, is invitation.not_found, so ids cannot be probed. Rooms stay link-open
// (decision 0008): accepting is joining, and joining any other way accepts.
import { and, desc, eq, ne, or, sql } from "drizzle-orm";
import type { Identity } from "../auth/identity";
import { getDb, type Db } from "../db/client";
import { profiles, roomInvitations } from "../db/schema";
import { ApiError } from "../http/errors";
import { joinRoom, membership, type RoomDto } from "./rooms";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | Tx;

export type InvitationStatus = "pending" | "accepted" | "declined";
/** How the inviter named the person: an @handle, or an email address that belongs to their account. */
export type InvitationVia = "handle" | "email";

/**
 * Record that a person was invited (AC-001), in the transaction that tells them, whether or not the once-a-day rule lets the
 * notification through. One upsert:
 * - no invitation yet: a pending one;
 * - declined: pending again, with the new inviter, how they named the person and a new sent time;
 * - pending and made from an email, now named by handle: it becomes the handle inviter's (AC-005: an email-made invitation is
 *   not listed to its inviter until accepted, so the member who named the person takes it over);
 * - otherwise unchanged.
 */
export async function recordInvitation(
  tx: Executor,
  input: { roomId: string; inviteeUserId: number; inviterUserId: number; via: InvitationVia },
): Promise<void> {
  await tx
    .insert(roomInvitations)
    .values({ roomId: input.roomId, inviteeUserId: input.inviteeUserId, inviterUserId: input.inviterUserId, via: input.via })
    .onConflictDoUpdate({
      target: [roomInvitations.roomId, roomInvitations.inviteeUserId],
      set: {
        status: "pending",
        inviterUserId: sql`excluded.inviter_user_id`,
        via: sql`excluded.via`,
        createdAt: sql`now()`,
        respondedAt: null,
      },
      setWhere: sql`${roomInvitations.status} = 'declined' or (${roomInvitations.status} = 'pending' and ${roomInvitations.via} = 'email' and excluded.via = 'handle')`,
    });
}

/** The key of the lock that inviting a person to a room and that person joining it both take (see lockInvitation). */
export const invitationLockKey = (roomId: string, userId: number) => `social.invitation:${roomId}:${userId}`;

/**
 * Inviting a person and that person joining take this lock, until their transaction ends, before they read or write the
 * membership and the invitation. So an invitation sent while the person's join commits either sees them a member (and is not
 * kept) or is kept before the join, which then accepts it: never a member with a pending invitation.
 */
export async function lockInvitation(tx: Tx, roomId: string, userId: number): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${invitationLockKey(roomId, userId)}))`);
}

/** Joining a room, any way, accepts the person's pending or declined invitation to it (AC-003). In the join's transaction. */
export async function acceptOnJoin(tx: Executor, roomId: string, userId: number): Promise<void> {
  await tx
    .update(roomInvitations)
    .set({ status: "accepted", respondedAt: sql`now()` })
    .where(
      and(eq(roomInvitations.roomId, roomId), eq(roomInvitations.inviteeUserId, userId), ne(roomInvitations.status, "accepted")),
    );
}

/** The caller's own invitation by id; anyone else's, or none, is invitation.not_found. */
async function own(db: Executor, identity: Identity, invitationId: string, lock = false) {
  const query = db
    .select({ id: roomInvitations.id, roomId: roomInvitations.roomId, status: roomInvitations.status })
    .from(roomInvitations)
    .where(and(eq(roomInvitations.id, invitationId), eq(roomInvitations.inviteeUserId, identity.userId)))
    .limit(1);
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw new ApiError(404, "invitation.not_found");
  return row;
}

/** Accept (AC-006): join the room, which marks the invitation accepted, and answer the room as joining does. Idempotent. */
export async function acceptInvitation(identity: Identity, invitationId: string, db: Db = getDb()): Promise<RoomDto> {
  const row = await own(db, identity, invitationId);
  return joinRoom(identity, row.roomId, db);
}

/** Decline (AC-006): no membership. Declined again is a no-op; an accepted invitation is 409 (leave the room instead). */
export async function declineInvitation(identity: Identity, invitationId: string, db: Db = getDb()): Promise<void> {
  await db.transaction(async (tx) => {
    // Locked, so a join committing at the same moment is seen: the end state is a member with an accepted invitation.
    const row = await own(tx, identity, invitationId, true);
    if (row.status === "accepted") throw new ApiError(409, "invitation.already_accepted");
    if (row.status === "declined") return;
    await tx
      .update(roomInvitations)
      .set({ status: "declined", respondedAt: sql`now()` })
      .where(eq(roomInvitations.id, row.id));
  });
}

export interface RoomInvitationDto {
  id: string;
  /** The invitee's person profile; null for a person who has not yet opened Social. */
  invitee: { id: string; handle: string; name: string } | null;
  status: InvitationStatus;
  sentAt: string;
  answeredAt: string | null;
}

/** The most invitations one answer lists. */
export const ROOM_INVITATIONS_LIMIT = 200;

/**
 * The room's invitations the caller may see (AC-007), newest first: the owner every one, any other member those they sent;
 * anyone else, and an unknown room, is room.not_found. An invitation made from an email address is left out until it is
 * accepted, for the owner too (AC-005): in the query, so neither the answer nor its timing tells whether the address has an
 * account.
 */
export async function listRoomInvitations(identity: Identity, roomId: string, db: Db = getDb()): Promise<RoomInvitationDto[]> {
  const { role } = await membership(db, identity, roomId);
  const rows = await db
    .select({
      id: roomInvitations.id,
      status: roomInvitations.status,
      createdAt: roomInvitations.createdAt,
      respondedAt: roomInvitations.respondedAt,
      profileId: profiles.id,
      handle: profiles.handle,
      name: profiles.name,
    })
    .from(roomInvitations)
    .leftJoin(profiles, and(eq(profiles.userId, roomInvitations.inviteeUserId), eq(profiles.kind, "person")))
    .where(
      and(
        eq(roomInvitations.roomId, roomId),
        role === "owner" ? undefined : eq(roomInvitations.inviterUserId, identity.userId),
        or(ne(roomInvitations.via, "email"), eq(roomInvitations.status, "accepted")),
      ),
    )
    .orderBy(desc(roomInvitations.createdAt), desc(roomInvitations.id))
    .limit(ROOM_INVITATIONS_LIMIT);
  return rows.map((r) => ({
    id: r.id,
    invitee: r.profileId === null ? null : { id: r.profileId, handle: r.handle ?? "", name: r.name ?? "" },
    status: r.status as InvitationStatus,
    sentAt: r.createdAt.toISOString(),
    answeredAt: r.respondedAt?.toISOString() ?? null,
  }));
}
