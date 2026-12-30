// @vitest-environment jsdom
// Spec 108: closing the room does not wait for a recording whose uploads are being retried (up to ten minutes).
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { recordingControllerFor } from "~/features/recording/recording-controller";
import { roomControllerFor } from "~/features/session/controller";
import { closeSession } from "./close";

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";

afterEach(() => void vi.useRealTimers());

/** The leader's page with a recording of the room running, whose stop ends when the test says so. */
function recordingRoom() {
  const { host } = createFakeHost({ url: "/Genesis.1", viewer: { id: 4242, name: "Test Leader" } });
  let finish: () => void = () => undefined;
  const stop = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  Object.assign(recordingControllerFor(host), {
    view: () => ({ kind: "recording", roomId: ROOM, since: 0 }),
    stop,
  });
  const close = vi.spyOn(roomControllerFor(host), "close").mockImplementation(() => undefined);
  return { host, stop, close, finish: () => finish() };
}

describe("closing the room while it is recorded (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("waits for the recording to be saved, but closes after five seconds when that takes longer", async () => {
    vi.useFakeTimers();
    const quick = recordingRoom();
    const closed = closeSession(quick.host, ROOM);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(quick.stop).toHaveBeenCalledTimes(1);
    expect(quick.close, "still saving").not.toHaveBeenCalled();
    quick.finish();
    await closed;
    expect(quick.close.mock.calls).toEqual([[ROOM]]);
    expect(vi.getTimerCount()).toBe(0);

    const outage = recordingRoom();
    void closeSession(outage.host, ROOM);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(outage.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(outage.close.mock.calls).toEqual([[ROOM]]);
    expect(outage.stop, "stopped once, and left to finish").toHaveBeenCalledTimes(1);
  });
});
