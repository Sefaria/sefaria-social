import { createFileRoute } from "@tanstack/react-router";
import { listRoomInvitations } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as invitations from "~/server/services/invitations";

// /api/v1/rooms/{roomId}/invitations: the invitations a member may see, the owner's all, others' their own (spec 100).
export const Route = createFileRoute("/api/v1/rooms/$roomId/invitations")({
  server: {
    handlers: serve({
      GET: bind(listRoomInvitations, async ({ identity, params }) =>
        reply(200, { invitations: await invitations.listRoomInvitations(identity, params.roomId) }),
      ),
    }),
  },
});
