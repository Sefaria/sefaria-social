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

/**
 * One run of characters a member selected in one segment's text (spec 112, a local change in social's copy): the reader's own
 * positions (`SegmentRange` of the host contract), passed on as they are. Never the words themselves.
 */
export interface SelectionPart {
  ref: string;
  lang: string;
  /** Names the exact text of this one segment that the positions count over; each part has its own. Compared, never read. */
  versionKey: string;
  start: number;
  end: number;
}
/** What a member has selected: 1 to {@link MAX_SELECTION_PARTS} parts in at most {@link MAX_SELECTION_SEGMENTS} segments. */
export type Selection = readonly SelectionPart[];
export const MAX_SELECTION_SEGMENTS = 10;
/** A segment's source and its translation are two parts. */
export const MAX_SELECTION_PARTS = 20;
/** The contract's longest segment text. */
export const MAX_SELECTION_POSITION = 100_000;

export type PresenceMessage =
  /** Room → clients: who is here. `at` is present only while the member has a place. Never a selection: see `selected`. */
  | { type: "participants"; participants: (Participant & { following: ParticipantId | null; away: boolean; at?: Place })[] }
  /**
   * Client → room: whom I follow (null: nobody / wandered off) and whether my tab is hidden. `at` (spec 067): my place, null for
   * none; left out, the room keeps the place it holds. `sel` (spec 112): my selection, null for none; left out, the room keeps
   * the one it holds, and one that fails its checks counts as null.
   */
  | { type: "status"; following: ParticipantId | null; away: boolean; at?: Place | null; sel?: Selection | null }
  /** Room → clients (spec 067): only a member's place changed. */
  | { type: "moved"; id: ParticipantId; at: Place | null }
  /**
   * Room → clients (spec 112): a member's selection; null when it ended, also because they left, lost their connection or came
   * back on another, or the session ended. To everyone at each change; to a joiner alone, after the list, one for each other
   * member who has a selection. The list says nothing of selections, so a client keeps those it holds when a list arrives,
   * drops those of members no longer in it, and drops all of them when its own connection is lost or it joins again.
   */
  | { type: "selected"; id: ParticipantId; sel: Selection | null };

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

const SELECTION_LANG = /^[A-Za-z0-9-]{1,16}$/;
const SELECTION_VERSION_KEY = /^[A-Za-z0-9._-]{1,64}$/;
/** Half of a surrogate pair: no character, and six bytes in JSON, which could take a selection past the frame a client accepts. */
const LONE_SURROGATE = /\p{Surrogate}/u;
const isPosition = (x: unknown): x is number =>
  Number.isInteger(x) && (x as number) >= 0 && (x as number) <= MAX_SELECTION_POSITION;

/**
 * A copy of a selection holding only the fields the protocol defines, in one fixed key order (so two are equal when their JSON
 * is), or null when any part fails its checks: a selection is never cut to what is good in it.
 */
export function parseSelection(x: unknown): Selection | null {
  if (!Array.isArray(x) || x.length === 0 || x.length > MAX_SELECTION_PARTS) return null;
  const parts: SelectionPart[] = [];
  const refs = new Set<string>();
  const texts = new Set<string>();
  for (const part of x as unknown[]) {
    if (!isPlace(part)) return null; // a ref by the rules of a place: it becomes part of a circle's name in every reader
    const { ref, lang, versionKey, start, end } = part as Place & Record<string, unknown>;
    if (LONE_SURROGATE.test(ref)) return null;
    if (typeof lang !== "string" || !SELECTION_LANG.test(lang)) return null;
    if (typeof versionKey !== "string" || !SELECTION_VERSION_KEY.test(versionKey)) return null;
    if (!isPosition(start) || !isPosition(end) || start >= end) return null;
    refs.add(ref);
    texts.add(`${lang} ${ref}`); // a language holds no space
    parts.push({ ref, lang, versionKey, start, end });
  }
  // One part for each ref and language; a segment in two languages is one segment.
  return refs.size <= MAX_SELECTION_SEGMENTS && texts.size === parts.length ? parts : null;
}

/** Is this a selection a member may send? See {@link parseSelection}, which also drops what does not belong in it. */
export function isSelection(x: unknown): x is Selection {
  return parseSelection(x) !== null;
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
