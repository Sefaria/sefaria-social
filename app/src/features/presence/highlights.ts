import type { SegmentRangeMark } from "@sefaria-social/host-contract";
import type { SessionState } from "@sefaria-social/session";
import { toneOf } from "~/ui/Avatar";

/** The contract's limit for one range layer (SurfaceHost 1.4). */
export const MAX_MARKS = 400;

/**
 * What to mark in the viewer's reader (spec 112): every other member's selection as it came, in the colour of their avatar, in the
 * room's join order, whoever follows whom. Whether a mark fits the text shown is the reader's to say. Over {@link MAX_MARKS},
 * members are left out whole, from the first who would not fit: what is drawn depends on nothing but who selected what.
 */
export function marksOf({ participants, selections }: Pick<SessionState, "participants" | "selections">): SegmentRangeMark[] {
  const marks: SegmentRangeMark[] = [];
  for (const { id } of participants) {
    const sel = selections.get(id);
    if (!sel) continue;
    if (marks.length + sel.length > MAX_MARKS) break;
    const tone = toneOf(id);
    for (const part of sel) marks.push({ ...part, tone });
  }
  return marks;
}
