import { useEffect } from "react";
import { useRoomsApi } from "~/features/api/rooms-api";
import { rememberedChoice } from "~/features/av/device-memory";
import { useCallController } from "~/features/av/use-call";
import { useWindowOwner } from "~/features/av/WindowPrompt";
import { useHost } from "~/features/host/host-context";
import { useRoomController } from "~/features/session/use-room-session";
import { decodeCtx } from "~/lib/ctx";
import { joinCallsOnArrival } from "./arrive";

/** Renders nothing: while the persistent mount is up, coming into a room joins its call (spec 115; ./arrive.ts). */
export function JoinOnArrival() {
  const host = useHost();
  const { controller: rooms } = useRoomController();
  const call = useCallController();
  const api = useRoomsApi();
  const window = useWindowOwner();
  useEffect(() => {
    if (!host || !rooms || !call || !api || !window) return;
    return joinCallsOnArrival({ host, rooms, call, api, window, decodeCtx, rememberedChoice });
  }, [host, rooms, call, api, window]);
  return null;
}
