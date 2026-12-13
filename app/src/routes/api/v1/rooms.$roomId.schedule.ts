import { createFileRoute } from "@tanstack/react-router";
import { cancelRoomSchedule, setRoomSchedule } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as schedule from "~/server/services/schedule";

// /api/v1/rooms/{roomId}/schedule: the owner sets, moves or cancels the room's time (spec 077).
export const Route = createFileRoute("/api/v1/rooms/$roomId/schedule")({
  server: {
    handlers: serve({
      PUT: bind(setRoomSchedule, async ({ identity, params, body }) =>
        reply(200, await schedule.setSchedule(identity, params.roomId, body)),
      ),
      DELETE: bind(cancelRoomSchedule, async ({ identity, params }) =>
        reply(200, await schedule.cancelSchedule(identity, params.roomId)),
      ),
    }),
  },
});
