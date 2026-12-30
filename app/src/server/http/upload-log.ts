// One log line for a recording upload that was refused or failed before its handler ran (spec 108 AC-009): a token that does
// not verify, a body over its cap, a body that is not valid or whose connection dropped. The recording service logs what
// happens from the handler on, so nothing is logged twice. Ids, numbers and codes only: never the body, a header or a token.
import { z } from "zod";
import { log } from "../log/logger";
import type { BoundHandler, RouteCtx } from "./endpoint";

const Refused = z.object({ error: z.object({ code: z.string() }) });
const Params = z.object({ recordingId: z.uuid(), seq: z.coerce.number().int().min(0).max(999_999).default(-1) });

/**
 * `build` binds the upload's endpoint and has its handler call `entered(request)` first. `seq` is the path's chunk number, or
 * -1 for an upload whose number is only in its body.
 */
export function loggedUpload(build: (entered: (request: Request) => void) => BoundHandler): BoundHandler {
  const seen = new WeakSet<Request>();
  const bound = build((request) => void seen.add(request));
  const handler = async (ctx: RouteCtx): Promise<Response> => {
    const res = await bound(ctx);
    if (res.status < 400 || seen.has(ctx.request)) return res;
    const params = Params.safeParse(ctx.params);
    if (!params.success) return res; // not a recording's address, so there is nothing to trace
    const body = Refused.safeParse(await res.clone().json());
    log.warn("recording.upload_refused", {
      recording_id: params.data.recordingId,
      seq: params.data.seq,
      status: res.status,
      code: body.success ? body.data.error.code : "unknown",
    });
    return res;
  };
  return Object.assign(handler, { endpoint: bound.endpoint });
}
