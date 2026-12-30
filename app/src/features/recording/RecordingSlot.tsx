import { lazy, Suspense, useEffect } from "react";
import room from "~/features/session/room-window.module.css";
import { useRecordingController, useRecordingView } from "./use-recording";

// The card is not in the entry, like the call's panel, so that carries only this slot. It shares the chunk of joining a call on
// arrival (JoinOnArrival.tsx), and is loaded by the time a recording starts: when the card has a lost connection to tell of, it could
// not be. If it cannot be loaded there is no card, which is reported once, and nothing else fails.
const RecordingCard = lazy(() =>
  import("~/features/room/JoinOnArrival").then(
    (m) => ({ default: m.RecordingCard }),
    () => ({ default: NoCard }),
  ),
);

function NoCard() {
  const controller = useRecordingController();
  useEffect(() => controller?.cardMissing(), [controller]);
  return null;
}

/** Where the recording's card renders in the persistent mount: nothing, and nothing loaded, while there is no recording. */
export function RecordingSlot() {
  const view = useRecordingView(useRecordingController());
  if (view.kind === "idle") return null;
  return (
    <Suspense fallback={null}>
      {/* The room window's look is handed over: importing its styles there too would make them a file of their own. */}
      <RecordingCard room={room} />
    </Suspense>
  );
}
