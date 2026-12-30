import { useEffect } from "react";
import { useRoomsApi } from "~/features/api/rooms-api";
import { rememberedChoice } from "~/features/av/device-memory";
import { useCallController } from "~/features/av/use-call";
import { useWindowOwner } from "~/features/av/WindowPrompt";
import { broadcastControllerFor } from "~/features/broadcast/broadcast-controller";
import { useHost } from "~/features/host/host-context";
import { sessionKindOf } from "~/features/session/session-kind";
import { useRoomController } from "~/features/session/use-room-session";
import { decodeCtx } from "~/lib/ctx";
import { joinCallsOnArrival } from "./arrive";

// The recording's card (spec 108) is in this chunk: both belong to the persistent mount and load after it (RecordingSlot.tsx).
export { RecordingCard } from "~/features/recording/RecordingCard";
// So is what the room draws beside the text and on its words (specs 068, 112), which the follow bar renders (FollowBar.tsx).
export { SegmentHighlights } from "~/features/presence/SegmentHighlights";
export { SegmentPresence } from "~/features/presence/SegmentPresence";

/** Renders nothing: while the persistent mount is up, coming into a room joins its call (spec 115; ./arrive.ts). */
export function JoinOnArrival() {
  const host = useHost();
  const { controller: rooms } = useRoomController();
  const call = useCallController();
  const api = useRoomsApi();
  const window = useWindowOwner();
  useEffect(() => {
    if (!host || !rooms || !call || !api || !window) return;
    const broadcasting = (roomId: string) => {
      const v = broadcastControllerFor(host).hostView();
      const here = v.kind !== "idle" && v.kind !== "failed" && v.roomId === roomId;
      return here || sessionKindOf(roomId) === "broadcast";
    };
    return joinCallsOnArrival({ host, rooms, call, api, window, decodeCtx, rememberedChoice, broadcasting });
  }, [host, rooms, call, api, window]);
  return null;
}
