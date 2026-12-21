import { createFileRoute } from "@tanstack/react-router";
import { getShiur, updateShiur } from "~/server/api/contracts";
import { authenticate } from "~/server/auth/authenticate";
import type { Identity } from "~/server/auth/identity";
import { ApiError } from "~/server/http/errors";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as shiurim from "~/server/services/shiurim";

// Spec 079 AC-004: the PATCH is public so a signed-out caller cannot tell it from a non-owner or an unknown id. Whoever
// cannot be identified as a signed-in person (no token, a bad one, a deleted account, an MCP-issued token; not an outage) gets the same 404.
async function caller(request: Request): Promise<Identity> {
  const notFound = new ApiError(404, "shiur.not_found");
  const identity = await authenticate(request).catch((e: unknown) => {
    // Only a refused credential becomes the 404; an outage (503 auth.unavailable, a database error) stays what it is.
    throw e instanceof ApiError && e.status === 401 ? notFound : e;
  });
  if (identity.via === "mcp") throw notFound;
  return identity;
}

// /api/v1/shiurim/{shiurId}: an unlisted or public shiur for anyone with its link (spec 063; public); its owner changes it.
export const Route = createFileRoute("/api/v1/shiurim/$shiurId")({
  server: {
    handlers: serve({
      GET: bind(getShiur, async ({ params }) => reply(200, await shiurim.getShiur(params.shiurId))),
      PATCH: bind(updateShiur, async ({ params, body, request }) =>
        reply(200, await shiurim.updateShiur(await caller(request), params.shiurId, body)),
      ),
    }),
  },
});
