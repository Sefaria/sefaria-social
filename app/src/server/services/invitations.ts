// Invitations with an answer (spec 076). An invitation is kept per room and invitee while the room exists: pending until the
// invitee answers. Only the invitee answers; any other caller, and an id that does not exist, is invitation.not_found, so ids
// cannot be probed. Rooms stay link-open (decision 0008): accepting is joining, and joining any other way accepts.
import { and, desc, eq, sql } from "drizzle-orm";
import type { Identity } from "../auth/identity";
import { getDb, type Db } from "../db/client";
import { profiles, roomInvitations } from "../db/schema";
import { ApiError } from "../http/errors";
import { joinRoom, membership, type RoomDto } from "./rooms";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | Tx;

export type InvitationStatus = "pending" | "accepted" | "declined";

export interface RoomInvitationDto {
  id: string;
  /** The invitee's person profile (public fields), so the inviter sees who it is. */
  invitee: { profileId: string | null; name: string; handle: string };
  inviterUserId: number;
  status: InvitationStatus;
  createdAt: string;
  respondedAt: string | null;
}

/**
 * Record that a person was invited (spec 076 AC-002), in the transaction that tells them. A new invitation is pending; one the
 * person declined goes back to pending with the new inviter; a pending or accepted one stays as it is.
 */
export async function recordInvitation(
  tx: Executor,
  input: { roomId: string; inviteeUserId: number; inviterUserId: number },
): Promise<void> {
  await tx
    .insert(roomInvitations)
    .values({ roomId: input.roomId, inviteeUserId: input.inviteeUserId, inviterUserId: input.inviterUserId })
    .onConflictDoUpdate({
      target: [roomInvitations.roomId, roomInvitations.inviteeUserId],
      set: {
        status: "pending",
        inviterUserId: input.inviterUserId,
        respondedAt: null,
        createdAt: sql`now()`,
      },
      setWhere: sql`${roomInvitations.status} = 'declined'`,
    });
}

/** Joining a room any way accepts the person's pending invitation to it (spec 076 AC-004). */
export async function acceptPendingOnJoin(tx: Executor, roomId: string, userId: number): Promise<void> {
  await tx
    .update(roomInvitations)
    .set({ status: "accepted", respondedAt: sql`now()` })
    .where(
      and(
        eq(roomInvitations.roomId, roomId),
        eq(roomInvitations.inviteeUserId, userId),
        sql`${roomInvitations.status} <> 'accepted'`,
      ),
    );
}

async function own(db: Executor, identity: Identity, invitationId: string) {
  const [row] = await db
    .select({ id: roomInvitations.id, roomId: roomInvitations.roomId, status: roomInvitations.status })
    .from(roomInvitations)
    .where(and(eq(roomInvitations.id, invitationId), eq(roomInvitations.inviteeUserId, identity.userId)))
    .limit(1);
  if (!row) throw new ApiError(404, "invitation.not_found");
  return row;
}

/** Accept: join the room (which marks the invitation accepted) and answer it (spec 076 AC-003). */
export async function acceptInvitation(identity: Identity, invitationId: string, db: Db = getDb()): Promise<RoomDto> {
  const row = await own(db, identity, invitationId);
  return joinRoom(identity, row.roomId, db);
}

/** Decline: no membership; an accepted invitation cannot be declined (leave the room instead) (spec 076 AC-006). */
export async function declineInvitation(identity: Identity, invitationId: string, db: Db = getDb()): Promise<void> {
  const row = await own(db, identity, invitationId);
  if (row.status === "declined") return;
  if (row.status === "accepted") throw new ApiError(409, "invitation.already_accepted");
  await db
    .update(roomInvitations)
    .set({ status: "declined", respondedAt: sql`now()` })
    .where(and(eq(roomInvitations.id, row.id), eq(roomInvitations.status, "pending")));
}

/** The room's invitations (spec 076 AC-005): the owner sees them all, any other member those they sent. */
export async function listRoomInvitations(identity: Identity, roomId: string, db: Db = getDb()): Promise<RoomInvitationDto[]> {
  const m = await membership(db, identity, roomId);
  const rows = await db
    .select({
      id: roomInvitations.id,
      inviterUserId: roomInvitations.inviterUserId,
      status: roomInvitations.status,
      createdAt: roomInvitations.createdAt,
      respondedAt: roomInvitations.respondedAt,
      profileId: profiles.id,
      name: profiles.name,
      handle: profiles.handle,
    })
    .from(roomInvitations)
    .leftJoin(profiles, eq(profiles.userId, roomInvitations.inviteeUserId))
    .where(
      m.role === "owner"
        ? eq(roomInvitations.roomId, roomId)
        : and(eq(roomInvitations.roomId, roomId), eq(roomInvitations.inviterUserId, identity.userId)),
    )
    .orderBy(desc(roomInvitations.createdAt), desc(roomInvitations.id))
    .limit(200);
  return rows.map((r) => ({
    id: r.id,
    invitee: { profileId: r.profileId, name: r.name ?? "", handle: r.handle ?? "" },
    inviterUserId: r.inviterUserId,
    status: r.status as InvitationStatus,
    createdAt: r.createdAt.toISOString(),
    respondedAt: r.respondedAt ? r.respondedAt.toISOString() : null,
  }));
}
