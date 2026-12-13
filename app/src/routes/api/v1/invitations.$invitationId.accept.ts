import { createFileRoute } from "@tanstack/react-router";
import { acceptInvitation } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as invitations from "~/server/services/invitations";

// /api/v1/invitations/{invitationId}/accept: the invitee joins the room (spec 076).
export const Route = createFileRoute("/api/v1/invitations/$invitationId/accept")({
  server: {
    handlers: serve({
      POST: bind(acceptInvitation, async ({ identity, params }) =>
        reply(200, await invitations.acceptInvitation(identity, params.invitationId)),
      ),
    }),
  },
});
