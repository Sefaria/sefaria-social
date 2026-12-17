import { createFileRoute } from "@tanstack/react-router";
import { listProfileShiurim } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as shiurim from "~/server/services/shiurim";

// /api/v1/profiles/{profileId}/shiurim: a person's public shiurim (spec 078; public).
export const Route = createFileRoute("/api/v1/profiles/$profileId/shiurim")({
  server: {
    handlers: serve({
      GET: bind(listProfileShiurim, async ({ params }) => reply(200, await shiurim.publicShiurimOf(params.profileId))),
    }),
  },
});
