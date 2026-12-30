// @vitest-environment jsdom
// Spec 108: the leader's own network drops, so the relay and the call go with the uploads. What the recording has to say stays on
// the page: in the room window, and in the call window. The persistent mount with the fake host, the test relay, the fake media
// engine and a fake recorder that says what the real one says.
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { RoomsApiContext, type RoomsApi } from "~/features/api/rooms-api";
import { callControllerFor } from "~/features/av/call-controller";
import { createFakeEngine } from "~/features/av/test-media";
import { HostContext } from "~/features/host/host-context";
import type { SessionRecorderOptions } from "~/features/recording/recorder";
import type { RecordingApi } from "~/features/recording/recording-api";
import { recordingControllerFor } from "~/features/recording/recording-controller";
import { roomControllerFor } from "~/features/session/controller";
import { installTestRelay } from "~/features/session/test-relay";
import { click, render } from "~/features/session/test-surface";
import { PersistentView } from "./persistent";

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344dd";
const OTHER_ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344ff";
const RECONNECTING = "Recording: reconnecting…";
const LOST = "Recording stopped: the connection to Sefaria was lost for too long. Nothing was saved.";
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  sessionStorage.clear();
  vi.useRealTimers();
});

const jwt = (metadata: object) => `e30.${btoa(JSON.stringify({ metadata: JSON.stringify(metadata) }))}.sig`;

