import type { SessionState } from "@sefaria-social/session";

/** At most this many circles beside one segment; the rest are one "+N" (spec 068 AC-003). */
export const MAX_CIRCLES = 3;

/** One person's circle beside a segment (spec 068). */
export interface Circle {
  id: string;
  name: string | undefined;
  /** Their place: the segment the circle sits beside. */
  ref: string;
  /** How many in the room follow them (folded into this circle). */
  followers: number;
  away: boolean;
  /** Holds the room's spotlight. */
  leads: boolean;
}

export interface SegmentCircles {
  /** At most {@link MAX_CIRCLES}, in the room's join order. */
  circles: Circle[];
  /** How many more people read here than circles shown. */
  more: number;
}

/**
 * Who to draw beside which segment (spec 068 AC-002 – AC-004): every member with a place (spec 067), so not one who follows
 * someone (their place is none; they count on the circle of whom they follow), and never the viewer. Insertion order is the
 * room's join order, and so is the order of the map's keys.
 */
export function circlesBySegment(state: SessionState): Map<string, SegmentCircles> {
  const followers = new Map<string, number>();
  for (const p of state.participants) if (p.following) followers.set(p.following, (followers.get(p.following) ?? 0) + 1);
  const out = new Map<string, SegmentCircles>();
  for (const p of state.participants) {
    if (p.id === state.self.id || p.following || !p.at) continue;
    const ref = p.at.ref;
    const seg = out.get(ref) ?? { circles: [], more: 0 };
    if (seg.circles.length < MAX_CIRCLES)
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
