import { lazy, Suspense } from "react";
import { useRecordingController, useRecordingView } from "./use-recording";

// The card is its own chunk, like the call's panel, so the entry carries only this slot. It is loaded as a recording starts: by the
// time the card has a lost connection to tell of, it could not be. If it cannot be loaded there is no card, and nothing else fails.
const RecordingCard = lazy(() =>
  import("./RecordingCard").then(
    (m) => ({ default: m.RecordingCard }),
    () => ({ default: () => null }),
  ),
);

/** Where the recording's card renders in the persistent mount: nothing, and nothing loaded, while there is no recording. */
export function RecordingSlot() {
  const view = useRecordingView(useRecordingController());
  if (view.kind === "idle") return null;
  return (
    <Suspense fallback={null}>
      <RecordingCard />
    </Suspense>
  );
}
