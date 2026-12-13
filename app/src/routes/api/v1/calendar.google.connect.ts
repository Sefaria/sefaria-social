import { createFileRoute } from "@tanstack/react-router";
import { connectGoogleCalendar } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as google from "~/server/services/google-calendar";

// /api/v1/calendar/google/connect: Google's consent address for the caller (spec 077 AC-005).
export const Route = createFileRoute("/api/v1/calendar/google/connect")({
  server: {
    handlers: serve({
      POST: bind(connectGoogleCalendar, async ({ identity }) => reply(200, google.connectUrl(identity))),
    }),
  },
});
