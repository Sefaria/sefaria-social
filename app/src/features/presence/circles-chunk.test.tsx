// @vitest-environment jsdom
// Spec 112: the circles beside verses load with the room, not at startup. When their chunk cannot be loaded, only they (and the
// marks on words, in the same chunk) are missing, and that is reported once.
// (That they are out of the entry is asserted on the real build, in app/src/surface/build.contract.test.ts.)
import { createElement, StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { HostContext } from "~/features/host/host-context";
import { roomControllerFor } from "~/features/session/controller";
import { FollowBar } from "~/features/session/FollowBar";
import { installTestRelay } from "~/features/session/test-relay";
import { click, render } from "~/features/session/test-surface";

const asked = vi.hoisted(() => vi.fn());
vi.mock("~/features/room/JoinOnArrival", () => {
  asked();
  throw new Error("the chunk did not load");
});

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344cc";
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  document.body.replaceChildren();
  sessionStorage.clear();
});

describe("the circles beside verses when their chunk does not load (spec 112)", () => {
  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-009
  it("costs the circles only: the room window stands, shows each person's place and follows them", async () => {
    const relay = installTestRelay();
    teardown.push(() => relay.restore());
    relay.peer(ROOM, "5151", "Leader").send({
      ch: "state",
      body: { type: "keyframe", seq: 0, t: 0, snapshot: { v: 1, url: "/Genesis.12", nav: null, slices: {} } },
    });
    const fake = createFakeHost({
      url: `/Genesis.12?ctx=social.room.${ROOM}`,
      viewer: { id: 4242, name: "Test Learner" },
    });
    const column = document.createElement("main");
    document.body.append(column);
    fake.renderSegments(["Genesis 12:3"], column);
    const controller = roomControllerFor(fake.host);
    teardown.push(() => controller.dispose());
    const view = await render(
      // As the surface mounts it: every effect runs twice.
      createElement(
        StrictMode,
        null,
        createElement(HostContext.Provider, { value: fake.host }, createElement(FollowBar, { roomId: ROOM })),
      ),
    );
    teardown.push(view.unmount);
    await vi.waitFor(() => expect(asked, "the follow bar asks for the circles' chunk").toHaveBeenCalled());

    const status = () => view.el.querySelector("[data-follow-status]")?.getAttribute("data-follow-status");
    await vi.waitFor(() => expect(status()).toBe("live"));
    relay.peer(ROOM, "6161", "Reader B").send({
      ch: "presence",
      body: { type: "status", following: null, away: false, at: { ref: "Genesis 12:3" } },
    });
    const person = (sel: string) => view.el.querySelector(`[data-participant="6161"] ${sel}`);
    await vi.waitFor(() => expect(person("[data-place]")?.textContent).toBe("Genesis 12:3"));
    await click(person("button[data-action=follow]"));
    await vi.waitFor(() => expect(person("button[data-action=follow]")?.getAttribute("aria-pressed")).toBe("true"));
    expect(view.el.querySelector("[data-room-window]")?.getAttribute("data-room-window")).toBe("open");
    expect(column.querySelectorAll("[data-circle]")).toHaveLength(0);
    expect(fake.calls.report).toEqual([{ kind: "error", name: "segment_presence_not_loaded" }]);
  });
});