/** The room's owner, leading in its context, with the persistent mount on the page. With `call` they are in its call, joined on arrival (spec 115). */
async function leader({ call = false } = {}) {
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
    calls: { available: call },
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
  const apiStart = vi.fn<RecordingApi["start"]>(async () => ({ kind: "ok", id: "rec-1" }));
  const recording = recordingControllerFor(host, {
    api: {
      start: apiStart,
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
  if (call) await vi.waitFor(() => expect($("[data-social-call=in-call]")).not.toBeNull(), { timeout: 4_000 });
  return {
    relay,
    rooms,
    calls,
    engine,
    $,
    status,
    texts: (selector: string) => [...view.el.querySelectorAll(selector)].map((e) => e.textContent),
    recording,
    apiStart,
    record: (roomId = ID) => act(async () => recording.start(roomId)),
    card: () => $("[data-recording-card]"),
    /** The card, once it is there. */
    cardShown: () => vi.waitFor(() => expect($("[data-recording-card]")).not.toBeNull(), { timeout: 4_000 }),
    /** Time goes by, with fake timers. */
    pass: (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms))),
    /** Presses it as a mouse does: it takes the focus first. */
    press: async (selector: string) => {
      await act(async () => $(selector)?.focus());
      await click($(selector));
    },
    /** Folds the room window, until the end of the test: the page remembers it. */
    fold: async () => {
      teardown.push(() => act(() => $("[data-action=show-room-window]")?.click()));
      await click($("[data-action=hide-room-window]"));
    },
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
    const p = await leader({ call: true });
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
    expect(p.texts("[data-social-call=ended] [data-recording-error]")).toEqual([LOST]);
    expect(p.texts("[data-recording-error]"), "in both windows").toEqual([LOST, LOST]);
    expect(p.texts("[role=alert]"), "read once").toEqual([LOST]);
    await click(p.$("[data-social-call=ended] [data-action=dismiss-recording-message]"));
    expect(p.texts("[role=alert]")).toEqual([]);
    expect(document.activeElement).toBe(p.$("[data-social-call=ended]"));
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002, 108/AC-007, 108/AC-008
  it("announces from the enlarged shared screen while it is open, as the rest is inert, and from the earlier place after", async () => {
    // What a browser does for a modal dialog, enough for the call panel (jsdom has none).
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
    const p = await leader({ call: true });
    const sharer = { id: "u:6161", name: "Dana Sharer", mic: true, camera: false, screen: true, speaking: false };
    await act(async () => p.engine.last().setRemote([sharer]));
    await p.record();
    const region = "[data-recording-announcement]";
    const inStage = `[data-screen-stage] ${region}`;
    /** What a screen reader says: words put into a region that is there. One that comes with its words is not read. */
    const announced: (string | null)[] = [];
    const observer = new MutationObserver((changes) =>
      changes
        .filter((c) => c.target.parentElement?.closest(region) || (c.target as Element).matches?.(region))
        .forEach((c) => c.addedNodes.forEach((n) => announced.push(n.textContent))),
    );
    teardown.push(() => observer.disconnect());
    observer.observe(document.body, { childList: true, subtree: true });

    await vi.waitFor(() => expect(p.$("[data-action=enlarge-screen]")).not.toBeNull());
    expect([p.texts(region), p.texts(inStage)]).toEqual([[""], []]);
    const earlier = p.$(region)?.closest("section"); // the window that was there first
    await click(p.$("[data-action=enlarge-screen]"));
    expect(p.$("dialog[data-screen-stage] [data-action=stop-recording]")).not.toBeNull();
    expect([p.texts(region), p.texts(inStage)]).toEqual([[""], [""]]);
    await p.says((o) => o.onConnection?.("retrying"));
    expect([p.texts(region), p.texts(inStage)]).toEqual([[RECONNECTING], [RECONNECTING]]);
    expect(announced).toEqual([RECONNECTING]);

    await click(p.$("[data-action=screen-back]"));
    expect(p.$("[data-screen-stage]")).toBeNull();
    expect(p.texts(region)).toEqual([RECONNECTING]);
    expect(earlier).not.toBeNull();
    expect(p.$(region)?.closest("section"), "back where it was").toBe(earlier);
    const warning = "Recording: about 12 minutes left before it reaches its length limit";
    await p.says((o) => o.onLimitWarning?.({ limit: "length", minutesLeft: 12 }));
    expect(announced, "nothing is said twice").toEqual([RECONNECTING, warning]);

    await click(p.$("[data-action=enlarge-screen]"));
    await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
    expect(p.texts("[data-recording-error]"), "in the stage and both windows").toEqual([LOST, LOST, LOST]);
    expect([p.texts("[role=alert]"), p.texts("[data-screen-stage] [role=alert]")]).toEqual([[LOST], [LOST]]);
    expect(announced).toEqual([RECONNECTING, warning]);
  });
});

describe("what a recording has to say where no Record control is (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002, 108/AC-005, 108/AC-007
  it("says it in the call window, without a card, while the room window is folded, also once the call went to another device", async () => {
    const p = await leader({ call: true });
    await p.record();
    await p.fold();
    await p.says((o) => o.onConnection?.("retrying"));
    const once = async () => {
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 1_200)))); // a card would be there by now
      expect(p.card()).toBeNull();
      expect(p.texts("[data-recording-reconnecting]")).toEqual([RECONNECTING]);
      expect(p.texts("[data-social-call] [data-recording-announcement]")).toEqual([RECONNECTING]);
      expect(p.texts("[data-recording-announcement]")).toHaveLength(1);
    };
    await once();
    await act(async () => p.engine.last().drop("disconnected", "elsewhere"));
    await vi.waitFor(() => expect(p.$("[data-social-call=ended]")?.textContent).toContain("another window or device"));
    expect(p.$("[data-social-call=ended] [data-action=rejoin]")).not.toBeNull();
    await once();
  }, 20_000);

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-005, 108/AC-007
  it("keeps what it has to say on screen in a card when the relay ends the room, until it is dismissed", async () => {
    const p = await leader();
    const host = p.relay.peer(ID, "6161", "Another host");
    await p.record();
    await p.says((o) => o.onConnection?.("retrying"));
    expect(p.card(), "the control says it").toBeNull();
    await act(async () => host.send({ ch: "control", body: { type: "end" } }));
    await vi.waitFor(() => expect(p.$("[data-room-closed]")).not.toBeNull());
    expect(p.$("[data-room-window]")).toBeNull();
    await p.cardShown();
    expect(p.texts("[data-recording-card] [data-recording-reconnecting]")).toEqual([RECONNECTING]);
    await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
    expect(p.texts("[role=alert]")).toEqual([LOST]);
    await click(p.$("[data-action=dismiss-closed]"));
    expect(p.$("[data-room-closed]")).toBeNull();
    expect(p.texts("[data-recording-card] [role=alert]")).toEqual([LOST]);
    await click(p.$("[data-recording-card] [data-action=dismiss-recording-message]"));
    expect(p.card()).toBeNull();
    expect(p.recording.view()).toEqual({ kind: "idle" });
  }, 20_000);

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("gives the focus, when the card's message is dismissed with no window beside it, to the closed room's card or back", async () => {
    const p = await leader();
    const host = p.relay.peer(ID, "6161", "Another host");
    const lost = async () => {
      await p.record();
      await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
      await p.cardShown();
    };
    const dismiss = "[data-recording-card] [data-action=dismiss-recording-message]";
    const before = document.createElement("button");
    document.body.append(before);
    teardown.push(() => before.remove());

    await act(async () => host.send({ ch: "control", body: { type: "end" } }));
    await vi.waitFor(() => expect(p.$("[data-room-closed]")).not.toBeNull());
    expect(p.$("section"), "no window").toBeNull();
    await lost();
    before.focus();
    await p.press(dismiss);
    expect(p.card()).toBeNull();
    expect(document.activeElement, "the closed room's card").toBe(p.$("[data-room-closed]"));

    await click(p.$("[data-action=dismiss-closed]"));
    await lost();
    before.focus();
    await p.press(dismiss);
    expect(p.card()).toBeNull();
    expect(document.activeElement, "where it was before").toBe(before);

    await lost();
    before.focus();
    await act(async () => p.$(dismiss)?.focus());
    before.remove();
    await click(p.$(dismiss));
    expect(p.card(), "that is gone too: the message still goes").toBeNull();
  }, 20_000);

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("keeps the reason in the room window of a leader who comes back to a room the relay ended meanwhile", async () => {
    const p = await leader();
    const host = p.relay.peer(ID, "6161", "Another host");
    await p.record();
    p.relay.drop(ID, { refuse: true });
    await p.status("reconnecting");
    await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
    host.send({ ch: "control", body: { type: "end" } }); // as the relay does when the owner has been away for two minutes
    expect(p.relay.room(ID).snapshot().ended).toBe(true);
    p.relay.allow();
    await p.status("leading"); // the owner's return opens it again (spec 050 AC-004)
    expect(p.texts("[data-room-window] [role=alert]")).toEqual([LOST]);
    expect(p.card()).toBeNull();
  }, 20_000);

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002, 108/AC-007
  it("shows the card while the room is minimised", async () => {
    const p = await leader();
    // Entered from its card, not from an address: such a room goes on beside the reader when it is minimised.
    await click(p.$("[data-action=minimise]"));
    await act(async () => p.rooms.enlarge(ID));
    await p.status("leading");
    await p.record();
    await click(p.$("[data-action=minimise]"));
    await vi.waitFor(() => expect(p.$(`[data-mini-room="${ID}"]`)).not.toBeNull());
    await p.says((o) => o.onConnection?.("retrying"));
    await p.cardShown();
    expect(p.texts("[data-recording-reconnecting]")).toEqual([RECONNECTING]);
    await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
    expect(p.texts("[data-recording-card] [role=alert]")).toEqual([LOST]);
  }, 20_000);

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002
  it("shows the card while another room is recording and its control is hidden here, and not for one that never started", async () => {
    const p = await leader();
    await p.record(OTHER_ROOM);
    expect(p.$("[data-action=record-toggle]")).toBeNull();
    await p.says((o) => o.onConnection?.("retrying"));
    await p.cardShown();
    expect(p.texts("[data-recording-reconnecting]")).toEqual([RECONNECTING]);
    expect(p.texts("[data-recording-announcement]")).toHaveLength(1);
    await act(async () => void p.recording.stop());
    expect(p.card(), "the control says it now").toBeNull();
    expect(p.$("[data-action=record-toggle]")?.textContent).toBe("Stopping…");
    expect(p.texts("[data-recording-reconnecting]")).toEqual([RECONNECTING]);

    await p.fold();
    await p.cardShown();
    p.apiStart.mockResolvedValue({ kind: "unavailable" });
    await p.says((o) => o.onChange?.("stopped"));
    await p.record(OTHER_ROOM);
    expect(p.recording.view().kind).toBe("failed");
    expect(p.card()).toBeNull();
  }, 20_000);
});

