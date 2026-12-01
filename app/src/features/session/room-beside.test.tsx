// @vitest-environment jsdom
// Spec 066: a live room stays inside Social until the person leaves. The fake host plays the reader (its history, its sticky ctx);
// the test relay runs the real room. App modules load through import.meta.glob, so on a base without them the first assertion
// fails.
// @feature SESS-076 A live room stays inside Social, its text beside Social's page, until the person leaves
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import type * as ControllerModule from "./controller";
import type * as RelayModule from "./test-relay";
import type * as OpenBesideModule from "~/features/host/open-beside";
import type * as HostContextModule from "~/features/host/host-context";
import type * as ReturnModule from "~/features/shell/ReturnToRoom";
import type * as RoomsApiModule from "~/features/api/rooms-api";
import type * as LobbyModule from "~/features/room/RoomLobbyPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mods = {
  controller: import.meta.glob<typeof ControllerModule>("./controller.ts"),
  relay: import.meta.glob<typeof RelayModule>("./test-relay.ts"),
  open: import.meta.glob<typeof OpenBesideModule>("../host/open-beside.ts"),
  host: import.meta.glob<typeof HostContextModule>("../host/host-context.tsx"),
  ret: import.meta.glob<typeof ReturnModule>("../shell/ReturnToRoom.tsx"),
  api: import.meta.glob<typeof RoomsApiModule>("../api/rooms-api.ts"),
  lobby: import.meta.glob<typeof LobbyModule>("../room/RoomLobbyPage.tsx"),
};

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const CTX = `ctx=social.room.${ID}`;
const ASSET = "/Psalms.23?a2=0b6f8f7e-3f43-4a36-9b8e-7e1f6c2a9d10@11111111-2222-4333-8444-555555555555&link=2-1";
const scroll = (seg: number) => ({ "sefaria.scroll": { v: 1, value: { seg } } });

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
});

async function render(node: ReactNode) {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  await act(async () => root.render(node));
  teardown.push(() => {
    act(() => root.unmount());
    el.remove();
  });
  return el;
}

async function setup(url: string, besideSupported = true) {
  const controllerMod = await mods.controller["./controller.ts"]?.();
  expect(controllerMod, "app/src/features/session/controller.ts exists").toBeDefined();
  const { installTestRelay } = (await mods.relay["./test-relay.ts"]!())!;
  const relay = installTestRelay();
  teardown.push(() => relay.restore());
  // The leader joined first (so holds the spotlight) and is reading Genesis 3.
  const leader = relay.peer(ID, "5151", "Leader");
  leader.send({
    ch: "state",
    body: { type: "keyframe", seq: 0, t: 0, snapshot: { v: 1, url: "/Genesis.3", nav: null, slices: scroll(1) } },
  });
  const fake = createFakeHost({ url, viewer: { id: 4242, name: "Test Learner" }, slices: scroll(9), besideSupported });
  const controller = controllerMod!.roomControllerFor(fake.host);
  teardown.push(() => controller.dispose());
  return { fake, controller };
}

