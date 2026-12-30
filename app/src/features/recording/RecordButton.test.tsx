// @vitest-environment jsdom
// Spec 108, the leader's view: what both Record controls (the call's and lobby's button, the room window's toggle) say while
// uploads are retried, near a limit, and when a recording stopped. The recorder is a fake that says what the real one says.
import { act, createElement, Fragment } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { HostContext } from "~/features/host/host-context";
import { click, render } from "~/features/session/test-surface";
import { RecordButton, RecordToggle } from "./RecordButton";
import type { RecorderStatus, SessionRecorderOptions } from "./recorder";
import type { RecordingApi } from "./recording-api";
import { recordingControllerFor } from "./recording-controller";

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const OTHER_ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344bb";
const SAVED_UNTIL = new Date(2026, 0, 5, 18, 7, 42).getTime();
const MINUTE = 60_000;
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
});

/** The controls on one page, and a recording whose recorder the test speaks for. */
async function page(controls: (typeof RecordButton)[], interfaceLang: "english" | "hebrew" = "english") {
  const fake = createFakeHost({ url: "/Genesis.1", viewer: { id: 4242, name: "Test Leader" }, ui: { interfaceLang } });
  const reports: unknown[] = [];
  vi.spyOn(fake.host, "report").mockImplementation((r) => void reports.push({ name: r.name, data: r.data }));
  const stream = { getVideoTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
  const recorder: { says: SessionRecorderOptions | null; status: RecorderStatus; elapsed: number } = {
    says: null,
    status: "recording",
    elapsed: 0,
  };
  const apiStart = vi.fn<RecordingApi["start"]>(async () => ({ kind: "ok", id: "rec-1" }));
  const controller = recordingControllerFor(fake.host, {
    api: {
      start: apiStart,
      putMedia: vi.fn(),
      putState: vi.fn(),
      finish: vi.fn(),
    },
    call: { media: () => null, subscribe: () => () => undefined },
    roomTitle: async () => "Daf Yomi",
    reader: () => fake.host.reader.state as never,
    createMixer: () => ({ stream, setTracks: () => undefined, dispose: () => undefined }),
    createCompositor: () => ({ stream, start: () => undefined, stop: () => undefined, draw: () => undefined }),
    createRecorder: (options) => {
      recorder.says = options;
      return {
        start: () => undefined,
        stop: () => new Promise<void>(() => undefined), // what it holds is still being uploaded
        status: () => recorder.status,
        elapsed: () => recorder.elapsed,
        mimeType: () => "",
        pause: () => undefined,
        resume: () => undefined,
      };
    },
  });
  teardown.push(() => controller.dispose());
  const view = await render(
    createElement(
      HostContext.Provider,
      { value: fake.host },
      createElement(Fragment, null, ...controls.map((control, key) => createElement(control, { roomId: ROOM, key }))),
    ),
  );
  teardown.push(view.unmount);
  const texts = (selector: string) => [...view.el.querySelectorAll(selector)].map((e) => e.textContent);
  return {
    controller,
    apiStart,
    reports,
    el: view.el,
    texts,
    live: () => texts("[aria-live=polite]"),
    reconnecting: () => texts("[data-recording-reconnecting]"),
    warning: () => texts("[data-recording-limit-warning]"),
    alerts: () => texts("[role=alert]"),
    messages: () => texts("[data-recording-error]"),
    dismiss: () => click(view.el.querySelector("[data-action=dismiss-recording-message]")),
    start: (roomId = ROOM) => act(async () => controller.start(roomId)),
    says: (speak: (o: SessionRecorderOptions) => void) => act(async () => speak(recorder.says!)),
    /** Recorded time goes on, and the control's own second passes. */
    recordedFor: async (ms: number) => {
      recorder.elapsed = ms;
      await act(async () => controller.pause());
      await act(async () => controller.resume());
    },
  };
}

const CONTROLS = [RecordButton, RecordToggle];

describe("what the leader sees while a recording is in trouble (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002
  it("says that it is reconnecting in a polite live region that was there before, also while stopping, until uploads work", async () => {
    for (const control of CONTROLS) {
      const p = await page([control]);
      await p.start();
      const region = p.el.querySelector("[aria-live=polite]");
      expect(region?.getAttribute("role")).toBe("status");
      expect([p.live(), p.reconnecting()]).toEqual([[""], []]);

      await p.says((o) => o.onConnection?.("retrying"));
      expect(p.live()).toEqual(["Recording: reconnecting…"]);
      expect(p.reconnecting()).toEqual(["Recording: reconnecting…"]);
      expect(p.controller.view()).toMatchObject({ kind: "recording", roomId: ROOM });
      await p.says((o) => o.onConnection?.("recovered"));
      expect([p.live(), p.reconnecting()]).toEqual([[""], []]);

      await p.says((o) => o.onConnection?.("retrying"));
      await act(async () => void p.controller.stop());
      expect(p.controller.view().kind).toBe("stopping");
      expect(p.reconnecting()).toEqual(["Recording: reconnecting…"]);
      await p.says((o) => o.onConnection?.("recovered"));
      expect(p.reconnecting()).toEqual([]);
      expect(p.el.querySelector("[aria-live=polite]"), "the same region throughout").toBe(region);
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002
  it("announces it once: again only for a new outage, by one of the controls on the page, and pausing changes nothing", async () => {
    const p = await page(CONTROLS);
    await p.start();
    const announced: string[] = [];
    const observer = new MutationObserver((changes) =>
      changes.forEach((c) => c.addedNodes.forEach((n) => announced.push(n.textContent ?? ""))),
    );
    teardown.push(() => observer.disconnect());
    p.el
      .querySelectorAll("[aria-live=polite]")
      .forEach((region) => observer.observe(region, { childList: true, subtree: true, characterData: true }));

    await p.says((o) => o.onConnection?.("retrying"));
    expect(p.reconnecting(), "both controls show it").toHaveLength(2);
    await p.recordedFor(30_000);
    expect(p.reconnecting()).toHaveLength(2);
    expect(announced).toEqual(["Recording: reconnecting…"]);
    await p.says((o) => o.onConnection?.("recovered"));
    await p.says((o) => o.onConnection?.("retrying"));
    expect(announced).toEqual(["Recording: reconnecting…", "Recording: reconnecting…"]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002
  it("no longer says that it is reconnecting once the recording has ended", async () => {
    for (const status of ["stopped", "failed"] as const) {
      const p = await page([RecordToggle]);
      await p.start();
      await p.says((o) => o.onConnection?.("retrying"));
      expect(p.reconnecting()).toHaveLength(1);
      await p.says((o) => o.onChange?.(status, { reason: "size-limit", savedUntil: SAVED_UNTIL }));
      expect([p.live(), p.reconnecting()]).toEqual([[""], []]);
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-005
  it("says that the connection was lost for too long, and up to what time of day everything was saved", async () => {
    const time = new Date(SAVED_UNTIL).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    expect(time).toContain(":07");
    for (const control of CONTROLS) {
      const p = await page([control]);
      await p.start();
      await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: SAVED_UNTIL }));
      expect(p.alerts()).toEqual([
        `Recording stopped: the connection to Sefaria was lost for too long. Everything up to ${time} was saved.`,
      ]);
      await p.start();
      await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
      expect(p.alerts()).toEqual(["Recording stopped: the connection to Sefaria was lost for too long. Nothing was saved."]);
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-006
  it("says in plain words why the server refused the recording, and reports only the kind", async () => {
    const reasons = [
      ["size-limit", "Recording stopped: it reached its size limit."],
      ["ended-elsewhere", "Recording stopped: it was ended elsewhere."],
      ["not-allowed", "Recording stopped: you are no longer allowed to record this room."],
      ["refused", "Recording stopped: the recording could not continue."],
      ["recorder", "Recording stopped: the browser could not go on recording."],
    ] as const;
    for (const control of CONTROLS) {
      const p = await page([control]);
      for (const [reason, text] of reasons) {
        await p.start();
        await p.says((o) => o.onChange?.("failed", { reason, savedUntil: SAVED_UNTIL }));
        expect(p.alerts()).toEqual([text]);
        expect(p.reports.at(-1)).toEqual({ name: "recording.error", data: { kind: reason } });
      }
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("keeps the stop message until the leader dismisses it or starts a new recording", async () => {
    for (const status of ["stopped", "failed"] as const) {
      const p = await page(CONTROLS);
      await p.start();
      await p.says((o) => o.onChange?.(status, { reason: "size-limit", savedUntil: SAVED_UNTIL }));
      const message = "Recording stopped: it reached its size limit.";
      expect(p.messages(), "both controls show it").toEqual([message, message]);
      expect(p.alerts(), "read once").toEqual([message]);
      expect(p.texts("[data-action=dismiss-recording-message]")).toEqual(["Dismiss", "Dismiss"]);
      await p.dismiss();
      expect([p.messages(), p.alerts()]).toEqual([[], []]);
      expect(document.activeElement, "the focus goes to Record").toBe(p.el.querySelector("[data-action=record]"));
      expect(p.controller.view()).toEqual({ kind: "idle" });

      await p.start();
      await p.says((o) => o.onChange?.(status, { reason: "size-limit", savedUntil: SAVED_UNTIL }));
      expect([p.messages(), p.alerts()]).toEqual([[message, message], [message]]);
      await click(p.el.querySelector("[data-action=record]"));
      expect(p.controller.view().kind).toBe("recording");
      expect([p.messages(), p.alerts()]).toEqual([[], []]);
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-008
  it("announces once about how many minutes remain, and the minutes shown go down with the recorded time", async () => {
    for (const control of CONTROLS) {
      const p = await page([control]);
      await p.start();
      await p.recordedFor(108 * MINUTE);
      await p.says((o) => o.onLimitWarning?.({ limit: "length", minutesLeft: 12 }));
      const said = "Recording: about 12 minutes left before it reaches its length limit";
      expect([p.live(), p.warning()]).toEqual([[said], [said]]);
      await p.recordedFor(111 * MINUTE);
      expect(p.warning()).toEqual(["Recording: about 9 minutes left before it reaches its length limit"]);
      await p.recordedFor(120 * MINUTE - 5_000);
      expect(p.warning()).toEqual(["Recording: about 1 minute left before it reaches its length limit"]);
      expect(p.live(), "not announced again").toEqual([said]);
    }
    const p = await page([RecordToggle]);
    await p.start();
    await p.says((o) => o.onLimitWarning?.({ limit: "size", minutesLeft: 7 }));
    expect(p.warning()).toEqual(["Recording: about 7 minutes left before it reaches its size limit"]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-008
  it("says which limit a clean stop reached, and reports it as a stop and not as an error", async () => {
    for (const control of CONTROLS) {
      const p = await page([control]);
      for (const [reason, text] of [
        ["length-limit", "Recording stopped: it reached its length limit."],
        ["size-limit", "Recording stopped: it reached its size limit."],
      ] as const) {
        await p.start();
        await p.says((o) => o.onLimitWarning?.({ limit: "length", minutesLeft: 12 }));
        await p.says((o) => o.onChange?.("stopping"));
        expect(p.warning()).toEqual([]);
        await p.says((o) => o.onChange?.("stopped", { reason, savedUntil: SAVED_UNTIL }));
        expect(p.alerts()).toEqual([text]);
        expect(p.reports.at(-1)).toEqual({ name: "recording.stop", data: { durationS: 0, kind: reason } });
      }
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002, 108/AC-005, 108/AC-006, 108/AC-008
  it("says all of it in Hebrew when the interface is Hebrew", async () => {
    const p = await page([RecordToggle], "hebrew");
    const time = new Date(SAVED_UNTIL).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    await p.start();
    await p.says((o) => o.onConnection?.("retrying"));
    expect(p.live()).toEqual(["מקליטים: מתחברים מחדש…"]);
    await p.says((o) => o.onConnection?.("recovered"));
    await p.says((o) => o.onLimitWarning?.({ limit: "length", minutesLeft: 12 }));
    expect(p.live()).toEqual(["מקליטים: נשארו בערך 12 דקות עד מגבלת האורך"]);
    const stops = [
      ["connection-lost", `ההקלטה נעצרה: החיבור לספריא אבד ליותר מדי זמן. הכול עד \u2068${time}\u2069 נשמר.`],
      ["length-limit", "ההקלטה נעצרה: היא הגיעה למגבלת האורך."],
      ["size-limit", "ההקלטה נעצרה: היא הגיעה למגבלת הגודל."],
      ["ended-elsewhere", "ההקלטה נעצרה: היא הסתיימה במקום אחר."],
      ["not-allowed", "ההקלטה נעצרה: אין לך עוד הרשאה להקליט בחדר הזה."],
      ["refused", "ההקלטה נעצרה: אי אפשר היה להמשיך בה."],
      ["recorder", "ההקלטה נעצרה: הדפדפן לא יכול היה להמשיך להקליט."],
    ] as const;
    for (const [reason, text] of stops) {
      await p.start();
      await p.says((o) => o.onChange?.("failed", { reason, savedUntil: SAVED_UNTIL }));
      expect(p.alerts()).toEqual([text]);
    }
    expect(p.texts("[data-action=dismiss-recording-message]")).toEqual(["סגירה"]);
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-004
  it("says that a recording of this room is already running when the server says so; other start failures keep their text", async () => {
    const answers = [
      ["english", "already-recording", "A recording of this room is already running."],
      ["english", "forbidden", "Recording is not available right now"],
      ["english", "unavailable", "Recording is not available right now"],
      ["hebrew", "already-recording", "כבר מתבצעת הקלטה של החדר הזה."],
    ] as const;
    for (const control of CONTROLS) {
      for (const [lang, kind, text] of answers) {
        const p = await page([control], lang);
        p.apiStart.mockResolvedValue({ kind });
        await p.start();
        expect(p.alerts()).toEqual([text]);
      }
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002
  it("shows Stopping…, disabled, while another room's recording is still being saved, then offers Record", async () => {
    for (const control of CONTROLS) {
      const p = await page([control]);
      const buttons = () => [...p.el.querySelectorAll("button")].map((b) => [b.textContent, b.disabled]);
      await p.start(OTHER_ROOM);
      expect(buttons(), "recording elsewhere: nothing to offer here").toEqual([]);
      await act(async () => void p.controller.stop());
      await p.says((o) => o.onConnection?.("retrying"));
      expect(buttons()).toEqual([["Stopping…", true]]);
      expect(p.reconnecting()).toEqual(["Recording: reconnecting…"]);

      await p.start(); // what Record this session does in a new room
      expect(p.apiStart, "nothing is started or queued").toHaveBeenCalledTimes(1);
      expect(buttons()).toEqual([["Stopping…", true]]);

      await p.says((o) => o.onChange?.("stopped"));
      expect(buttons()).toEqual([["Record", false]]);
      expect([p.reconnecting(), p.alerts()]).toEqual([[], []]);
      expect(p.apiStart).toHaveBeenCalledTimes(1);
    }
  });

  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-005, 108/AC-007, 108/AC-008
  it("says why a recording of another room ended by itself, until it is dismissed; that one did not start is said only there", async () => {
    for (const control of CONTROLS) {
      const p = await page([control]);
      await p.start(OTHER_ROOM);
      await p.says((o) => o.onChange?.("failed", { reason: "connection-lost", savedUntil: null }));
      expect(p.alerts()).toEqual(["Recording stopped: the connection to Sefaria was lost for too long. Nothing was saved."]);
      await p.dismiss();
      expect(p.alerts()).toEqual([]);
      await p.start(OTHER_ROOM);
      await p.says((o) => o.onChange?.("stopped", { reason: "length-limit", savedUntil: SAVED_UNTIL }));
      expect(p.alerts()).toEqual(["Recording stopped: it reached its length limit."]);
      p.apiStart.mockResolvedValue({ kind: "unavailable" });
      await p.start(OTHER_ROOM);
      expect(p.controller.view()).toEqual({ kind: "failed", roomId: OTHER_ROOM, reason: "unavailable" });
      expect(p.alerts()).toEqual([]);
    }
  });
});
