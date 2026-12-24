import { createFileRoute } from "@tanstack/react-router";
import { putRecordingMedia } from "~/server/api/contracts";
import { bind, reply, serve, type RouteCtx } from "~/server/http/endpoint";
import { log } from "~/server/log/logger";
import * as recordings from "~/server/services/recordings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEQ = /^(0|[1-9][0-9]{0,5})$/;

// A chunk over the size cap is refused while its body is read, before the handler (and the service's own log line) runs.
// That one refusal is logged here, where the recording and the chunk are known (spec 108 AC-009): ids and numbers only,
// never the body or a header. A refusal from inside the handler is logged by the service, so it is not logged again.
const entered = new WeakSet<Request>();
const bound = bind(putRecordingMedia, async ({ identity, params, bytes, request }) => {
  entered.add(request);
  await recordings.putMedia(identity, params.recordingId, Number(params.seq), bytes);
  return reply(204, undefined);
});

const put = Object.assign(
  async (ctx: RouteCtx): Promise<Response> => {
    const res = await bound(ctx);
    const { recordingId, seq } = ctx.params;
    if (res.status === 413 && !entered.has(ctx.request) && UUID.test(recordingId ?? "") && SEQ.test(seq ?? "")) {
      log.warn("recording.upload_refused", {
        recording_id: recordingId!,
        seq: Number(seq),
        status: 413,
        code: "request.too_large",
      });
    }
    return res;
  },
  { endpoint: bound.endpoint },
);

// /api/v1/recordings/{recordingId}/media/{seq}: the recorder uploads the next media chunk (spec 041).
export const Route = createFileRoute("/api/v1/recordings/$recordingId/media/$seq")({
  server: { handlers: serve({ PUT: put }) },
});
