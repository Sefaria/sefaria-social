// What a screen tile needs to open the enlarged share (spec 074), in its own module so Tiles and the stage do not import each
// other. CallPanel provides it; a tile draws the Enlarge control only where there is a stage to open.
import { createContext } from "react";

export interface ScreenStageApi {
  /** Open the dialog on this participant's screen; `from` gets focus back when it closes. */
  enlarge(participantId: string, from: HTMLElement | null): void;
}

export const ScreenStageContext = createContext<ScreenStageApi | null>(null);
