import { createFileRoute } from "@tanstack/react-router";
import { declineInvitation } from "~/server/api/contracts";
import { bind, reply, serve } from "~/server/http/endpoint";
import * as invitations from "~/server/services/invitations";

// /api/v1/invitations/{invitationId}/decline: the invitee says no (spec 076).
export const Route = createFileRoute("/api/v1/invitations/$invitationId/decline")({
  server: {
    handlers: serve({
      POST: bind(declineInvitation, async ({ identity, params }) => {
        await invitations.declineInvitation(identity, params.invitationId);
        return reply(204, undefined);
      }),
    }),
  },
});
