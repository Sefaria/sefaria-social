// Which remote participants' video this browser receives (spec 035 AC-011, spec 101 AC-007, AC-008, spec 110 AC-006). Three
// parts of the call ask: the tiles the window shows, the enlarged screen share's participant, and the faces shown over that
// share. Each reports its own ids here; the media gets the union, so folding the window to the pill (no tiles) does not stop the
// share the viewer has enlarged, and hiding the faces does not stop the window's tiles.
import type { CallMedia } from "./media";

const wanted = new WeakMap<CallMedia, { tiles: string[]; stage: string | null; faces: string[] }>();

function apply(media: CallMedia): void {
  const w = wanted.get(media)!;
  media.setVisible([...new Set([...w.tiles, ...(w.stage ? [w.stage] : []), ...w.faces])]);
}

function entry(media: CallMedia) {
  let w = wanted.get(media);
  if (!w) {
    w = { tiles: [], stage: null, faces: [] };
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

/** The remote ids whose faces show over the enlarged screen (an empty list when they are hidden or the dialog is closed). */
export function setFacesVisible(media: CallMedia, ids: string[]): void {
  entry(media).faces = ids;
  apply(media);
}
