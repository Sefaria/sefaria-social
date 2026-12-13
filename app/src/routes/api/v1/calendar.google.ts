import { createFileRoute } from "@tanstack/react-router";
import { disconnectGoogleCalendar, getGoogleCalendar } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as google from "~/server/services/google-calendar";

// /api/v1/calendar/google: whether the caller's Google Calendar is connected, and disconnecting it (spec 077 AC-005).
export const Route = createFileRoute("/api/v1/calendar/google")({
  server: {
    handlers: serve({
      GET: bind(getGoogleCalendar, async ({ identity }) => reply(200, await google.googleStatus(identity))),
      DELETE: bind(disconnectGoogleCalendar, async ({ identity }) => {
        await google.disconnect(identity);
        return reply(204, undefined);
      }),
    }),
  },
});
