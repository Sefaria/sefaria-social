import type { SessionState } from "@sefaria-social/session";

/** At most this many circles beside one segment; the rest are one "+N" (spec 068 AC-003). */
export const MAX_CIRCLES = 3;

/** One person's circle beside a segment (spec 068). A person has one beside each segment they highlight too (spec 112). */
export interface Circle {
  id: string;
  name: string | undefined;
  /** The segment the circle sits beside: their place, or one where they selected words. */
  ref: string;
  /**
   * How many in the room read here with them: those who follow them, and those who follow a follower (folded into this circle), but
   * for those who highlight here and so have a circle of their own. None beside a segment that is not their place.
   */
  followers: number;
  away: boolean;
  /** Holds the room's spotlight. */
  leads: boolean;
  /** They have words selected in this segment (spec 112). */
  highlighting: boolean;
}

export interface SegmentCircles {
  /** At most {@link MAX_CIRCLES}: those who highlight here first, each part in the room's join order. */
  circles: Circle[];
  /** How many more people read or highlight here than circles shown. */
  more: number;
  /** One or more of those highlights here, so "reading here" would not be true of all of them. */
  moreHighlight: boolean;
}

/**
 * Who to draw beside which segment, one circle for a person beside each, and never the viewer: every member with a place (spec 068
 * AC-002 – AC-004; not one who follows someone: their place is none, and they count on the circle of whom they follow), and every
 * member who selected words there, whoever they follow (spec 112 AC-005). The map's keys are the places first, so that the most a
 * layer takes never leaves out a place for a highlight.
 */
export function circlesBySegment(state: SessionState): Map<string, SegmentCircles> {
  // A follower reads where the one they follow reads; when that one follows someone too (spec 048: a leader who follows a member
  // takes their followers along), they all read with the last in the chain, and count on that circle.
  const following = new Map<string, string>();
  for (const p of state.participants) if (p.following) following.set(p.id, p.following);
  const followers = new Map<string, string[]>();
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
    if (at !== undefined && next === undefined) followers.set(at, [...(followers.get(at) ?? []), id]);
  }
  const highlights = (id: string, ref: string) => state.selections.get(id)?.some((part) => part.ref === ref) ?? false;
  const others = state.participants
    .filter((p) => p.id !== state.self.id)
    .map((p) => ({ p, place: p.following ? undefined : p.at?.ref }));

  const found = new Map<string, Circle[]>();
  for (const { place } of others) if (place !== undefined) found.set(place, []);
  for (const { p, place } of others) {
    const refs = new Set(state.selections.get(p.id)?.map((part) => part.ref));
    if (place !== undefined) refs.add(place);
    for (const ref of refs) {
      const circle: Circle = {
        id: p.id,
        name: p.name,
        ref,
        followers: ref === place ? (followers.get(p.id) ?? []).filter((id) => !highlights(id, ref)).length : 0,
        away: p.away,
        leads: state.room.spotlight === p.id,
        highlighting: highlights(p.id, ref),
      };
      const here = found.get(ref);
      if (here) here.push(circle);
      else found.set(ref, [circle]);
    }
  }
  const out = new Map<string, SegmentCircles>();
  for (const [ref, all] of found) {
    const circles = [...all.filter((c) => c.highlighting), ...all.filter((c) => !c.highlighting)];
    out.set(ref, {
      circles: circles.slice(0, MAX_CIRCLES),
      more: Math.max(0, circles.length - MAX_CIRCLES),
      moreHighlight: circles.slice(MAX_CIRCLES).some((c) => c.highlighting),
    });
  }
  return out;
}
