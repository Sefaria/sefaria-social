// The state of the faces panel over an enlarged screen (spec 110): whether the faces are hidden to the pill, and which corner of
// the share the panel sits in. Corners are logical (start/end), so the Hebrew interface mirrors the English one with no code.
import type { Corner } from "./window-geometry";

export interface FacesState {
  collapsed: boolean;
  corner: Corner;
}

/** How every call starts: the faces shown, at the top inline-end corner. */
export const DEFAULT_FACES: FacesState = { collapsed: false, corner: "top-end" };
