import { createFileRoute } from "@tanstack/react-router";
import { getFeatures } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import { currentFeatureSwitches } from "~/server/services/features";

// GET /api/v1/features: the feature switches (spec 073). Public (PUBLIC_ENDPOINTS): the same answer for everyone, so browsers
// and caches may keep it for a minute.
export const Route = createFileRoute("/api/v1/features")({
  server: {
    handlers: serve({
      GET: bind(getFeatures, async () => reply(200, currentFeatureSwitches(), { "cache-control": "public, max-age=60" })),
    }),
  },
});
