// @vitest-environment jsdom
// Spec 108: the recording's card is its own chunk. When it cannot be loaded there is no card, and that is reported once.
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { HostContext } from "~/features/host/host-context";
import { render } from "~/features/session/test-surface";
import type { RecordingApi } from "./recording-api";
import { recordingControllerFor } from "./recording-controller";
import { RecordingSlot } from "./RecordingSlot";

vi.mock("./RecordingCard", () => {
  throw new Error("the chunk did not load");
});

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
});

describe("the recording's card when its chunk does not load (spec 108)", () => {
  // @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
  // @ac 108/AC-007
  it("reports one error with its kind only, however many recordings follow, and shows nothing", async () => {
    const fake = createFakeHost({ url: "/Genesis.1", viewer: { id: 4242, name: "Test Leader" } });
    const report = vi.spyOn(fake.host, "report");
    const controller = recordingControllerFor(fake.host, {
      // A start that is refused is something to say, without a recorder.
      api: {
        start: vi.fn<RecordingApi["start"]>(async () => ({ kind: "unavailable" })),
        putMedia: vi.fn(),
        putState: vi.fn(),
        finish: vi.fn(),
      },
      call: { media: () => null, subscribe: () => () => undefined },
      roomTitle: async () => "Daf Yomi",
    });
    teardown.push(() => controller.dispose());
    const view = await render(createElement(HostContext.Provider, { value: fake.host }, createElement(RecordingSlot)));
    teardown.push(view.unmount);
    const failures = () => report.mock.calls.map(([r]) => r).filter((r) => r.data?.kind === "card_load");
    expect(failures()).toEqual([]);

    await act(async () => controller.start(ROOM));
    await vi.waitFor(() => expect(failures()).toEqual([{ kind: "error", name: "recording.error", data: { kind: "card_load" } }]));
    await act(async () => controller.dismiss());
    await act(async () => controller.start(ROOM));
    expect(controller.view().kind).toBe("failed");
    expect(failures()).toHaveLength(1);
    expect(view.el.innerHTML).toBe("");
  });
});
