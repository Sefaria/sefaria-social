// What LiveKit's reasons for a closed connection mean to the call (specs 034, 115). Only the mapping: the rest of the engine
// needs a real browser and runs in the end-to-end journeys.
import { DisconnectReason } from "livekit-client";
import { describe, expect, it } from "vitest";
import * as engine from "./livekit-engine";

describe("why LiveKit closed the connection", () => {
  // @feature SESS-087 A call that moved to another window or device ends here
  // @ac 115/AC-005
  it("tells the same person joining somewhere else apart from a removal, the end of the room and a lost connection", () => {
    const { reasonOf } = engine as Partial<typeof engine>;
    expect(typeof reasonOf, "the engine maps LiveKit's reasons").toBe("function");
    expect(
      [
        DisconnectReason.DUPLICATE_IDENTITY,
        DisconnectReason.PARTICIPANT_REMOVED,
        DisconnectReason.ROOM_DELETED,
        DisconnectReason.CLIENT_INITIATED,
        DisconnectReason.SERVER_SHUTDOWN,
        undefined,
      ].map(reasonOf!),
    ).toEqual(["elsewhere", "removed", "room-closed", "left", "other", "other"]);
  });
});
