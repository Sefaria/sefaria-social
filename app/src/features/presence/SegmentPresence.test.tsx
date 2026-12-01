// @vitest-environment jsdom
// Spec 068: circles beside the verses people in the room are reading. The follow bar is rendered with the fake host as the reader
// (its contract 1.3 reader.segments, over segments the test renders), the test relay as the relay and a fake rooms API. App
// modules load through import.meta.glob so that, on a base without them, the first assertion fails.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import type * as ControllerModule from "~/features/session/controller";
import type * as RelayModule from "~/features/session/test-relay";
import type * as SurfaceModule from "~/features/session/test-surface";
import type * as FollowBarModule from "~/features/session/FollowBar";
import type * as HostContextModule from "~/features/host/host-context";
import type * as RoomsApiModule from "~/features/api/rooms-api";
import type * as SegmentPresenceModule from "./SegmentPresence";

const mods = {
  presence: import.meta.glob<typeof SegmentPresenceModule>("./SegmentPresence.tsx"),
  controller: import.meta.glob<typeof ControllerModule>("../session/controller.ts"),
  relay: import.meta.glob<typeof RelayModule>("../session/test-relay.ts"),
  surface: import.meta.glob<typeof SurfaceModule>("../session/test-surface.tsx"),
  bar: import.meta.glob<typeof FollowBarModule>("../session/FollowBar.tsx"),
  host: import.meta.glob<typeof HostContextModule>("../host/host-context.tsx"),
  api: import.meta.glob<typeof RoomsApiModule>("../api/rooms-api.ts"),
};

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-0011223344bb";
const CTX = `ctx=social.room.${ID}`;
const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  document.body.replaceChildren();
  try {
    sessionStorage.clear();
  } catch {
    // ignore
  }
});

async function inRoom(opts: { segmentsSupported?: boolean } = {}) {
  const presence = await mods.presence["./SegmentPresence.tsx"]?.();
  expect(presence, "app/src/features/presence/SegmentPresence.tsx exists").toBeDefined();
  const controllerMod = (await mods.controller["../session/controller.ts"]!())!;
  const { FollowBar } = (await mods.bar["../session/FollowBar.tsx"]!())!;
  const { installTestRelay } = (await mods.relay["../session/test-relay.ts"]!())!;
  const { HostContext } = (await mods.host["../host/host-context.tsx"]!())!;
  const { RoomsApiContext } = (await mods.api["../api/rooms-api.ts"]!())!;
  const { render, click } = (await mods.surface["../session/test-surface.tsx"]!())!;
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  const leader = relay.peer(ID, "5151", "Leader");
  leader.send({
    ch: "state",
    body: { type: "keyframe", seq: 0, t: 0, snapshot: { v: 1, url: "/Genesis.12", nav: null, slices: {} } },
  });
  const fake = createFakeHost({
    url: `/Genesis.12?${CTX}`,
    viewer: { id: 4242, name: "Test Learner" },
    ...(opts.segmentsSupported === false ? { segmentsSupported: false } : {}),
  });
  const column = document.createElement("main");
  document.body.append(column);
  const [s3, s4, s7] = fake.renderSegments(["Genesis 12:3", "Genesis 12:4", "Genesis 12:7"], column);
  const controller = controllerMod.roomControllerFor(fake.host);
  teardown.push(() => controller.dispose());
  const api = {
    getRoom: vi.fn(async () => ({
      kind: "member" as const,
      room: {
        id: ID,
        title: "Bereshit study",
        ownerUserId: 5151,
        role: "member" as const,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        calls: { available: false },
      },
    })),
    join: vi.fn(),
  };
  const view = await render(
    createElement(
      HostContext.Provider,
      { value: fake.host },
      createElement(RoomsApiContext.Provider, { value: api }, createElement(FollowBar, { roomId: ID })),
    ),
  );
  teardown.push(view.unmount);
  await vi.waitFor(() => expect(view.el.querySelector("[data-follow-status]")?.getAttribute("data-follow-status")).toBe("live"));
  return { fake, relay, view, click, controller, segs: { s3: s3!, s4: s4!, s7: s7! } };
}

const circles = (seg: Element) => [...seg.querySelectorAll<HTMLButtonElement>("[data-decorations] button[data-circle]")];
const labels = (seg: Element) => circles(seg).map((b) => b.getAttribute("aria-label"));
const place = (ref: string | null) => ({ type: "status", following: null, away: false, at: ref ? { ref } : null });

