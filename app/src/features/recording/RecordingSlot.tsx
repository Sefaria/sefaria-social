import { lazy, Suspense, useEffect } from "react";
import { useHost } from "~/features/host/host-context";
import { useRecordingController, useRecordingView } from "./use-recording";

// The card is its own chunk, like the call's panel, so the entry carries only this slot. It is loaded as a recording starts: by the
// time the card has a lost connection to tell of, it could not be. If it cannot be loaded there is no card, which is reported once, and nothing else fails.
const RecordingCard = lazy(() =>
  import("./RecordingCard").then(
    (m) => ({ default: m.RecordingCard }),
    () => ({ default: NoCard }),
  ),
);

let reported = false;
function NoCard() {
  const host = useHost();
  useEffect(() => {
    if (!reported) host?.report({ kind: "error", name: "recording.error", data: { kind: "card_load" } });
    reported = true;
  }, [host]);
  return null;
}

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