describe("spec 066: a live room stays inside Social", () => {
  // @ac 066/AC-001
  it("leaving takes the room's context off the reader's address first, then moves to the room's page", async () => {
    const { fake, controller } = await setup(`/social/r/${ID}`);
    await controller.enlarge(ID);
    await vi.waitFor(() => expect(controller.view().kind).toBe("expanded"));
    fake.calls.navigate.length = 0;
    controller.minimise();
    await vi.waitFor(() => expect(fake.url()).toBe(`/social/r/${ID}`));
    expect(fake.calls.navigate.map((n) => [n.to, n.replace])).toEqual([
      ["/Genesis.3", true],
      [`/social/r/${ID}`, true],
    ]);
    expect(controller.view().kind).not.toBe("expanded");
  });

  // @ac 066/AC-002
  it("shows Return to room when Social's page is not the room's, and not on the room's page", async () => {
    const { returnToRoomTarget } = (await mods.ret["../shell/ReturnToRoom.tsx"]?.()) ?? {};
    expect(returnToRoomTarget, "ReturnToRoom exists").toBeTypeOf("function");
    const inRoom = { kind: "expanded" as const, context: { kind: "room" as const, id: ID }, ownPlace: null, following: true };
    expect([
      returnToRoomTarget!(inRoom, "/social"),
      returnToRoomTarget!(inRoom, `/social/r/${ID}`),
      returnToRoomTarget!({ ...inRoom, kind: "detached" as const }, "/social/u/x"),
      returnToRoomTarget!({ kind: "idle" as const }, "/social"),
    ]).toEqual([`/social/r/${ID}`, null, `/social/r/${ID}`, null]);

    const { fake, controller } = await setup(`/social/r/${ID}`);
    const { HostContext } = (await mods.host["../host/host-context.tsx"]!())!;
    const { ReturnToRoom } = (await mods.ret["../shell/ReturnToRoom.tsx"]!())!;
    await controller.enlarge(ID);
    await vi.waitFor(() => expect(controller.view().kind).toBe("expanded"));
    const el = await render(createElement(HostContext.Provider, { value: fake.host }, createElement(ReturnToRoom)));
    const link = el.querySelector<HTMLAnchorElement>("[data-action=return-to-room]");
    expect([link?.getAttribute("href"), link?.textContent]).toEqual([`/social/r/${ID}`, "Return to room"]);
  });

  // @ac 066/AC-003
  it("the lobby says You're in this room in place of Enter the room while the person is in it", async () => {
    const api = await mods.api["../api/rooms-api.ts"]?.();
    expect(api, "rooms-api exists").toBeDefined();
    const { HostContext } = (await mods.host["../host/host-context.tsx"]!())!;
    const { RoomLobbyPage } = (await mods.lobby["../room/RoomLobbyPage.tsx"]!())!;
    const { fake, controller } = await setup(`/social/r/${ID}`);
    const room = {
      id: ID,
      title: "Daf Yomi",
      ownerUserId: 5151,
      role: "member" as const,
      createdAt: "2026-11-23T00:00:00.000Z",
      updatedAt: "2026-11-23T00:00:00.000Z",
      calls: { available: false },
    };
    const rooms = {
      getRoom: vi.fn(async () => ({ kind: "member" as const, room })),
      join: vi.fn(),
    } as unknown as RoomsApiModule.RoomsApi;
    await controller.enlarge(ID);
    await vi.waitFor(() => expect(controller.view().kind).toBe("expanded"));
    const el = await render(
      createElement(
        HostContext.Provider,
        { value: fake.host },
        createElement(api!.RoomsApiContext.Provider, { value: rooms }, createElement(RoomLobbyPage, { roomId: ID })),
      ),
    );
    await vi.waitFor(() => expect(el.querySelector("[data-in-room]")?.textContent).toBe("You're in this room"));
    expect(el.querySelector("[data-action=enter]")).toBeNull();
  });

  // @ac 066/AC-004
  it("in a room, opening beside the text from Social goes through the host and a follower stops following", async () => {
    const open = await mods.open["../host/open-beside.ts"]?.();
    expect(open, "open-beside exists").toBeDefined();
    const withBeside = await setup(`/social/r/${ID}`);
    await withBeside.controller.enlarge(ID);
    await vi.waitFor(() => expect(withBeside.controller.view().kind).toBe("expanded"));
    open!.openFromSocial(withBeside.fake.host, withBeside.controller, ASSET);
    expect(withBeside.fake.calls.openBeside).toEqual([ASSET]);
    withBeside.controller.dispose();

    // a 1.0 reader (no openBeside): navigate with the room's context; the follower is away from the leader and stops following
    const { fake, controller } = await setup(`/social/r/${ID}`, false);
    await controller.enlarge(ID);
    await vi.waitFor(() => expect(controller.view()).toMatchObject({ kind: "expanded", following: true }));
    open!.openFromSocial(fake.host, controller, ASSET);
    expect(fake.calls.navigate.at(-1)).toMatchObject({ to: `${ASSET}&${CTX}`, replace: false });
    await vi.waitFor(() => expect(controller.view().kind).toBe("detached"), { timeout: 3_000 });
  });

  // @ac 066/AC-005
  it("outside a room, Open beside the text goes through the host's openBeside, else navigate", async () => {
    const open = await mods.open["../host/open-beside.ts"]?.();
    expect(open, "open-beside exists").toBeDefined();
    const beside = createFakeHost({ url: "/social/u/me", besideSupported: true });
    open!.openFromSocial(beside.host, null, ASSET);
    expect(beside.calls.openBeside).toEqual([ASSET]);
    const old = createFakeHost({ url: "/social/u/me", besideSupported: false });
    open!.openFromSocial(old.host, null, ASSET);
    expect(old.calls.navigate.at(-1)).toMatchObject({ to: ASSET });
  });
});
