// Ending a session for everyone (spec 050 AC-002, AC-007; docs/plans/shiur.md D8, D15): the room's owner presses Close room,
// End broadcast or Finish and save. A recording of the room is finished (saved) first and a live broadcast from it is ended;
// then the relay ends the session, which takes everyone, the owner included, out of the room and its call.
// Finishing takes as long as the server is away, up to ten minutes (spec 108): the room does not stay open for that. The recording
// controller goes on uploading what it holds after the room is closed, and the Record control in the lobby says how it went.
import type { SurfaceHost } from "@sefaria-social/host-contract";
import { broadcastControllerFor } from "~/features/broadcast/broadcast-controller";
import { recordingControllerFor } from "~/features/recording/recording-controller";
import { roomControllerFor } from "~/features/session/controller";

const RECORDING_WAIT_MS = 5_000;

/** Resolves when `work` does, or after `ms`; the work goes on. */
async function atMost(ms: number, work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)));
  await Promise.race([work, waited]).finally(() => clearTimeout(timer));
}

export async function closeSession(host: SurfaceHost, roomId: string): Promise<void> {
  const recording = recordingControllerFor(host);
  const rec = recording.view();
  if (rec.kind === "recording" && rec.roomId === roomId) await atMost(RECORDING_WAIT_MS, recording.stop());
  const broadcasts = broadcastControllerFor(host);
  const live = broadcasts.hostView();
  if (live.kind === "live" && live.roomId === roomId) await broadcasts.end();
  roomControllerFor(host).close(roomId);
}
