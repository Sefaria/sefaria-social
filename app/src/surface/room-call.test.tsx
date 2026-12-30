// @vitest-environment jsdom
// Spec 115: coming into a room joins its call, however the person came in. The fake host plays the reader, the test relay runs
// the room, a fake rooms API answers and the fake media engine plays LiveKit; what is checked is what the engine was asked to
// connect with, and what the page shows. A reload is a new page over the same tab storage; another tab is a second page.
import { act, createElement, StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { callControllerFor } from "~/features/av/call-controller";
import type * as CallTabsModule from "~/features/av/call-tabs";
import { createFakeEngine } from "~/features/av/test-media";
import { RoomsApiContext } from "~/features/api/rooms-api";
import { broadcastControllerFor, watchCtx } from "~/features/broadcast/broadcast-controller";
import { FeedCard, type CardItem } from "~/features/feed/FeedCard";
import { HostContext } from "~/features/host/host-context";
import { enterRoom } from "~/features/room/enter";
import { StartRoom } from "~/features/rooms/StartRoom";
import { recordingCtx, replayControllerFor } from "~/features/replay/replay-controller";
import { roomControllerFor, type RoomController } from "~/features/session/controller";
import { installTestRelay, type TestPeer } from "~/features/session/test-relay";
import { render } from "~/features/session/test-surface";
import { PersistentView } from "./persistent";

// Loaded this way because the module is new: on a base without it these tests still run, and fail on what they assert.
const callTabs = import.meta.glob<typeof CallTabsModule>("../features/av/call-tabs.ts");

const ID = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const OTHER = "7a2b3c4d-5e6f-4a7b-8c9d-001122334466";
const BROADCAST = "0b1c2d3e-4f5a-4b6c-8d7e-00112233aabb";
const IN_ROOM = `/Genesis.1?ctx=social.room.${ID}`;
const ME = { id: 4242, name: "Test Learner" };
const JOIN_CALL = '[data-social-persistent="room"] [data-action="join-call"]';
const OFF = { mic: false, camera: false };

/** How the browser says this page was loaded: a link or a typed address, or a reload. jsdom has no such record. */
const loadedBy = (type: "navigate" | "reload") =>
  Object.defineProperty(performance, "getEntriesByType", {
    configurable: true,
    value: () => [{ entryType: "navigation", type }],
  });

const teardown: (() => void)[] = [];
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  loadedBy("navigate");
  const relay = installTestRelay({ owners: ["5151"] });
  // The leader is reading, so entering the room does not wait for a place to go to.
  leader = relay.peer(ID, "5151", "Avi Owner");
  leader.send({
    ch: "state",
    body: { type: "keyframe", seq: 0, t: 0, snapshot: { v: 1, url: "/Genesis.3", nav: null, slices: {} } },
  });
  teardown.push(() => relay.restore());
});
afterEach(() => {
  while (teardown.length) teardown.pop()!();
  vi.unstubAllGlobals();
});

/** The room's leader, from inside the relay. */
let leader: TestPeer;

/**
 * A browser with no channel between tabs: joining then waits for no answer, so where nobody should be joined a wrong join would
 * be there after `settled()`, not 300 ms later when the test is over.
 */
const withoutTabs = () => vi.stubGlobal("BroadcastChannel", undefined);

interface PageOptions {
  role?: "owner" | "member";
  /** Whether the server offers calls. Default true. */
  calls?: boolean;
  viewer?: typeof ME | null;
  /** The room read says it has a live broadcast. */
  broadcast?: boolean;
  /** Happens before the surface's persistent mount is there. */
  before?: (rooms: RoomController) => Promise<unknown>;
  /** Rendered as React's development mode does: every effect runs twice. */
  strict?: boolean;
}

