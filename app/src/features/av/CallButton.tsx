import { Suspense } from "react";
import { useStrings } from "~/features/shell/use-strings";
import { RoomCallControls } from "./CallSlot";
import { useCallController, useCallsAvailable, useCallView } from "./use-call";
import { useWindowOwner } from "./WindowPrompt";

/**
 * "Join call" for a room (spec 034 AC-002): in the lobby (which knows `available` from the room) and in the follow bar (which
 * asks once). Hidden when calls are not available, and while the viewer is already in this room's call. Pressing it opens the
 * pre-join step, which is the first moment the media code loads (AC-003). In the room's side window (`controls`) the call's own
 * controls take its place while the viewer is in this room's call (spec 115 AC-008).
 */
export function CallButton({ roomId, available, controls }: { roomId: string; available?: boolean; controls?: boolean }) {
  const t = useStrings();
  const controller = useCallController();
  const view = useCallView(controller);
  const ok = useCallsAvailable(roomId, available);
  const owner = useWindowOwner();
  if (!controller) return null;
  if (view.kind !== "off" && view.kind !== "ended" && view.roomId === roomId)
    return controls && view.kind !== "prejoin" ? (
      <Suspense>
        <RoomCallControls />
      </Suspense>
    ) : null;
  if (!ok) return null;
  // A replay holds the window: ask first, and close it on confirmation (spec 042 AC-007).
  const join = async () => {
    if (owner && !(await owner.request("call"))) return;
    await controller.open(roomId);
  };
  return (
    <button type="button" data-action="join-call" onClick={() => void join()}>
      {t.joinCall}
    </button>
  );
}
