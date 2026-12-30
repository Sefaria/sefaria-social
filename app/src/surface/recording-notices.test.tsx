// @vitest-environment jsdom
// Spec 108: the leader's own network drops, so the relay and the call go with the uploads. What the recording has to say stays on
// the page: in the room window, and in the call window. The persistent mount with the fake host, the test relay, the fake media
// engine and a fake recorder that says what the real one says.
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { RoomsApiContext, type RoomsApi } from "~/features/api/rooms-api";
import { callControllerFor } from "~/features/av/call-controller";
import { createFakeEngine } from "~/features/av/test-media";
import { HostContext } from "~/features/host/host-context";
import type { SessionRecorderOptions } from "~/features/recording/recorder";
import { recordingControllerFor } from "~/features/recording/recording-controller";
import { roomControllerFor } from "~/features/session/controller";
import { installTestRelay } from "~/features/session/test-relay";
import { click, render } from "~/features/session/test-surface";
import { PersistentView } from "./persistent";

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344dd";
const RECONNECTING = "Recording: reconnecting…";
const LOST = "Recording stopped: the connection to Sefaria was lost for too long. Nothing was saved.";
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  sessionStorage.clear();
});

const jwt = (metadata: object) => `e30.${btoa(JSON.stringify({ metadata: JSON.stringify(metadata) }))}.sig`;