describe("when the card comes and goes (spec 108)", () => {
  // Time goes by only when the test says so (pass), or while it waits for a condition.
  beforeEach(() => void vi.useFakeTimers());

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002, 108/AC-007, 108/AC-008
  it("shows a card while the room window is folded, only with something to say, and it goes as the window opens", async () => {
    const p = await leader();
    await p.record();
    await p.fold();
    expect(p.$("[data-room-window=collapsed] [data-action=record-toggle]"), "a folded window has no children").toBeNull();
    await p.pass(1_500);
    expect(p.card(), "nothing to say").toBeNull();

    await p.says((o) => o.onConnection?.("retrying"));
    expect(p.texts("[data-recording-card] [data-recording-reconnecting]")).toEqual([RECONNECTING]);
    await vi.waitFor(() => expect(p.texts("[data-recording-announcement]")).toEqual([RECONNECTING]));
    await click(p.$("[data-action=show-room-window]"));
    expect(p.card(), "gone in the same moment").toBeNull();
    expect(p.texts("[data-recording-reconnecting]")).toEqual([RECONNECTING]);
    expect(p.texts("[data-recording-announcement]")).toEqual([RECONNECTING]);

    await p.fold();
    await p.pass(300);
    expect(p.card(), "not at once: a control may be on its way").toBeNull();
    await p.cardShown();
    await p.pass(300);
    expect(p.texts("[data-recording-announcement]"), "one region, and what was announced is not said again").toEqual([""]);
    await p.says((o) => o.onConnection?.("recovered"));
    expect(p.card()).toBeNull();
    await p.says((o) => o.onLimitWarning?.({ limit: "length", minutesLeft: 12 }));
    const warning = "Recording: about 12 minutes left before it reaches its length limit";
    expect(p.texts("[data-recording-card] [data-recording-limit-warning]")).toEqual([warning]);
    await vi.waitFor(() => expect(p.texts("[data-recording-announcement]")).toEqual([warning]));
    await p.says((o) => o.onChange?.("stopped", { reason: "length-limit", savedUntil: null }));
    expect(p.texts("[data-recording-card] [role=alert]")).toEqual(["Recording stopped: it reached its length limit."]);
    await click(p.$("[data-action=dismiss-recording-message]"));
    expect(p.card()).toBeNull();
    expect(document.activeElement, "the window beside it").toBe(p.$("[data-room-window]"));
  }, 20_000);
});