describe("circles beside verses (spec 068)", () => {
  // @feature SESS-078 A circle beside the verse each person in the room is reading
  // @ac 068/AC-002
  it("shows a circle beside the verse another member is reading, moves it with them, and takes it away", async () => {
    const { relay, segs } = await inRoom();
    const b = relay.peer(ID, "6161", "Reader B");
    b.send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(labels(segs.s3)).toEqual(["Reader B, reading Genesis 12:3"]));
    expect(circles(segs.s3)[0]?.textContent).toBe("R");
    expect(labels(segs.s4)).toEqual([]);
    b.send({ ch: "presence", body: place("Genesis 12:7") });
    await vi.waitFor(() => expect(labels(segs.s7)).toEqual(["Reader B, reading Genesis 12:7"]));
    expect(labels(segs.s3)).toEqual([]);
    b.send({ ch: "presence", body: place(null) });
    await vi.waitFor(() => expect(labels(segs.s7)).toEqual([]));
    b.send({ ch: "presence", body: place("Genesis 12:4") });
    await vi.waitFor(() => expect(labels(segs.s4)).toEqual(["Reader B, reading Genesis 12:4"]));
    b.leave();
    await vi.waitFor(() => expect(labels(segs.s4)).toEqual([]));
  });

  // @ac 068/AC-003
  // @ac 068/AC-004
  it("folds followers into whom they follow, caps a verse at three and +N, and names each circle", async () => {
    const { relay, segs } = await inRoom();
    const b = relay.peer(ID, "6161", "Reader B");
    b.send({ ch: "presence", body: place("Genesis 12:3") });
    const c = relay.peer(ID, "7171", "Reader C");
    c.send({ ch: "presence", body: { type: "status", following: "6161", away: false, at: null } });
    for (const [id, name] of [
      ["8181", "Reader D"],
      ["9191", "Reader E"],
      ["1212", "Reader F"],
    ] as const)
      relay.peer(ID, id, name).send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() =>
      expect(labels(segs.s3)).toEqual([
        "Reader B, reading Genesis 12:3, 1 following",
        "Reader D, reading Genesis 12:3",
        "Reader E, reading Genesis 12:3",
      ]),
    );
    expect(segs.s3.querySelector("[data-decorations] [data-more]")?.textContent).toBe("+1");
    expect(segs.s3.querySelector('[data-circle="6161"] [data-followers]')?.textContent).toBe("+1");
    b.send({ ch: "presence", body: { type: "status", following: null, away: true } });
    await vi.waitFor(() => expect(labels(segs.s3)[0]).toBe("Reader B, away, reading Genesis 12:3, 1 following"));
    expect(circles(segs.s3)[0]?.hasAttribute("data-away")).toBe(true);
  });

  // @ac 068/AC-005
  it("opens a popover with Follow and moves nothing until Follow; Escape closes it and returns focus", async () => {
    const { relay, segs, view, click, fake } = await inRoom();
    relay.peer(ID, "6161", "Reader B").send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    const goes = fake.calls.go.length;
    const urlBefore = fake.url();
    const circle = circles(segs.s3)[0]!;
    await click(circle);
    const dialog = () => document.querySelector<HTMLElement>("[data-presence-popover]");
    expect([dialog()?.tagName, dialog()?.hasAttribute("open")]).toEqual(["DIALOG", true]);
    expect(dialog()?.textContent).toContain("Reader B");
    expect(dialog()?.textContent).toContain("Genesis 12:3");
    expect([fake.calls.go.length, fake.url()]).toEqual([goes, urlBefore]);
    expect(circle.getAttribute("aria-expanded")).toBe("true");

    dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(document.activeElement).toBe(circle);

    await click(circle);
    await click(dialog()!.querySelector("button[data-action=follow]"));
    await vi.waitFor(() =>
      expect(view.el.querySelector('[data-participant="6161"] button[data-action=follow]')?.getAttribute("aria-pressed")).toBe(
        "true",
      ),
    );
    expect(dialog()).toBeNull();
  });

  // @ac 068/AC-006
  it("draws nothing and reports nothing on a reader older than 1.3", async () => {
    const { relay, segs, fake } = await inRoom({ segmentsSupported: false });
    relay.peer(ID, "6161", "Reader B").send({ ch: "presence", body: place("Genesis 12:3") });
    await new Promise((r) => setTimeout(r, 300));
    expect(labels(segs.s3)).toEqual([]);
    expect(fake.calls.report).toEqual([]);
  });

  // @ac 068/AC-006
  it("takes every circle away when the viewer leaves the room", async () => {
    const { relay, segs, controller } = await inRoom();
    relay.peer(ID, "6161", "Reader B").send({ ch: "presence", body: place("Genesis 12:3") });
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(1));
    controller.leave(ID);
    await vi.waitFor(() => expect(circles(segs.s3)).toHaveLength(0));
  });
});
