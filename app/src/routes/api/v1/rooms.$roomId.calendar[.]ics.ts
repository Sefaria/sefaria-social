import { createFileRoute } from "@tanstack/react-router";
import { getRoomCalendar } from "~/server/api/contracts";
import { bind, serve } from "~/server/http/endpoint";
import * as schedule from "~/server/services/schedule";

// /api/v1/rooms/{roomId}/calendar.ics: the room's time as an iCalendar file, for its members (spec 077 AC-003).
export const Route = createFileRoute("/api/v1/rooms/$roomId/calendar.ics")({
  server: {
    handlers: serve({
      GET: bind(getRoomCalendar, async ({ identity, params }) => ({
        status: 200 as const,
        body: await schedule.roomCalendar(identity, params.roomId),
        contentType: "text/calendar; charset=utf-8",
      })),
    }),
  },
});
