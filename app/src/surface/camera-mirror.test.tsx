// @vitest-environment jsdom
// Spec 104: the learner's own camera is drawn as a mirror (the tile and the pre-join preview); everyone else's camera, a screen
// share and the recording are not. jsdom applies no CSS modules, so these read `data-mirror`, which sits on exactly the elements
// the `videoMirror` class does; the rule itself is read from the stylesheet, and e2e/camera-mirror.spec.ts reads the computed
// transform in Chromium.
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { callControllerFor } from "~/features/av/call-controller";
import type { CallController } from "~/features/av/call-controller";
import { CallWindowSize, type FrameSize } from "~/features/av/CallWindow";
import type { CallParticipant } from "~/features/av/media";
import { createFakeEngine } from "~/features/av/test-media";
import { tileVideos } from "~/features/av/tile-registry";
import { Tiles, Video } from "~/features/av/Tiles";
import { RoomsApiContext } from "~/features/api/rooms-api";
import { HostContext } from "~/features/host/host-context";
import { createCompositor, type CompositorCanvas } from "~/features/recording/compositor";
import { roomControllerFor } from "~/features/session/controller";
import { installTestRelay } from "~/features/session/test-relay";
import { render } from "~/features/session/test-surface";
import { PersistentView } from "./persistent";

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455"; // the room of the tests below
const teardown: (() => void)[] = [];
beforeEach(() => {
  // Spec 115: this person left the call and stayed in the room, so coming in does not join them and Join call is there.
  sessionStorage.setItem("social.roomCalls", JSON.stringify({ [ROOM]: { state: "left", mic: false, camera: false } }));
});
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  localStorage.clear();
  vi.restoreAllMocks();
});

const controller = { media: () => null, role: () => "member" } as unknown as CallController;
const person = (id: string, name: string, local: boolean, extra: Partial<CallParticipant> = {}): CallParticipant => ({
  id,
  name,
  local,
  mic: true,
  camera: true,
  screen: false,
  speaking: false,
  ...extra,
});
const dana = person("u:4242", "Dana", true);
const avi = person("u:5151", "Avi", false);

async function tiles(participants: CallParticipant[], size: FrameSize = "small", dir?: "rtl") {
  const inner = createElement(CallWindowSize.Provider, { value: size }, createElement(Tiles, { controller, participants }));
  const view = await render(dir ? createElement("div", { dir }, inner) : inner);
  teardown.push(view.unmount);
  return view.el;
}
const cameraOf = (root: Element, id: string) => root.querySelector<HTMLVideoElement>(`[data-participant="${id}"] video`);
const screenOf = (root: Element, id: string) => root.querySelector<HTMLVideoElement>(`[data-participant-screen="${id}"] video`);
const mirrored = (el: Element | null) => el?.hasAttribute("data-mirror") ?? false;

