// What this tab knows about each room's call, for a reload (spec 115): the person is in it, with the microphone and camera as
// they chose them, or left it on purpose. Kept in sessionStorage, so another tab and another day start afresh; read back
// through a schema, and storage that throws or holds anything else counts as nothing known.
import { z } from "zod";

const KEY = "social.roomCalls";

const RecordSchema = z.object({ state: z.enum(["in", "left"]), mic: z.boolean(), camera: z.boolean() });
const AllSchema = z.record(z.string(), RecordSchema);
export type RoomCallRecord = z.infer<typeof RecordSchema>;

function read(): Record<string, RoomCallRecord> {
  try {
    const raw = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = AllSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

function write(all: Record<string, RoomCallRecord>): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // blocked storage: a reload then counts as coming in by the address alone
  }
}

export const callRecord = (roomId: string): RoomCallRecord | null => read()[roomId] ?? null;

export function recordInCall(roomId: string, patch: Partial<Pick<RoomCallRecord, "mic" | "camera">>): void {
  const all = read();
  const was = all[roomId];
  const now: RoomCallRecord = { mic: false, camera: false, ...was, ...patch, state: "in" };
  if (was?.state !== "in" || was.mic !== now.mic || was.camera !== now.camera) write({ ...all, [roomId]: now });
}

export function recordLeft(roomId: string): void {
  write({ ...read(), [roomId]: { state: "left", mic: false, camera: false } });
}

/** The person is out of these rooms: whatever they did with the call there no longer counts. */
export function forgetCalls(gone: (roomId: string) => boolean): void {
  const all = read();
  const kept = Object.entries(all).filter(([roomId]) => !gone(roomId));
  if (kept.length < Object.keys(all).length) write(Object.fromEntries(kept));
}