/** The room's owner, leading in its context, with the persistent mount on the page. */
async function leader() {
  const relay = installTestRelay({ owners: ["4242"] });
  teardown.push(() => relay.restore());
  const { host } = createFakeHost({ url: `/Genesis.1?ctx=social.room.${ID}`, viewer: { id: 4242, name: "Test Leader" } });
  const rooms = roomControllerFor(host);
  teardown.push(() => rooms.dispose());
  const room = {
    id: ID,
    title: "Daf Yomi",
    ownerUserId: 4242,
    role: "owner" as const,
    createdAt: "2026-11-25T00:00:00.000Z",
    updatedAt: "2026-11-25T00:00:00.000Z",
    calls: { available: true },
  };
  const api = {
    getRoom: vi.fn(async () => ({ kind: "member" as const, room })),
    join: vi.fn(),
    getCallToken: vi.fn(async () => ({
      kind: "ok" as const,
      url: "wss://livekit.test",
      token: jwt({ role: "owner" }),
      expiresAt: "2026-11-25T00:10:00Z",
    })),
  } as unknown as RoomsApi;
  const engine = createFakeEngine();
  const calls = callControllerFor(host, { api, loadEngine: async () => engine });
  teardown.push(() => calls.dispose());
  const stream = { getVideoTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
  let options: SessionRecorderOptions | null = null;
  const recording = recordingControllerFor(host, {
    api: {
      start: vi.fn(async () => ({ kind: "ok" as const, id: "rec-1" })),
      putMedia: vi.fn(),
      putState: vi.fn(),
      finish: vi.fn(),
    },
    call: { media: () => null, subscribe: () => () => undefined },
    roomTitle: async () => "Daf Yomi",
    reader: () => host.reader.state as never,
    createMixer: () => ({ stream, setTracks: () => undefined, dispose: () => undefined }),
    createCompositor: () => ({ stream, start: () => undefined, stop: () => undefined, draw: () => undefined }),
    createRecorder: (o) => {
      options = o;
      return {
        start: () => undefined,
        stop: () => new Promise<void>(() => undefined),
        status: () => "recording",
        elapsed: () => 0,
        mimeType: () => "",
      };
    },
  });
  teardown.push(() => recording.dispose());
  const view = await render(
    createElement(
      HostContext.Provider,
      { value: host },
      createElement(RoomsApiContext.Provider, { value: api }, createElement(PersistentView, { host })),
    ),
  );
  teardown.push(view.unmount);
  const $ = (selector: string) => view.el.querySelector<HTMLElement>(selector);
  const status = (expected: string) =>
    vi.waitFor(() => expect($("[data-follow-status]")?.getAttribute("data-follow-status")).toBe(expected), { timeout: 8_000 });
  await status("leading");
  return {
    relay,
    calls,
    engine,
    $,
    status,
    texts: (selector: string) => [...view.el.querySelectorAll(selector)].map((e) => e.textContent),
    record: () => act(async () => recording.start(ID)),
    says: (speak: (o: SessionRecorderOptions) => void) => act(async () => speak(options!)),
  };
}

describe("the leader's own network drops while they record (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002, 108/AC-005, 108/AC-007
  it("keeps the notice and then the reason in the room window while the relay is away, and the control only while leading", async () => {
    const p = await leader();
    const controls = ["button[data-action=record-toggle]", "[data-recording-elapsed]", "[data-transcript-language]"];
    const shown = () => controls.map((c) => p.$(`[data-room-window] ${c}`) !== null);
    expect(shown()).toEqual([true, false, true]);
    // Nothing was recorded: without the relay there is no control, as before.
    p.relay.drop(ID, { refuse: true });
    await p.status("reconnecting");
    expect(shown()).toEqual([false, false, false]);
    expect(p.$("[data-recording-announcement]")).toBeNull();
    p.relay.allow();
    await p.status("leading");
    expect(shown()).toEqual([true, false, true]);

    await p.record();
    expect(shown()).toEqual([true, true, false]);
    const region = p.$("[data-room-window] [data-recording-announcement]");
    expect(region?.getAttribute("aria-live")).toBe("polite");
    p.relay.drop(ID, { refuse: true });
    await p.status("reconnecting");
    expect(shown()).toEqual([false, false, false]);
    await p.says((o) => o.onConnection?.("retrying"));
    expect(p.$("[data-room-window] [data-recording-reconnecting]")?.textContent).toBe(RECONNECTING);
    expect(p.$("[data-room-window] [data-recording-announcement]"), "the region that was there before").toBe(region);
    expect(region?.textContent).toBe(RECONNECTING);

    await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
    expect(p.texts("[data-room-window] [role=alert]")).toEqual([LOST]);
    expect(shown()).toEqual([false, false, false]);
    p.relay.allow();
    await p.status("leading");
    expect(p.texts("[data-room-window] [role=alert]"), "it stays").toEqual([LOST]);
    expect(shown()).toEqual([true, false, true]);
    await click(p.$("[data-action=dismiss-recording-message]"));
    expect(p.texts("[role=alert]")).toEqual([]);
    expect(document.activeElement).toBe(p.$("[data-action=record-toggle]"));
  }, 20_000);

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("puts the focus on the room window when a message is dismissed where there is no Record button", async () => {
    const p = await leader();
    await p.record();
    p.relay.drop(ID, { refuse: true });
    await p.status("reconnecting");
    await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
    expect(p.texts("[role=alert]")).toEqual([LOST]);
    await click(p.$("[data-action=dismiss-recording-message]"));
    expect(p.texts("[role=alert]")).toEqual([]);
    expect(document.activeElement).toBe(p.$("[data-room-window]"));
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002, 108/AC-005
  it("says it in the call window too while the call reconnects and when it ended, announced by one of the two windows", async () => {
    const p = await leader();
    await act(async () => p.calls.open(ID));
    await act(async () => p.calls.join());
    await vi.waitFor(() => expect(p.$("[data-social-call=in-call]")).not.toBeNull());
    const call = p.engine.last();
    await act(async () => call.drop("reconnecting"));
    expect(p.$("[data-social-call=reconnecting]")).not.toBeNull();
    expect(p.$("[data-social-call] [data-recording-notices]"), "nothing to say").toBeNull();
    await act(async () => call.drop("connected"));

    await p.record();
    expect(p.$("[data-social-call=in-call] [data-action=stop-recording]")).not.toBeNull();
    await act(async () => call.drop("reconnecting"));
    await p.says((o) => o.onConnection?.("retrying"));
    expect(p.texts("[data-social-call=reconnecting] [data-recording-reconnecting]")).toEqual([RECONNECTING]);
    expect(p.$("[data-social-call] [data-action=stop-recording]")).toBeNull();
    expect(p.texts("[data-recording-announcement]")).toEqual([RECONNECTING]);

    await act(async () => call.drop("disconnected", "removed"));
    await vi.waitFor(() => expect(p.$("[data-social-call=ended]")).not.toBeNull());
    expect(p.texts("[data-social-call=ended] [data-recording-reconnecting]")).toEqual([RECONNECTING]);
    await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
    expect(p.texts("[data-social-call=ended] [role=alert]")).toEqual([LOST]);
    await click(p.$("[data-social-call=ended] [data-action=dismiss-recording-message]"));
    expect(p.texts("[role=alert]")).toEqual([]);
    expect(document.activeElement).toBe(p.$("[data-social-call=ended]"));
  });
});
