// Which remote participants' video this browser receives (spec 035 AC-011, spec 101 AC-007, AC-008). Two parts of the call ask: the
// tiles the window shows, and the enlarged screen share's participant. Each reports its own ids here; the media gets the union,
// so folding the window to the pill (no tiles) does not stop the share the viewer has enlarged.
import type { CallMedia } from "./media";

const wanted = new WeakMap<CallMedia, { tiles: string[]; stage: string | null }>();

function apply(media: CallMedia): void {
  const w = wanted.get(media)!;
  media.setVisible([...new Set([...w.tiles, ...(w.stage ? [w.stage] : [])])]);
}

function entry(media: CallMedia) {
  let w = wanted.get(media);
  if (!w) {
    w = { tiles: [], stage: null };
    wanted.set(media, w);
  }
  return w;
}

/** The remote ids that have a tile in the window now (an empty list when the window shows none). */
export function setTilesVisible(media: CallMedia, ids: string[]): void {
  entry(media).tiles = ids;
  apply(media);
}

/** The participant whose screen is enlarged, or null when none is. */
export function setStageVisible(media: CallMedia, id: string | null): void {
  entry(media).stage = id;
  apply(media);
}
