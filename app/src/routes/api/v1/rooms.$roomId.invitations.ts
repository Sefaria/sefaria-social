import { createFileRoute } from "@tanstack/react-router";
import { listRoomInvitations } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as invitations from "~/server/services/invitations";

// /api/v1/rooms/{roomId}/invitations: who was invited and how they answered (spec 076 AC-005).
export const Route = createFileRoute("/api/v1/rooms/$roomId/invitations")({
  server: {
    handlers: serve({
      GET: bind(listRoomInvitations, async ({ identity, params }) =>
        reply(200, { invitations: await invitations.listRoomInvitations(identity, params.roomId) }),
      ),
    }),
  },
});
