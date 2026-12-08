import type { SessionState } from "@sefaria-social/session";

/** At most this many circles beside one segment; the rest are one "+N" (spec 068 AC-003). */
export const MAX_CIRCLES = 3;
/** In the slot at the start of a verse the circles are larger and stack down the margin: two, then "+N" (spec 072 AC-004). */
export const MAX_CIRCLES_AT_START = 2;

/** One person's circle beside a segment (spec 068). */
export interface Circle {
  id: string;
  name: string | undefined;
  /** Their place: the segment the circle sits beside. */
  ref: string;
  /** How many in the room read with them: those who follow them, and those who follow a follower (folded into this circle). */
  followers: number;
  away: boolean;
  /** Holds the room's spotlight. */
  leads: boolean;
}

export interface SegmentCircles {
  /** At most the limit asked for ({@link MAX_CIRCLES} by default), in the room's join order. */
  circles: Circle[];
  /** How many more people read here than circles shown. */
  more: number;
}

/**
 * Who to draw beside which segment (spec 068 AC-002 – AC-004): every member with a place (spec 067), so not one who follows
 * someone (their place is none; they count on the circle of whom they follow), and never the viewer. Insertion order is the
 * room's join order, and so is the order of the map's keys.
 */
export function circlesBySegment(state: SessionState, max: number = MAX_CIRCLES): Map<string, SegmentCircles> {
  // A follower reads where the one they follow reads; when that one follows someone too (spec 048: a leader who follows a member
  // takes their followers along), they all read with the last in the chain, and count on that circle.
  const following = new Map<string, string>();
  for (const p of state.participants) if (p.following) following.set(p.id, p.following);
  const followers = new Map<string, number>();
  for (const id of following.keys()) {
    const seen = new Set([id]);
    let at = following.get(id);
    let next = at === undefined ? undefined : following.get(at);
    while (at !== undefined && next !== undefined && !seen.has(at)) {
      seen.add(at);
      at = next;
      next = following.get(at);
    }
    // a ring of people following each other reads with nobody: no circle to count on
    if (at !== undefined && next === undefined) followers.set(at, (followers.get(at) ?? 0) + 1);
  }
  const out = new Map<string, SegmentCircles>();
  for (const p of state.participants) {
    if (p.id === state.self.id || p.following || !p.at) continue;
    const ref = p.at.ref;
    const seg = out.get(ref) ?? { circles: [], more: 0 };
    if (seg.circles.length < max)
      seg.circles.push({
        id: p.id,
        name: p.name,
        ref,
        followers: followers.get(p.id) ?? 0,
        away: p.away,
        leads: state.room.spotlight === p.id,
      });
    else seg.more += 1;
    out.set(ref, seg);
  }
  return out;
}
