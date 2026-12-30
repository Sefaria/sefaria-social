// @vitest-environment jsdom
// Spec 115: the tab's record of a room's call says "in" exactly while the person is in that call, with the microphone and
// camera as the call has them; however the call ends, only a page that goes away leaves it there for the reload.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { createCallController, RECONNECT_GIVE_UP_MS } from "./call-controller";
import { createFakeEngine } from "./test-media";

const R = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const S = "7a2b3c4d-5e6f-4a7b-8c9d-001122334466";
const ON = { mic: true, camera: true };

const teardown: (() => void)[] = [];
beforeEach(() => sessionStorage.clear());
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  vi.useRealTimers();
});

function setup() {
  const engine = createFakeEngine();
  const ok = { kind: "ok" as const, url: "wss://livekit.test", token: "t", expiresAt: "2026-11-24T00:10:00Z" };
  let leaveRoom: (roomId: string) => void = () => {};
  const calls = createCallController({
    host: createFakeHost({ url: "/Genesis.1", viewer: { id: 4242, name: "Test Learner" } }).host,
    api: { getCallToken: vi.fn(async () => ok) },
    loadEngine: async () => engine,
    sessions: { acquire: () => () => undefined },
    rooms: {
      onLeave(cb) {
        leaveRoom = cb;
        return () => undefined;
      },
    },
  });
  teardown.push(() => calls.dispose());
  const source = { tokenSource: async () => ok };
  return { calls, engine, source, leaveRoom: (roomId: string) => leaveRoom(roomId) };
}
type Setup = ReturnType<typeof setup>;

const stored = () => JSON.parse(sessionStorage.getItem("social.roomCalls") ?? "{}") as Record<string, unknown>;
const LEFT = { state: "left", mic: false, camera: false };

const WAYS: [string, (t: Setup) => unknown, Record<string, unknown>][] = [
  ["they leave the call", ({ calls }) => calls.leave(), { [R]: LEFT }],
  ["they leave the room", ({ leaveRoom }) => leaveRoom(R), {}],
  ["the owner removes them", ({ engine }) => engine.last().drop("disconnected", "removed"), { [R]: LEFT }],
  ["they join from another device", ({ engine }) => engine.last().drop("disconnected", "elsewhere"), { [R]: LEFT }],
  ["the room closes", ({ engine }) => engine.last().drop("disconnected", "room-closed"), {}],
  [
    "the connection does not come back",
    async ({ engine }) => {
      vi.useFakeTimers();
      engine.failNextConnects(99);
      engine.last().drop("disconnected", "other");
      await vi.advanceTimersByTimeAsync(RECONNECT_GIVE_UP_MS + 1);
    },
    {},
  ],
  [
    "they enter another room",
    ({ calls }) => calls.enter(S, { mic: false, camera: true }),
    { [S]: { state: "in", mic: false, camera: true } },
  ],
  [
    "they confirm a switch to another room's call",
    async ({ calls }) => {
      await calls.open(S);
      await calls.confirmSwitch();
    },
    {},
  ],
  ["they watch a broadcast", ({ calls, source }) => calls.joinWith("broadcast-1", source), {}],
];

describe("the record of a room's call", () => {
  it.each(WAYS)("when %s", async (_way, end, after) => {
    const t = setup();
    await t.calls.enter(R, ON);
    expect(stored(), "in the call").toEqual({ [R]: { state: "in", ...ON } });
    await end(t);
    expect(stored()).toEqual(after);
  });

  it("is not kept when the call could not be joined", async () => {
    const t = setup();
    t.engine.failNextConnects(1);
    await t.calls.enter(R, ON);
    expect(t.calls.view()).toMatchObject({ kind: "ended", reason: "error" });
    expect(stored()).toEqual({});
  });

  it("stays while the call reconnects, and when the page goes away", async () => {
    const t = setup();
    await t.calls.enter(R, ON);
    t.engine.last().drop("reconnecting");
    expect(stored()).toEqual({ [R]: { state: "in", ...ON } });
    window.dispatchEvent(new Event("beforeunload"));
    t.engine.last().stopTrack("mic"); // LiveKit closes the call as the page leaves
    t.engine.last().stopTrack("camera");
    t.calls.dispose();
    expect(stored()).toEqual({ [R]: { state: "in", ...ON } });
  });
});

describe("the microphone and camera in the record", () => {
  it("follow a new call after the page was about to go away and stayed", async () => {
    const t = setup();
    await t.calls.enter(R, ON);
    window.dispatchEvent(new Event("beforeunload")); // LiveKit has closed that connection, but a download kept the page
    t.engine.last().drop("disconnected", "room-closed");
    await t.calls.enter(R, ON);
    t.engine.last().stopTrack("mic");
    expect(stored()).toEqual({ [R]: { state: "in", mic: false, camera: true } });
  });

  it("are written only when something changed", async () => {
    const t = setup();
    await t.calls.enter(R, ON);
    const write = vi.spyOn(Storage.prototype, "setItem");
    teardown.push(() => write.mockRestore());
    t.engine.last().setRemote([]);
    t.engine.last().setRemote([]);
    expect(write).not.toHaveBeenCalled();
    t.engine.last().stopTrack("mic");
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("stay as chosen while the browser is still asking, and are off once it refused", async () => {
    const t = setup();
    const settle = t.engine.holdDevices();
    await t.calls.enter(R, ON);
    t.engine.last().setRemote([]); // the call changes meanwhile
    expect(stored()).toEqual({ [R]: { state: "in", ...ON } });
    await settle("refused");
    expect(stored()).toEqual({ [R]: { state: "in", mic: false, camera: false } });
  });

  it("stay on once they are on, and go off when a track stops by itself", async () => {
    const t = setup();
    const settle = t.engine.holdDevices();
    await t.calls.enter(R, ON);
    await settle("on");
    expect(stored()).toEqual({ [R]: { state: "in", ...ON } });
    t.engine.last().stopTrack("camera");
    expect(stored()).toEqual({ [R]: { state: "in", mic: true, camera: false } });
  });

  it("go off when the host mutes them, and follow what the person turns on and off", async () => {
    const t = setup();
    await t.calls.enter(R, ON);
    t.engine.last().muteByHost("microphone");
    expect(stored()).toEqual({ [R]: { state: "in", mic: false, camera: true } });
    await t.calls.setCamera(false);
    await t.calls.setMic(true);
    expect(stored()).toEqual({ [R]: { state: "in", mic: true, camera: false } });
  });
});
