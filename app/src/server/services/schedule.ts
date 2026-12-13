// A room's time and its calendars (spec 077). The owner sets, moves or cancels the time; every member can take it into a
// calendar: a Google Calendar template link (built in the surface), the room's .ics, or a private feed of all their rooms.
//
// The feed is read by calendar apps, which have no sign-in token: its address carries a random secret (32 bytes, base64url),
// and only the secret's SHA-256 is stored, so the table cannot be turned back into addresses. A new address replaces the old.
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { calendar, type CalendarEvent } from "~/lib/ical";
import type { Identity } from "../auth/identity";
import { getConfig } from "../config";
import { getDb, type Db } from "../db/client";
import { calendarFeeds, roomMembers, rooms } from "../db/schema";
import { ApiError } from "../http/errors";
import { syncRoomEvent } from "./google-calendar";
import { membership, toDto, type RoomDto } from "./rooms";

export const MIN_MINUTES = 15;
export const MAX_MINUTES = 480;
/** The feed lists rooms whose time is at most this far in the past. */
const FEED_PAST_DAYS = 30;

const roomLink = (roomId: string) => `${getConfig().CALENDAR_LINK_ORIGIN.replace(/\/$/, "")}/social/r/${roomId}`;

/** Spec 077 AC-001: the owner sets or moves the room's time; a cancelled time is set again. */
export async function setSchedule(
  identity: Identity,
  roomId: string,
  input: { startsAt: string; durationMinutes: number },
  db: Db = getDb(),
): Promise<RoomDto> {
  const startsAt = new Date(input.startsAt);
  if (Number.isNaN(startsAt.getTime())) throw new ApiError(400, "request.invalid");
  const room = await db.transaction(async (tx) => {
    const m = await membership(tx, identity, roomId);
    if (m.role !== "owner") throw new ApiError(403, "room.forbidden");
    await tx
      .update(rooms)
      .set({
        startsAt,
        durationMinutes: input.durationMinutes,
        scheduleCancelledAt: null,
        scheduleSequence: sql`${rooms.scheduleSequence} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(rooms.id, roomId));
    return toDto(await membership(tx, identity, roomId));
  });
  afterAnswer(roomId, identity.userId, db);
  return room;
}

/**
 * Spec 077 AC-006: keep the owner's Google event in step, once the change is committed and without holding up the answer.
 * syncRoomEvent never throws; a failure is logged by kind and the next change tries again.
 */
function afterAnswer(roomId: string, ownerUserId: number, db: Db): void {
  setTimeout(() => void syncRoomEvent(roomId, ownerUserId, roomLink(roomId), db), 0);
}

/** Spec 077 AC-001: the owner cancels the room's time (it stays, marked cancelled, until a new one is set). */
export async function cancelSchedule(identity: Identity, roomId: string, db: Db = getDb()): Promise<RoomDto> {
  const room = await db.transaction(async (tx) => {
    const m = await membership(tx, identity, roomId);
    if (m.role !== "owner") throw new ApiError(403, "room.forbidden");
    if (!m.startsAt) throw new ApiError(404, "schedule.not_found");
    if (!m.scheduleCancelledAt)
      await tx
        .update(rooms)
        .set({
          scheduleCancelledAt: sql`now()`,
          scheduleSequence: sql`${rooms.scheduleSequence} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(rooms.id, roomId));
    return toDto(await membership(tx, identity, roomId));
  });
  afterAnswer(roomId, identity.userId, db);
  return room;
}

type Scheduled = {
  id: string;
  title: string;
  startsAt: Date | null;
  durationMinutes: number | null;
  scheduleCancelledAt: Date | null;
  scheduleSequence: number;
  updatedAt: Date;
};

function eventOf(r: Scheduled): CalendarEvent {
  const start = r.startsAt!;
  const link = roomLink(r.id);
  return {
    uid: `room-${r.id}@social.sefaria.org`,
    start,
    end: new Date(start.getTime() + (r.durationMinutes ?? 60) * 60_000),
    summary: r.title,
    url: link,
    description: `Join: ${link}`,
    sequence: r.scheduleSequence,
    cancelled: r.scheduleCancelledAt !== null,
    stamp: r.updatedAt,
  };
}

const bytes = (text: string) => new TextEncoder().encode(text);

/** Spec 077 AC-003: the room's .ics, for a member; 404 schedule.not_found when the room has no time. */
export async function roomCalendar(identity: Identity, roomId: string, db: Db = getDb()): Promise<Uint8Array> {
  const m = await membership(db, identity, roomId);
  if (!m.startsAt || !m.durationMinutes) throw new ApiError(404, "schedule.not_found");
  return bytes(calendar([eventOf(m)]));
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Spec 077 AC-004: whether the caller's feed is on, and since when (its address is shown only when it is made). */
export async function feedStatus(identity: Identity, db: Db = getDb()): Promise<{ enabled: boolean; createdAt: string | null }> {
  const [row] = await db
    .select({ createdAt: calendarFeeds.createdAt })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.userId, identity.userId));
  return { enabled: !!row, createdAt: row ? row.createdAt.toISOString() : null };
}

/** Spec 077 AC-004: a new feed address (the old one, if any, stops at once). The path, under the API's origin. */
export async function newFeed(identity: Identity, db: Db = getDb()): Promise<{ path: string; createdAt: string }> {
  const token = randomBytes(32).toString("base64url");
  const [row] = await db
    .insert(calendarFeeds)
    .values({ userId: identity.userId, tokenSha256: sha256(token) })
    .onConflictDoUpdate({ target: calendarFeeds.userId, set: { tokenSha256: sha256(token), createdAt: sql`now()` } })
    .returning({ createdAt: calendarFeeds.createdAt });
  return { path: `/api/v1/calendar/feed/${token}`, createdAt: row!.createdAt.toISOString() };
}

export async function deleteFeed(identity: Identity, db: Db = getDb()): Promise<void> {
  await db.delete(calendarFeeds).where(eq(calendarFeeds.userId, identity.userId));
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Spec 077 AC-004: the feed for its secret: every scheduled room its person is a member of, from 30 days ago on. */
export async function feedCalendar(token: string, db: Db = getDb()): Promise<Uint8Array> {
  if (!TOKEN.test(token)) throw new ApiError(404, "calendar.feed_not_found");
  const [feed] = await db
    .select({ userId: calendarFeeds.userId })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.tokenSha256, sha256(token)));
  if (!feed) throw new ApiError(404, "calendar.feed_not_found");
  const rows = await db
    .select({
      id: rooms.id,
      title: rooms.title,
      startsAt: rooms.startsAt,
      durationMinutes: rooms.durationMinutes,
      scheduleCancelledAt: rooms.scheduleCancelledAt,
      scheduleSequence: rooms.scheduleSequence,
      updatedAt: rooms.updatedAt,
    })
    .from(roomMembers)
    .innerJoin(rooms, eq(rooms.id, roomMembers.roomId))
    .where(
      and(
        eq(roomMembers.userId, feed.userId),
        isNotNull(rooms.startsAt),
        isNotNull(rooms.durationMinutes),
        gt(rooms.startsAt, sql`now() - make_interval(days => ${FEED_PAST_DAYS})`),
      ),
    )
    .orderBy(asc(rooms.startsAt))
    .limit(500);
  return bytes(calendar(rows.map(eventOf), "Sefaria Social"));
}
