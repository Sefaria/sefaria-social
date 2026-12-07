/**
 * The room protocol (docs/READER_STATE_API.md, "Sessions"): one connection, several channels. The reader-state core knows only the body of
 * the `state` channel; the envelope, `control` and `presence` belong to this session layer. (`chat` is reserved; not built yet.)
 */
import type { StreamMessage, SliceId } from "./core/types";

export type ParticipantId = string;
export type Channel = "state" | "control" | "presence" | "chat";

export interface Participant {
  id: ParticipantId;
  name?: string;
  isHost: boolean;
  canLead: boolean;
}

export type StateChannelMessage =
  | { type: "hello"; protocol: 1; slices: { id: SliceId; v: number }[]; client: string }
  /** Send me a keyframe of this participant's stream (join, gap, reconnect). The room answers from what it holds. */
  | { type: "resync"; of: ParticipantId }
  | StreamMessage;

export type LeadershipMode = "presenter" | "hand-raise" | "open";

export type ControlMessage =
  /** Client → room: join with who I am (local mode; with a backend this comes from the token). */
  | { type: "join"; participant: Participant }
  | { type: "leave" }
  /** Move the spotlight (null clears it). The room checks permission. */
  | { type: "spotlight"; to: ParticipantId | null }
  | { type: "raise-hand" }
  | { type: "mode"; mode: LeadershipMode }
  | { type: "end" }
  /** Room → clients: the room's state after any control change, and on join. */
  | { type: "room"; spotlight: ParticipantId | null; term: number; mode: LeadershipMode; hands: ParticipantId[]; ended: boolean }
  /** Room → client: a control message was refused. */
  | { type: "refused"; of: string; reason: string };

/**
 * Where a member is reading (spec 067, a local change in social's copy): the segment ref on their first panel's reading line, as
 * the reader writes it. Only ever a ref — never a URL, a version or search words. At most {@link MAX_PLACE_LENGTH} characters, no
 * control characters; the room and the client check it, and nobody parses it.
 */
export interface Place {
  ref: string;
}
export const MAX_PLACE_LENGTH = 200;

export type PresenceMessage =
  /** Room → clients: who is here. `at` is present only while the member has a place. */
  | { type: "participants"; participants: (Participant & { following: ParticipantId | null; away: boolean; at?: Place })[] }
  /**
   * Client → room: whom I follow (null: nobody / wandered off) and whether my tab is hidden. `at` (spec 067): my place, null for
   * none; left out, the room keeps the place it holds.
   */
  | { type: "status"; following: ParticipantId | null; away: boolean; at?: Place | null }
  /** Room → clients (spec 067): only a member's place changed. */
  | { type: "moved"; id: ParticipantId; at: Place | null };

/**
 * Characters a place may not hold: controls (C0, DEL, C1), line and paragraph separators, the bidi embedding, override and
 * isolate marks (the text shown must be the ref followed), and what would turn the ref into another address (`\\`, `?`, `#`).
 */
// eslint-disable-next-line no-control-regex
const PLACE_FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\\?#]/;

/**
 * Is this a place a member may send? A string ref, 1–200 characters, none of the forbidden characters, and not the start of a
 * path or of another site's address (a leading `/`, or `//` anywhere): a place becomes a link in every member's list.
 */
export function isPlace(x: unknown): x is Place {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return false;
  const ref = (x as { ref?: unknown }).ref;
  if (typeof ref !== "string" || ref.length === 0 || ref.length > MAX_PLACE_LENGTH) return false;
  return !PLACE_FORBIDDEN.test(ref) && !ref.startsWith("/") && !ref.includes("//");
}

export interface ChannelBody {
  state: StateChannelMessage;
  control: ControlMessage;
  presence: PresenceMessage;
  chat: never;
}

export interface Envelope<C extends Channel = Channel> {
  ch: C;
  /** Stamped by the room; a client's value is ignored. */
  from?: ParticipantId;
  /** Stamped by the room on control messages it sends. */
  seq?: number;
  /** Server time (ms), stamped by the room. */
  t?: number;
  /** The spotlight term when the room relayed this (state messages of the spotlight holder). */
  term?: number;
  body: ChannelBody[C];
}

export type AnyEnvelope = { [C in Channel]: Envelope<C> }[Channel];

export const PROTOCOL_VERSION = 1;
/** Limits the room enforces. */
export const LIMITS = { maxMessageBytes: 16_384, maxParticipants: 200, stateMessagesPerSecond: 20 } as const;
