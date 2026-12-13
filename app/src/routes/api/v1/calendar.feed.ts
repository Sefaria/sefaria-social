import { createFileRoute } from "@tanstack/react-router";
import { createCalendarFeed, deleteCalendarFeed, getCalendarFeed } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as schedule from "~/server/services/schedule";

// /api/v1/calendar/feed: the caller's private calendar feed: on or off, and a new address (spec 077 AC-004).
export const Route = createFileRoute("/api/v1/calendar/feed")({
  server: {
    handlers: serve({
      GET: bind(getCalendarFeed, async ({ identity }) => reply(200, await schedule.feedStatus(identity))),
      POST: bind(createCalendarFeed, async ({ identity }) => reply(201, await schedule.newFeed(identity))),
      DELETE: bind(deleteCalendarFeed, async ({ identity }) => {
        await schedule.deleteFeed(identity);
        return reply(204, undefined);
      }),
    }),
  },
});
