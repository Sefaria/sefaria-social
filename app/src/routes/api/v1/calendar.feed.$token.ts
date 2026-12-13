import { createFileRoute } from "@tanstack/react-router";
import { readCalendarFeed } from "~/server/api/contracts";
import { bind, serve } from "~/server/http/endpoint";
import * as schedule from "~/server/services/schedule";

// /api/v1/calendar/feed/{token}: a person's calendar feed for calendar apps; the address is the secret (spec 077 AC-004).
export const Route = createFileRoute("/api/v1/calendar/feed/$token")({
  server: {
    handlers: serve({
      GET: bind(readCalendarFeed, async ({ params }) => ({
        status: 200 as const,
        body: await schedule.feedCalendar(params.token),
        contentType: "text/calendar; charset=utf-8",
        // calendar apps poll; a short private cache keeps a busy client cheap without holding a cancelled time for long
        headers: { "cache-control": "private, max-age=300" },
      })),
    }),
  },
});
