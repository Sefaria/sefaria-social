import { createFileRoute } from "@tanstack/react-router";
import { googleCalendarCallback } from "~/server/api/contracts";
import { getConfig } from "~/server/config";
import { bind, serve } from "~/server/http/endpoint";
import * as google from "~/server/services/google-calendar";

// /api/v1/calendar/google/callback: Google sends the person here after consent (spec 077 AC-005). Public: the signed state,
// not a Social token, says whose connection this is.
export const Route = createFileRoute("/api/v1/calendar/google/callback")({
  server: {
    handlers: serve({
      GET: bind(googleCalendarCallback, async ({ query }) => {
        const outcome = await google.completeConnection(query);
        const settings = `${getConfig().CALENDAR_LINK_ORIGIN.replace(/\/$/, "")}/social/settings?tab=calendar`;
        return {
          status: 200 as const,
          body: google.callbackPage(outcome, settings),
          contentType: "text/html; charset=utf-8",
          headers: {
            // static text and one link: nothing may load or run; the address carried Google's code, so send no referrer
            "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            "referrer-policy": "no-referrer",
            "x-content-type-options": "nosniff",
          },
        };
      }),
    }),
  },
});
