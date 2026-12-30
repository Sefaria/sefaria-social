// Where the recording card (./RecordingCard.tsx) goes: in the bottom inline-start corner, above whatever is there already (the
// room window, "The room was closed.", a call window), else the same at the inline-end side. Physical CSS pixels.
// Only types come from the call window's geometry: its code is in the call's chunk, and sharing it would make one more file to load.
import type { Area, Box, Dir } from "~/features/av/window-geometry";

/** From the edges, as the windows beside it keep. */
const MARGIN = 16;
const GAP = 8;

export function cardPlace(
  card: { width: number; height: number },
  area: Area,
  taken: readonly Box[],
  dir: Dir,
): { left: number; top: number } {
  const left = area.left + MARGIN;
  const right = area.right - MARGIN - card.width;
  const lowest = area.bottom - MARGIN - card.height;
  const columns = dir === "ltr" ? [left, right] : [right, left];
  for (const x of columns) {
    const beside = taken.filter((b) => b.left < x + card.width && b.left + b.width > x);
    let top = lowest;
    for (;;) {
      const inTheWay = beside.find((b) => b.top < top + card.height + GAP && b.top + b.height + GAP > top);
      if (!inTheWay) break;
      top = inTheWay.top - GAP - card.height;
    }
    if (top >= area.top) return { left: x, top };
  }
  return { left: columns[0]!, top: lowest }; // no room anywhere: its own corner
}