/** One loaded page: a tab with the surface's persistent mount in it. */
async function page(
  url: string,
  { role = "member", calls: available = true, viewer = ME, broadcast = false, before, strict = false }: PageOptions = {},
) {
  const fake = createFakeHost({ url, viewer });
  const engine = createFakeEngine();
  const loadEngine = vi.fn(async () => engine);
  const room = {
    id: ID,
    title: "Daf Yomi",
    ownerUserId: role === "owner" ? ME.id : 5151,
    role,
    createdAt: "2026-11-23T00:00:00.000Z",
    updatedAt: "2026-11-23T00:00:00.000Z",
    calls: { available },
    ...(broadcast ? { broadcast: { id: BROADCAST, link: `/social/b/${BROADCAST}` } } : {}),
  };
  const metadata = btoa(JSON.stringify({ metadata: JSON.stringify({ role }) }));
  const api = {
    getRoom: vi.fn(async () => ({ kind: "member" as const, room })),
    join: vi.fn(async () => ({ kind: "joined" as const, room })),
    create: vi.fn(async () => room),
    getCallToken: vi.fn(async () => ({
      kind: "ok" as const,
      url: "wss://livekit.test",
      token: `h.${metadata}.s`,
      expiresAt: "2026-11-24T00:10:00Z",
    })),
  };
  const rooms = roomControllerFor(fake.host);
  const calls = callControllerFor(fake.host, { api, loadEngine });
  const live = {
    id: BROADCAST,
    roomId: ID,
    title: "Daf Yomi",
    hostName: "Avi Owner",
    status: "live" as const,
    startedAt: "2026-11-25T08:00:00.000Z",
    link: `/social/b/${BROADCAST}`,
  };
  const broadcasts = broadcastControllerFor(fake.host, {
    api: {
      start: async () => ({ kind: "ok", broadcast: live }),
      end: async () => undefined,
      get: async () => ({ kind: "ok", broadcast: live }),
      ticket: async () => ({
        kind: "ok",
        ticket: {
          ticket: "tkt",
          role: role === "owner" ? "host" : "viewer",
          relayRoom: `b_${BROADCAST}`,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      }),
      callToken: api.getCallToken,
    },
  });
  await before?.(rooms);
  const wrap = (node: ReactNode) =>
    createElement(HostContext.Provider, { value: fake.host }, createElement(RoomsApiContext.Provider, { value: api }, node));
  const mounted = () =>
    render(createElement(strict ? StrictMode : "div", null, wrap(createElement(PersistentView, { host: fake.host }))));
  let mount = await mounted();
  /** The reader takes the persistent mount down and puts it up again, on the same page. */
  const remount = async () => {
    mount.unmount();
    mount = await mounted();
  };
  let open = true;
  /** The page goes away, as on a reload or when its tab closes. */
  const close = () => {
    if (!open) return;
    open = false;
    mount.unmount();
    broadcasts.dispose();
    calls.dispose();
    rooms.dispose();
  };
  teardown.push(close);
  const $ = <T extends Element = HTMLElement>(sel: string) => mount.el.querySelector<T>(sel);
  const press = async (sel: string) => {
    await vi.waitFor(() => expect($(sel), `${sel} is on the page`).not.toBeNull());
    await act(async () => $(sel)!.click());
  };
  const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  /** Everything an arrival does here has happened: the fakes answer in a few turns, and the page before loaded its code. */
  const settled = async () => {
    for (let i = 0; i < 10; i++) await flush();
  };
  /** What every connection to the call was opened with. */
  const joined = () => engine.calls.connects.map(({ mic, camera }) => ({ mic, camera }));
  const inCall = () =>
    vi.waitFor(() => expect(calls.view(), "in the room's call").toMatchObject({ kind: "in-call", roomId: ID }));
  const inRoom = () => vi.waitFor(() => expect($('[data-social-persistent="room"]'), "in the room").not.toBeNull());
  /** A live card of this room, as the feed shows it. */
  const liveCard = async () => {
    const item = {
      kind: "live",
      room: { id: ID, title: "Daf Yomi", ref: "Genesis 1", heRef: null, participants: [], count: 1 },
    } as unknown as CardItem;
    const card = await render(wrap(createElement(FeedCard, { item })));
    teardown.push(card.unmount);
    await act(async () => card.el.querySelector<HTMLAnchorElement>("a")!.click());
  };
  /** The owner starts a session of this kind in the Start dialog, without recording it. */
  const start = async (kind: "room" | "broadcast") => {
    const dialog = await render(wrap(createElement(StartRoom)));
    teardown.push(dialog.unmount);
    const click = (sel: string) => act(async () => dialog.el.querySelector<HTMLElement>(sel)!.click());
    await click('[data-action="start-room"]');
    await act(async () => {
      const input = dialog.el.querySelector<HTMLInputElement>("[data-room-name]")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Daf Yomi");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(`[data-session-kind="${kind}"]`);
    await click("[data-record-session]:checked, [data-room-name]"); // a broadcast is recorded unless they say no
    await click('[data-action="confirm-start-room"]');
    await inRoom();
  };
  return {
    fake,
    engine,
    loadEngine,
    api,
    rooms,
    calls,
    broadcasts,
    start,
    close,
    remount,
    $,
    press,
    flush,
    settled,
    joined,
    inCall,
    inRoom,
    liveCard,
  };
}

/** The page is reloaded: a new page at the same address, over the same tab storage. */
function reload(before: Awaited<ReturnType<typeof page>>, opts: PageOptions = {}) {
  before.close();
  loadedBy("reload");
  return page(before.fake.url(), opts);
}

/** What the tabs say to each other about calls, from now on. */
function listenToTabs() {
  const heard: { type: string }[] = [];
  const ear = new BroadcastChannel("social.call");
  ear.onmessage = (e: MessageEvent<{ type: string }>) => heard.push(e.data);
  teardown.push(() => ear.close());
  return () => heard.map((m) => m.type);
}

/** A person who went into the room by its card, was in its call and pressed Leave call there. */
async function leftTheCall(opts: PageOptions = {}) {
  const p = await page("/Exodus.2", opts);
  await p.liveCard();
  await p.inCall();
  await p.press('[data-social-call="in-call"] [data-action="leave-call"]');
  expect(p.calls.view()).toEqual({ kind: "off" });
  return p;
}

/** A call that ended for this reason is not joined again by a reload; Join call is there. */
async function endedAs(reason: "removed" | "elsewhere") {
  const before = await page("/Exodus.2");
  await before.liveCard();
  await before.inCall();
  await act(async () => before.engine.last().drop("disconnected", reason));
  const after = await reload(before);
  await vi.waitFor(() => expect(after.$(JOIN_CALL)).not.toBeNull());
  await after.settled();
  expect(after.loadEngine).not.toHaveBeenCalled();
}

describe("coming into a room joins its call", () => {
  // The case of 29 December 2026, three ways in: the person is in the room and its side window, with no call and no press left
  // but Join call.
  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-001
  // @ac 115/AC-002
  it("by pressing a live card in the feed", async () => {
    const p = await page("/Exodus.2");
    await p.liveCard();
    await p.inRoom();
    await p.inCall();
    expect(p.joined()).toEqual([OFF]);
    expect(p.$(JOIN_CALL)).toBeNull();
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-001
  // @ac 115/AC-002
  it("by the room's address on a page just loaded", async () => {
    const p = await page(IN_ROOM);
    await p.inRoom();
    await p.inCall();
    expect(p.joined()).toEqual([OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-001
  // @ac 115/AC-002
  it("by Enlarge in the mini view, when the call had been lost", async () => {
    const p = await page("/Exodus.2");
    await p.liveCard();
    await p.inCall();
    await act(async () => p.engine.last().drop("disconnected", "room-closed"));
    await p.press('[data-action="dismiss-call"]');
    await p.press('[data-action="minimise"]');
    expect(p.calls.view()).toEqual({ kind: "off" });
    await p.press('[data-action="enlarge"]');
    await p.inRoom();
    await p.inCall();
    expect(p.joined()).toEqual([OFF, OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-002
  it("by Forward, back to the room's address", async () => {
    const p = await page("/social");
    await act(async () => p.fake.host.navigate(IN_ROOM));
    await p.inCall();
    await act(async () => p.fake.back());
    await act(async () => p.calls.leave()); // from the call window, which stays wherever they read
    await p.flush();
    expect(p.$('[data-social-persistent="room"]')).toBeNull();
    await act(async () => p.fake.forward());
    await p.inRoom();
    await p.inCall();
    expect(p.joined()).toEqual([OFF, OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-002
  it("by signing in on the room's address", async () => {
    const p = await page(IN_ROOM, { viewer: null });
    await p.flush();
    expect(p.loadEngine).not.toHaveBeenCalled();
    await act(async () => p.fake.setViewer(ME));
    await p.inCall();
    expect(p.joined()).toEqual([OFF]);
  });
});

describe("the microphone and camera on coming in", () => {
  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("the owner's press starts with their last choice", async () => {
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: true }));
    const p = await page("/Exodus.2", { role: "owner" });
    await p.liveCard();
    await p.inCall();
    expect(p.joined()).toEqual([{ mic: true, camera: true }]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("the owner's press counts as one when it came before the surface was ready for it", async () => {
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: true }));
    const enlarged = (rooms: RoomController) => rooms.enlarge(ID).then(() => rooms.whenEntered(ID, 1000));
    const p = await page("/Exodus.2", { role: "owner", before: enlarged });
    await p.inCall();
    expect(p.joined()).toEqual([{ mic: true, camera: true }]);
  });

  // Guards the test below: the first of a doubled start must not use the press up. It holds before this change too.
  it("the owner's press still counts when effects run twice", async () => {
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: true }));
    const enlarged = (rooms: RoomController) => rooms.enlarge(ID).then(() => rooms.whenEntered(ID, 1000));
    const p = await page("/Exodus.2", { role: "owner", before: enlarged, strict: true });
    await p.inCall();
    expect(p.joined()).toEqual([{ mic: true, camera: true }]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("the owner's press counts once: with its call over and dismissed, the surface starting again turns nothing on", async () => {
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: true }));
    const p = await page("/Exodus.2", { role: "owner" });
    await p.liveCard();
    await p.inCall();
    await act(async () => p.engine.last().drop("disconnected", "room-closed"));
    await p.press('[data-action="dismiss-call"]');
    await p.remount();
    await p.inCall();
    expect(p.joined()).toEqual([{ mic: true, camera: true }, OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("a member starts with both off, whatever this browser remembers", async () => {
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: true }));
    const p = await page("/Exodus.2");
    await p.liveCard();
    await p.inCall();
    expect(p.joined()).toEqual([OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("an address alone turns nothing on for the owner, whose last choice was both on", async () => {
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: true }));
    const p = await page(IN_ROOM, { role: "owner" });
    await p.inCall();
    expect(p.joined()).toEqual([OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("an address alone turns nothing on for the owner the first time, when a press would turn the microphone on", async () => {
    const p = await page(IN_ROOM, { role: "owner" });
    await p.inCall();
    expect(p.joined()).toEqual([OFF]);
  });
});

/** The owner in the call by the room's address, with a microphone they turned on, who then went Back out of the room. */
async function ownerWentBack() {
  const p = await page("/social", { role: "owner" });
  await act(async () => p.fake.host.navigate(IN_ROOM));
  await p.inCall();
  await act(async () => p.calls.setMic(true));
  await act(async () => p.fake.back());
  await vi.waitFor(() => expect(p.$('[data-social-persistent="room"]')).toBeNull());
  return p;
}

describe("a microphone that was on before", () => {
  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("stays off when the owner's call ended outside the room and the address brings them back", async () => {
    const p = await ownerWentBack();
    await act(async () => p.engine.last().drop("disconnected", "room-closed"));
    await p.press('[data-action="dismiss-call"]');
    await act(async () => p.fake.forward());
    await vi.waitFor(() => expect(p.joined()).toHaveLength(2));
    expect(p.joined()).toEqual([OFF, OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("is forgotten by the tab once the call ends outside the room", async () => {
    const p = await ownerWentBack();
    await act(async () => p.engine.last().drop("disconnected", "room-closed"));
    expect(JSON.parse(sessionStorage.getItem("social.roomCalls") ?? "{}")).toEqual({});
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  it("stays off when the owner's tab went to another site and later opens the room's link", async () => {
    const before = await page("/Exodus.2", { role: "owner" });
    await before.liveCard();
    await before.inCall();
    await act(async () => before.calls.setMic(true));
    before.close();
    const after = await page(IN_ROOM, { role: "owner" }); // the same tab and its storage, but a link and not a reload
    await after.inCall();
    expect(after.joined()).toEqual([OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  // @ac 115/AC-007
  it("comes back with a reload once, and not when the address brings the owner in again later", async () => {
    const before = await page("/social", { role: "owner" });
    await act(async () => before.fake.host.navigate(IN_ROOM));
    await before.inCall();
    await act(async () => before.calls.setMic(true));
    const p = await reload(before, { role: "owner" });
    await p.inCall();
    await act(async () => p.fake.host.navigate("/social"));
    await vi.waitFor(() => expect(p.$('[data-social-persistent="room"]')).toBeNull());
    await act(async () => p.engine.last().drop("disconnected", "room-closed"));
    await p.press('[data-action="dismiss-call"]');
    await act(async () => p.fake.back());
    await vi.waitFor(() => expect(p.joined()).toHaveLength(2));
    expect(p.joined()).toEqual([{ mic: true, camera: false }, OFF]);
  });
});

describe("a reload when the owner was no longer in the room's call", () => {
  /** The owner in the room by its card, with their microphone on in its call. */
  async function micOn() {
    const p = await page("/Exodus.2", { role: "owner" });
    await p.liveCard();
    await p.inCall();
    await act(async () => p.calls.setMic(true));
    return p;
  }

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  // @ac 115/AC-007
  it("joins with both off after they went to another room's call and back to this room", async () => {
    const before = await micOn();
    await before.press('[data-action="minimise"]');
    await act(async () => before.calls.enter(OTHER, OFF));
    await before.press('[data-action="enlarge"]');
    await before.inRoom();
    expect(before.calls.view()).toMatchObject({ kind: "in-call", roomId: OTHER });
    const after = await reload(before, { role: "owner" });
    await after.inCall();
    expect(after.joined()).toEqual([OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  // @ac 115/AC-007
  it("joins with both off after the call ended by itself in the room", async () => {
    const before = await micOn();
    await act(async () => before.engine.last().drop("disconnected", "room-closed"));
    const after = await reload(before, { role: "owner" });
    await after.inCall();
    expect(after.joined()).toEqual([OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-003
  // @ac 115/AC-007
  it("joins with both off after a visit by the room's link that joined no call", async () => {
    const before = await micOn();
    before.close();
    const visit = await page(IN_ROOM, { role: "owner", calls: false });
    await visit.inRoom();
    await vi.waitFor(() => expect(visit.api.getRoom).toHaveBeenCalled());
    await visit.settled();
    const after = await reload(visit, { role: "owner" });
    await after.inCall();
    expect(after.joined()).toEqual([OFF]);
  });
});

describe("a call that ended by itself", () => {
  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-002
  // @ac 115/AC-004
  it("keeps its message when the person leaves the room, and is joined when they come in again", async () => {
    const p = await page("/Exodus.2");
    await p.liveCard();
    await p.inCall();
    await act(async () => p.engine.last().drop("disconnected", "room-closed"));
    await p.press('[data-action="leave-session"]');
    await vi.waitFor(() => expect(p.rooms.view().kind).toBe("idle"));
    expect(p.calls.view()).toMatchObject({ kind: "ended", roomId: ID });
    await p.liveCard();
    await p.inRoom();
    await p.inCall();
    expect(p.joined()).toEqual([OFF, OFF]);
  });

  // Holds before this change too, so it carries no criterion's tag.
  it("is not joined over its message while they stay in the room", async () => {
    withoutTabs();
    const p = await page("/Exodus.2");
    await p.liveCard();
    await p.inCall();
    await act(async () => p.engine.last().drop("disconnected", "room-closed"));
    await p.press('[data-action="minimise"]');
    await p.press('[data-action="enlarge"]');
    await p.inRoom();
    await p.settled();
    expect(p.calls.view()).toMatchObject({ kind: "ended", roomId: ID });
    expect(p.joined()).toHaveLength(1);
  });
});

describe("a reload in the room", () => {
  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-007
  it("takes the owner back into the call with the microphone and camera as they were", async () => {
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: false }));
    const before = await page("/Exodus.2", { role: "owner" });
    await before.liveCard();
    await before.inCall();
    await act(async () => before.calls.setMic(false));
    await act(async () => before.calls.setCamera(true));
    // What the browser remembers for the next room is not what counts here: it can be older, or another tab's.
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: false }));
    const after = await reload(before, { role: "owner" });
    await after.inCall();
    expect(after.joined()).toEqual([{ mic: false, camera: true }]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-007
  it("takes the owner back as they were when effects run twice too", async () => {
    const before = await page("/Exodus.2", { role: "owner" });
    await before.liveCard();
    await before.inCall();
    await act(async () => before.calls.setMic(true));
    await act(async () => before.calls.setCamera(true));
    const after = await reload(before, { role: "owner", strict: true });
    await after.inCall();
    expect(after.joined()).toEqual([{ mic: true, camera: true }]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-007
  it("takes a member back into the call with both off", async () => {
    const before = await page("/Exodus.2");
    await before.liveCard();
    await before.inCall();
    await act(async () => before.calls.setMic(true));
    const after = await reload(before);
    await after.inCall();
    expect(after.joined()).toEqual([OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-007
  it("ignores a stored record it cannot read", async () => {
    sessionStorage.setItem("social.roomCalls", JSON.stringify({ [ID]: { state: "in", mic: "yes", camera: 1 } }));
    loadedBy("reload");
    const p = await page(IN_ROOM, { role: "owner" });
    await p.inCall();
    expect(p.joined()).toEqual([OFF]);
  });
});

describe("someone who left the call", () => {
  beforeEach(withoutTabs);

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-004
  it("is not put back while they stay in the room, and is joined when they leave the room and come in again", async () => {
    const p = await leftTheCall();
    await p.press('[data-action="minimise"]');
    await p.press('[data-action="enlarge"]');
    await p.inRoom();
    await vi.waitFor(() => expect(p.$(JOIN_CALL), "Join call stays for them").not.toBeNull());
    await p.settled();
    expect(p.joined()).toHaveLength(1);

    await p.press('[data-action="leave-session"]');
    await vi.waitFor(() => expect(p.rooms.view().kind).toBe("idle"));
    await p.liveCard();
    await p.inRoom();
    await p.inCall();
    expect(p.joined()).toHaveLength(2);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-004
  it("is not put back by a reload, and Join call keeps its device step", async () => {
    const before = await leftTheCall();
    const after = await reload(before);
    await vi.waitFor(() => expect(after.$(JOIN_CALL)).not.toBeNull());
    await after.settled();
    expect(after.loadEngine).not.toHaveBeenCalled();
    await after.press(JOIN_CALL);
    await vi.waitFor(() => expect(after.$('[data-social-call="prejoin"]')).not.toBeNull());
    expect(after.joined()).toEqual([]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-004
  it("who the owner removed from it is not put back by a reload", async () => {
    await endedAs("removed");
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-004
  it("whose call moved to another device does not take it back by a reload", async () => {
    await endedAs("elsewhere");
  });
});

describe("one connection per person", () => {
  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-005
  it("coming into the room again does not join a second time", async () => {
    const p = await page("/Exodus.2");
    await p.liveCard();
    await p.inCall();
    await p.press('[data-action="minimise"]');
    await p.press('[data-action="enlarge"]');
    await p.inRoom();
    await p.flush();
    expect(p.engine.connections).toHaveLength(1);
    expect(p.engine.last().disconnected).toBe(false);
  });

  // Guards spec 049's own entry against the new one; it holds before this change too, so it carries no criterion's tag.
  it("Join and Enter, which connect by themselves, still connect once and with their own choice", async () => {
    withoutTabs();
    const p = await page("/Exodus.2", { role: "owner" });
    localStorage.setItem("social.callDevices", JSON.stringify({ mic: false, camera: true }));
    // The devices are still being listed when the room opens: the call is not connecting yet, only on its way.
    let listed = () => {};
    const list = p.engine.listDevices;
    p.engine.listDevices = vi.fn(async () => {
      await new Promise<void>((resolve) => (listed = resolve));
      return list();
    });
    await act(async () => enterRoom({ roomId: ID, owner: true, calls: true, rooms: p.rooms, call: p.calls }));
    await p.inRoom();
    await vi.waitFor(() => expect(p.api.getRoom).toHaveBeenCalled());
    await p.settled();
    expect(p.engine.listDevices, "the entry on its way is not started again").toHaveBeenCalledTimes(1);
    await act(async () => listed());
    await p.inCall();
    expect(p.joined()).toEqual([{ mic: false, camera: true }]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-005
  it("a second tab stays out of a call the first tab is in, and offers Join call; another person's tab does not count", async () => {
    const first = await page(IN_ROOM);
    await first.inCall();

    const heard = listenToTabs();
    const second = await page(IN_ROOM);
    await vi.waitFor(() => expect(heard(), "the first tab answered").toEqual(["ask", "here"]));
    await vi.waitFor(() => expect(second.$(JOIN_CALL)).not.toBeNull());
    await second.settled();
    expect(second.loadEngine).not.toHaveBeenCalled();
    expect(first.calls.view().kind).toBe("in-call");

    const other = await page(IN_ROOM, { viewer: { id: 7777, name: "Someone else" } });
    await other.inCall();
    expect(other.joined()).toEqual([OFF]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-005
  it("a second tab stays out while the first is still on its way into the call", async () => {
    const first = await page("/Exodus.2");
    let listed = () => {};
    const list = first.engine.listDevices;
    first.engine.listDevices = async () => {
      await new Promise<void>((resolve) => (listed = resolve));
      return list();
    };
    // Before they are in the room, so the first tab has no question of its own that could answer for it.
    await act(async () => void first.calls.enter(ID, OFF));
    const heard = listenToTabs();
    const second = await page(IN_ROOM);
    await vi.waitFor(() => expect(heard(), "the first tab answered").toContain("here"));
    await act(async () => listed());
    await first.inCall();
    await second.settled();
    expect(second.loadEngine).not.toHaveBeenCalled();
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-005
  it("two tabs coming in together make one connection", async () => {
    let n = 0; // the first to ask has the lower id
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`);
    teardown.push(() => vi.restoreAllMocks());
    const heard = listenToTabs();
    const first = await page(IN_ROOM);
    const second = await page(IN_ROOM);
    await vi.waitFor(() => expect(heard(), "the first tab answered the second").toEqual(["ask", "ask", "here"]));
    await first.inCall();
    await second.settled();
    expect(first.engine.connections).toHaveLength(1);
    expect(second.engine.connections).toHaveLength(0);
    await vi.waitFor(() => expect(second.$(JOIN_CALL)).not.toBeNull());
  });
});

describe("an arrival overtaken before the room answered", () => {
  type Page = Awaited<ReturnType<typeof page>>;
  it.each<[string, (p: Page) => void]>([
    ["they went Back", (p) => p.fake.back()],
    ["the room was closed", () => leader.send({ ch: "control", body: { type: "end" } })],
    ["they signed out", (p) => p.fake.setViewer(null)],
    ["someone else signed in", (p) => p.fake.setViewer({ id: 7777, name: "Someone else" })],
  ])("asks the other tabs nothing and joins nothing: %s", async (_what, happens) => {
    const heard = listenToTabs();
    const p = await page("/social", { role: "owner" });
    const answer = p.api.getRoom.getMockImplementation()!;
    const waiting: (() => void)[] = []; // the room's window asks for the room too
    p.api.getRoom.mockImplementation(async () => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return answer();
    });
    await act(async () => p.fake.host.navigate(IN_ROOM));
    await vi.waitFor(() => expect(p.api.getRoom).toHaveBeenCalled());
    await p.settled();
    await act(async () => happens(p));
    await p.settled();
    await act(async () => waiting.forEach((answered) => answered()));
    await p.settled();
    expect(heard()).toEqual([]);
    expect(p.loadEngine).not.toHaveBeenCalled();
  });

  it("joins nothing when they left the room while the other tabs were being asked", async () => {
    const heard = listenToTabs();
    const p = await page("/social");
    await act(async () => p.fake.host.navigate(IN_ROOM));
    await vi.waitFor(() => expect(heard()).toEqual(["ask"]));
    await act(async () => p.fake.back());
    // Somebody else's question, asked later, is over only after this person's is.
    const { createCallTabs } = await callTabs["../features/av/call-tabs.ts"]!();
    const later = createCallTabs(
      () => "7777",
      () => false,
    );
    teardown.push(() => later.dispose());
    expect(await later.elsewhere(ID)).toBe(false);
    await p.settled();
    expect(p.loadEngine).not.toHaveBeenCalled();
  });
});

describe("a replay", () => {
  beforeEach(withoutTabs);
  const REC = "0c1c2d3e-4f5a-4b6c-8d7e-00112233ccdd";

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-002
  it("closes as its viewer goes into a room, whose call they join", async () => {
    const p = await page(`/Genesis.1?ctx=${recordingCtx(REC)}`);
    const replay = replayControllerFor(p.fake.host);
    expect(replay.view().kind).not.toBe("closed");
    await act(async () => p.fake.host.navigate(IN_ROOM));
    await p.inCall();
    expect(replay.view().kind).toBe("closed");
  });

  it("opened while the room was still answering is not ended by its call", async () => {
    const p = await page("/Exodus.2");
    const answer = p.api.getRoom.getMockImplementation()!;
    const waiting: (() => void)[] = [];
    p.api.getRoom.mockImplementation(async () => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return answer();
    });
    await p.liveCard();
    await p.inRoom();
    const replay = replayControllerFor(p.fake.host);
    await act(async () => void replay.open(REC));
    await act(async () => waiting.forEach((answered) => answered()));
    await p.settled();
    expect(p.loadEngine).not.toHaveBeenCalled();
    expect(replay.view().kind).not.toBe("closed");
  });
});

describe("a broadcast, which has its own call", () => {
  beforeEach(withoutTabs);
  // Where nobody is joined the tests hold before this change too, so those carry no criterion's tag.
  const bothOn = () => localStorage.setItem("social.callDevices", JSON.stringify({ mic: true, camera: true }));

  it("started in the Start dialog keeps its owner out of the room's call, and its own call opens without a question", async () => {
    bothOn();
    const p = await page("/social", { role: "owner" });
    await p.start("broadcast");
    await vi.waitFor(() => expect(p.broadcasts.hostView().kind).toBe("live"));
    await p.settled();
    expect(p.joined()).toEqual([]);
    await act(async () => p.broadcasts.joinCall());
    expect(p.calls.view()).toMatchObject({ kind: "prejoin", roomId: `bcast_${BROADCAST}` });
  });

  it("keeps its owner out of the room's call after a reload", async () => {
    bothOn();
    const before = await page("/social", { role: "owner" });
    await before.start("broadcast");
    await vi.waitFor(() => expect(before.broadcasts.hostView().kind).toBe("live"));
    const after = await reload(before, { role: "owner" });
    await after.inRoom();
    await after.settled();
    expect(after.joined()).toEqual([]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-002
  it("keeps its owner out of the room's call when only the server knows of it, but not a member", async () => {
    const owner = await page(IN_ROOM, { role: "owner", broadcast: true });
    await owner.inRoom();
    await owner.settled();
    expect(owner.joined()).toEqual([]);
    owner.close();
    const member = await page(IN_ROOM, { broadcast: true });
    await member.inCall();
    expect(member.joined()).toEqual([OFF]);
  });

  it("started from the lobby keeps its owner out of the room's call when they come in by a card", async () => {
    bothOn();
    const p = await page("/social", { role: "owner" });
    await act(async () => p.broadcasts.start(ID));
    expect(p.broadcasts.hostView().kind).toBe("live");
    await p.liveCard();
    await p.inRoom();
    await p.settled();
    expect(p.joined()).toEqual([]);
  });

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-002
  it("being watched gives way to a room's call when its viewer goes on into the room", async () => {
    const p = await page(`/Genesis.1?ctx=${watchCtx(BROADCAST)}`);
    await vi.waitFor(() => expect(p.calls.view()).toMatchObject({ kind: "in-call", roomId: `bcast_${BROADCAST}` }));
    await act(async () => p.fake.host.navigate(IN_ROOM));
    await p.inRoom();
    await p.inCall();
    expect(p.joined()).toEqual([OFF, OFF]);
  });

  it("is not what a plain room is: starting one joins its call once, with the owner's choice", async () => {
    bothOn();
    const p = await page("/social", { role: "owner" });
    await p.start("room");
    await p.inCall();
    await p.settled();
    expect(p.joined()).toEqual([{ mic: true, camera: true }]);
  });
});

describe("without calls", () => {
  beforeEach(withoutTabs);

  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-006
  it("people come into the room as before and nothing about a call loads, where the same press joins one with calls", async () => {
    const on = await page("/Exodus.2");
    await on.liveCard();
    await on.inCall();
    on.close();

    const off = await page("/Exodus.2", { calls: false });
    await off.liveCard();
    await off.inRoom();
    await vi.waitFor(() => expect(off.api.getRoom).toHaveBeenCalled());
    await off.settled();
    expect(off.loadEngine).not.toHaveBeenCalled();
    expect(off.api.getCallToken).not.toHaveBeenCalled();
    expect(off.$("[data-social-call]")).toBeNull();
    expect(off.$('[data-action="join-call"]')).toBeNull();
  });
});
