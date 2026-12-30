// @vitest-environment jsdom
// Spec 108: Start a room with "Record this session" while the last room's recording is still being saved. The real Start dialog,
// persistent mount and controllers, with the fake host as the reader, the test relay and a fake rooms API and recorder.
import { act, createElement, Fragment } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { RoomsApiContext, type RoomsApi } from "~/features/api/rooms-api";
import { HostContext } from "~/features/host/host-context";
import type { SessionRecorderOptions } from "~/features/recording/recorder";
import type { RecordingApi } from "~/features/recording/recording-api";
import { recordingControllerFor } from "~/features/recording/recording-controller";
import { StartRoom } from "~/features/rooms/StartRoom";
import { roomControllerFor } from "~/features/session/controller";
import { installTestRelay } from "~/features/session/test-relay";
import { click, render } from "~/features/session/test-surface";
import { PersistentView } from "./persistent";

const OLD_ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344aa";
const NEW_ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344cc";
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  sessionStorage.clear();
});

describe("Record this session while the last recording is still being saved (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-002
  it("leaves the leader of the new room looking at Stopping… and the reconnecting notice, then at Record", async () => {
    const relay = installTestRelay({ owners: ["4242"] });
    teardown.push(() => relay.restore());
    const { host } = createFakeHost({ url: "/Genesis.1", viewer: { id: 4242, name: "Test Leader" } });
    const rooms = roomControllerFor(host);
    teardown.push(() => rooms.dispose());
    const start = vi.fn<RecordingApi["start"]>(async () => ({ kind: "ok", id: "rec-1" }));
    const stream = { getVideoTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    let says: SessionRecorderOptions | null = null;
    const recording = recordingControllerFor(host, {
      api: { start, putMedia: vi.fn(), putState: vi.fn(), finish: vi.fn() },
      call: { media: () => null, subscribe: () => () => undefined },
      roomTitle: async () => "The last room",
      reader: () => host.reader.state as never,
      createMixer: () => ({ stream, setTracks: () => undefined, dispose: () => undefined }),
      createCompositor: () => ({ stream, start: () => undefined, stop: () => undefined, draw: () => undefined }),
      createRecorder: (options) => {
        says = options;
        return {
          start: () => undefined,
          stop: () => new Promise<void>(() => undefined),
          status: () => "stopping",
          elapsed: () => 0,
          mimeType: () => "",
        };
      },
    });
    teardown.push(() => recording.dispose());
    const asked = vi.spyOn(recording, "start");
    const room = {
      id: NEW_ROOM,
      title: "The next room",
      ownerUserId: 4242,
      role: "owner" as const,
      createdAt: "2026-11-25T00:00:00.000Z",
      updatedAt: "2026-11-25T00:00:00.000Z",
      calls: { available: false },
    };
    const api = {
      getRoom: vi.fn(async () => ({ kind: "member" as const, room })),
      join: vi.fn(),
      list: vi.fn(async () => []),
      create: vi.fn(async () => room),
    } as unknown as RoomsApi;
    const page = createElement(Fragment, null, createElement(StartRoom), createElement(PersistentView, { host }));
    const view = await render(
      createElement(HostContext.Provider, { value: host }, createElement(RoomsApiContext.Provider, { value: api }, page)),
    );
    teardown.push(view.unmount);
    const $ = <E extends HTMLElement>(selector: string) => view.el.querySelector<E>(selector);

    await act(async () => recording.start(OLD_ROOM));
    await act(async () => void recording.stop());
    await act(async () => says!.onConnection?.("retrying"));

    await click($("[data-action=start-room]"));
    await click($("[data-session-kind=recording]"));
    expect($<HTMLInputElement>("[data-record-session]")!.checked).toBe(true);
    const name = $<HTMLInputElement>("[data-room-name]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, room.title);
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click($("[data-action=confirm-start-room]"));
    await vi.waitFor(() => expect($("[data-follow-status]")?.getAttribute("data-follow-status")).toBe("leading"), {
      timeout: 4_000,
    });
    const control = () => $<HTMLButtonElement>("[data-room-window] [data-action=record-toggle]");
    expect([control()?.textContent, control()?.disabled]).toEqual(["Stopping…", true]);
    expect($("[data-recording-reconnecting]")?.textContent).toBe("Recording: reconnecting…");
    await vi.waitFor(() => expect(asked).toHaveBeenLastCalledWith(NEW_ROOM), { timeout: 4_000 });
    expect([control()?.textContent, control()?.disabled]).toEqual(["Stopping…", true]);

    await act(async () => says!.onChange?.("stopped"));
    expect([control()?.textContent, control()?.disabled]).toEqual(["Record", false]);
    expect(
      start.mock.calls.map(([roomId]) => roomId),
      "nothing was queued",
    ).toEqual([OLD_ROOM]);
  });
});