describe("your own camera is a mirror (spec 104)", () => {
  // @ac 104/AC-001
  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  it("draws the learner's own camera tile mirrored in every window size, and the pill shows no picture", async () => {
    for (const size of ["small", "medium", "large", "custom", "strip"] as const) {
      const root = await tiles([dana], size);
      const own = cameraOf(root, "u:4242");
      expect(own, `${size}: the camera tile shows a video`).not.toBeNull();
      expect(mirrored(own), `${size}: the camera tile is mirrored`).toBe(true);
    }
    const pill = await tiles([dana], "pill");
    expect(pill.querySelector("video")).toBeNull();
    // the mirror is a class on the same element (the rule is checked below), so data-mirror and the class go together
    expect(cameraOf(await tiles([dana]), "u:4242")?.className).toMatch(/videoMirror/);
  });

  // @ac 104/AC-002
  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  it("draws the pre-join preview mirrored", async () => {
    const ID = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
    const room = {
      id: ID,
      title: "Daf Yomi",
      ownerUserId: 5151,
      role: "member" as const,
      createdAt: "2026-11-23T00:00:00.000Z",
      updatedAt: "2026-11-23T00:00:00.000Z",
      calls: { available: true },
    };
    const relay = installTestRelay();
    teardown.push(() => relay.restore());
    relay.peer(ID, "5151", "Avi Owner");
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
    const fake = createFakeHost({ url: `/Genesis.1?ctx=social.room.${ID}`, viewer: { id: 4242, name: "Test Learner" } });
    const engine = createFakeEngine();
    const api = {
      getRoom: vi.fn(async () => ({ kind: "member" as const, room })),
      join: vi.fn(async () => ({ kind: "joined" as const, room })),
      getCallToken: vi.fn(async () => ({
        kind: "ok" as const,
        url: "wss://livekit.test",
        token: "call-token",
        expiresAt: "2026-11-24T00:10:00Z",
      })),
    };
    const rooms = roomControllerFor(fake.host);
    teardown.push(() => rooms.dispose());
    const calls = callControllerFor(fake.host, { api, loadEngine: async () => engine });
    teardown.push(() => calls.dispose());
    const view = await render(
      createElement(
        HostContext.Provider,
        { value: fake.host },
        createElement(RoomsApiContext.Provider, { value: api }, createElement(PersistentView, { host: fake.host })),
      ),
    );
    teardown.push(view.unmount);
    const $ = <E extends Element = HTMLElement>(sel: string) => document.querySelector<E>(sel);
    await vi.waitFor(() => expect($('[data-action="join-call"]')).not.toBeNull());
    await act(async () => $('[data-action="join-call"]')!.click());
    await vi.waitFor(() => expect($('[data-action="toggle-camera"]')).not.toBeNull());
    await act(async () => $('[data-action="toggle-camera"]')!.click());
    await vi.waitFor(() => expect($("video[data-preview]")).not.toBeNull());
    expect(mirrored($("video[data-preview]"))).toBe(true);
    expect($("video[data-preview]")?.className).toMatch(/preview/);
    expect($("video[data-preview]")?.className).toMatch(/videoMirror/);
  });

  // @ac 104/AC-003
  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  it("shows the learner's camera mirrored to the learner only, and every other camera as captured", async () => {
    const root = await tiles([dana, avi]);
    expect(mirrored(cameraOf(root, "u:4242"))).toBe(true);
    expect(cameraOf(root, "u:5151")).not.toBeNull();
    expect(mirrored(cameraOf(root, "u:5151"))).toBe(false);
    // Avi's window: Avi is the local one and Dana the remote one
    const aviView = await tiles([
      { ...avi, local: true },
      { ...dana, local: false },
    ]);
    expect(mirrored(cameraOf(aviView, "u:5151"))).toBe(true);
    expect(mirrored(cameraOf(aviView, "u:4242"))).toBe(false);
  });

  // @ac 104/AC-004
  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  it("records the learner's camera unflipped: the registered element is the mirrored one and the compositor draws it straight", async () => {
    await tiles([dana, avi]);
    const registered = tileVideos().find((t) => t.participantId === "u:4242");
    expect(registered, "the camera tile registered its video").toBeDefined();
    expect(mirrored(registered!.el), "the registered element is the mirrored one").toBe(true);
    Object.defineProperty(registered!.el, "videoWidth", { value: 640, configurable: true });
    Object.defineProperty(registered!.el, "videoHeight", { value: 480, configurable: true });
    const drawn: unknown[][] = [];
    const flips: string[] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_t, name: string) =>
          name === "drawImage"
            ? (...args: unknown[]) => void drawn.push(args)
            : name === "scale" || name === "setTransform" || name === "transform"
              ? (...args: unknown[]) => void flips.push(`${name}(${args.join(",")})`)
              : () => undefined,
        set: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
    const canvas: CompositorCanvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      captureStream: () => ({}) as MediaStream,
    };
    const compositor = createCompositor({
      canvas,
      tiles: () => tileVideos(),
      participants: () => [
        { id: "u:4242", name: "Dana", speaking: false },
        { id: "u:5151", name: "Avi", speaking: false },
      ],
      title: () => "Daf Yomi",
    });
    compositor.draw();
    expect(drawn.length, "Dana's frame is drawn").toBe(1);
    const [el, , , sw, , , , dw] = drawn[0] as [HTMLVideoElement, number, number, number, number, number, number, number];
    expect(el).toBe(registered!.el);
    expect(sw).toBeGreaterThan(0);
    expect(dw).toBeGreaterThan(0);
    expect(flips).toEqual([]);
  });

  // @ac 104/AC-005
  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  it("never mirrors a screen share: the sharer's own tile and the enlarged view stay as captured", async () => {
    const root = await tiles([person("u:4242", "Dana", true, { screen: true }), avi]);
    expect(mirrored(cameraOf(root, "u:4242")), "her camera is mirrored").toBe(true);
    const screen = screenOf(root, "u:4242");
    expect(screen, "her screen tile shows a video").not.toBeNull();
    expect(mirrored(screen)).toBe(false);
    // the enlarged screen dialog draws the screen through Video with fit="contain" and no mirror
    const stage = await render(
      createElement(Video, { controller, participantId: "u:4242", source: "screen", label: "Dana's screen", fit: "contain" }),
    );
    teardown.push(stage.unmount);
    expect(mirrored(stage.el.querySelector("video"))).toBe(false);
  });

  // @ac 104/AC-006
  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  it("keeps the mirror the same in Hebrew: a physical flip that does not follow the writing direction", async () => {
    const english = await tiles([dana, avi]);
    const hebrew = await tiles([dana, avi], "small", "rtl");
    expect(
      hebrew.closest("[dir=rtl]") ?? hebrew.querySelector("[dir=rtl]") ?? hebrew.parentElement?.closest("[dir=rtl]"),
    ).not.toBeNull();
    expect(mirrored(cameraOf(english, "u:4242"))).toBe(true);
    expect(mirrored(cameraOf(hebrew, "u:4242"))).toBe(true);
    expect(mirrored(cameraOf(hebrew, "u:5151"))).toBe(false);
    const css = readFileSync(path.join(process.cwd(), "app/src/features/av/av.module.css"), "utf8");
    const rule = /\.videoMirror\s*\{([^}]*)\}/.exec(css);
    expect(rule, "av.module.css has a .videoMirror rule").not.toBeNull();
    expect(rule![1]).toMatch(/transform:\s*scaleX\(-1\)/);
  });
});
