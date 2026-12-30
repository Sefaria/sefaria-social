// A reader with no relay configured sends relayOrigin "" (the contract types it as string). Room sessions then open nothing,
// as for a signed-out viewer, instead of dialling a WebSocket URL built from an empty origin.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { createRoomSessions, relayUrl, type TransportFactory } from "./sessions";

const VIEWER = { id: 4242, name: "Test Learner" };

function spyTransport() {
  const urls: string[] = [];
  const factory: TransportFactory = (url) => {
    urls.push(url);
    return { send: vi.fn(), subscribe: () => () => undefined, close: vi.fn(), start: vi.fn() } as never;
  };
  return { urls, factory };
}

describe("room sessions", () => {
  it("opens no socket when the reader has no relay configured, and the release does nothing", () => {
    const { host } = createFakeHost({ viewer: VIEWER, config: { relayOrigin: "" } });
    const { urls, factory } = spyTransport();
    const sessions = createRoomSessions(host, factory);
    const release = sessions.acquire("room-1", "lobby");
    expect(urls).toEqual([]);
    expect(sessions.get("room-1")).toBeNull();
    expect(sessions.rooms()).toEqual([]);
    expect(() => release()).not.toThrow();
  });

  it("dials <relayOrigin>/r/<roomId> as a WebSocket URL when a relay is configured", () => {
    expect(relayUrl("https://relay.example.test/", "room 1")).toBe("wss://relay.example.test/r/room%201");
    expect(relayUrl("ws://127.0.0.1:8787", "r")).toBe("ws://127.0.0.1:8787/r/r");
  });

  it("moves the holds of a session that ended to the one that replaces it (spec 050)", () => {
    const { host } = createFakeHost({ viewer: VIEWER, config: { relayOrigin: "ws://relay.test" } });
    const made: { closed: boolean; deliver: (m: unknown) => void }[] = [];
    const factory: TransportFactory = () => {
      const msg = new Set<(m: unknown) => void>();
      const t = {
        status: "open" as const,
        closed: false,
        send: vi.fn(),
        onMessage: (cb: (m: unknown) => void) => (msg.add(cb), () => msg.delete(cb)),
        onStatus: () => () => undefined,
        close: () => void (t.closed = true),
        deliver: (m: unknown) => [...msg].forEach((cb) => cb(m)),
      };
      made.push(t);
      return t as never;
    };
    const sessions = createRoomSessions(host, factory);
    const releaseLobby = sessions.acquire("room-1", "lobby");
    const first = sessions.get("room-1")!;
    // The room closes: the client ends.
    made[0]!.deliver({
      ch: "control",
      body: { type: "room", spotlight: null, term: 1, mode: "presenter", hands: [], ended: true },
    });
    expect(first.client.getState().status).toBe("ended");

    // Entering again opens a new session; the lobby's hold now counts on it.
    const releaseLive = sessions.acquire("room-1", "live");
    const second = sessions.get("room-1")!;
    expect(second).not.toBe(first);
    expect([...second.holds].sort()).toEqual(["live", "lobby"]);
    releaseLive();
    expect(sessions.get("room-1")).toBe(second);
    expect(made[1]!.closed).toBe(false);
    releaseLobby();
    expect(sessions.get("room-1")).toBeNull();
    expect(made[1]!.closed).toBe(true);
  });
});

describe("a member's selection in a room (spec 112)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const part = (over: object = {}) => ({ ref: "Genesis 12:3", lang: "he", versionKey: "k1", start: 4, end: 9, ...over });

  /** The viewer in `roomId`, on a fake reader, with the statuses their client sends. */
  function enter(roomId: string, opts: { canPublish?: boolean; highlightsSupported?: boolean } = {}) {
    vi.useFakeTimers();
    const { canPublish = true, ...hostOpts } = opts;
    const fake = createFakeHost({ viewer: VIEWER, config: { relayOrigin: "ws://relay.test" }, url: "/Genesis.12", ...hostOpts });
    const sent: { ch: string; body: { type: string; sel?: unknown; at?: unknown } }[] = [];
    let deliver: (m: unknown) => void = () => undefined;
    const sessions = createRoomSessions(
      fake.host,
      () =>
        ({
          status: "open",
          send: (m: (typeof sent)[number]) => void sent.push(m),
          onMessage: (cb: (m: unknown) => void) => ((deliver = cb), () => undefined),
          onStatus: () => () => undefined,
          close: () => undefined,
        }) as never,
    );
    sessions.setPolicy({ isOpen: () => canPublish, canPublish: () => canPublish });
    sessions.acquire(roomId, "context", roomId.startsWith("b_") ? { canPublish: () => canPublish } : undefined);
    const person = (id: string) => ({ id, isHost: false, canLead: false, following: null, away: false });
    deliver({ ch: "presence", body: { type: "participants", participants: [person("4242"), person("7")] } });
    deliver({
      ch: "control",
      body: { type: "room", spotlight: null, term: 0, mode: "presenter", hands: [], ended: false },
    });
    const statuses = () => sent.filter((e) => e.body.type === "status").map((e) => e.body);
    return {
      fake,
      sent,
      statuses,
      sels: () => statuses().flatMap((b) => ("sel" in b ? [b.sel] : [])),
      select(parts: ReturnType<typeof part>[] | null) {
        fake.select(parts);
        vi.advanceTimersByTime(1_000);
      },
      deliver: (m: unknown) => deliver(m),
      state: () => sessions.get(roomId)!.client.getState(),
    };
  }

  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-002
  // @ac 112/AC-008
  it("sends what the reader reports, a source and its translation as one segment, and never a word", () => {
    const r = enter("room-1");
    const both = [part(), part({ lang: "en", versionKey: "k2", end: 30 })];
    r.select(both.map((p) => ({ ...p, text: "bless" })));
    expect(r.sels()[0]).toEqual(both);
    expect(JSON.stringify(r.sent)).not.toContain("bless");
    r.select(Array.from({ length: 11 }, (_, i) => part({ ref: `Genesis 12:${i + 1}` })));
    expect(r.sels().at(-1)).toBeNull();
  });

  // @ac 112/AC-007
  it("sends one only from the room's reader, and never in a broadcast's room", () => {
    const inside = enter("room-1");
    inside.select([part()]);
    expect(inside.sels()[0]).toEqual([part()]);
    for (const r of [enter("room-1", { canPublish: false }), enter("b_1")]) {
      r.select([part()]);
      expect(r.statuses()).toHaveLength(1);
      expect(r.sels()).toEqual([]);
    }
  });

  // @ac 112/AC-009
  it("sends, keeps and reports nothing on a reader without the two members, and places go on as before", () => {
    const now = enter("room-1");
    now.select([part()]);
    expect(now.sels()[0]).toEqual([part()]);

    const older = enter("room-1", { highlightsSupported: false });
    expect(older.fake.host.reader.selection).toBeUndefined();
    older.select([part()]);
    expect(older.sels()).toEqual([]);
    older.deliver({ ch: "presence", body: { type: "selected", id: "7", sel: [part()] } });
    older.deliver({ ch: "presence", body: { type: "selected", id: "7", sel: "bad" } });
    expect([...older.state().selections]).toEqual([]);
    expect(older.fake.calls.report).toEqual([]);

    older.fake.localMove("/Genesis.12", { "sefaria.scroll": { v: 1, value: { k1: { ref: "Genesis 12:7", offset: 0 } } } });
    vi.advanceTimersByTime(1_000);
    expect(older.statuses().at(-1)).toEqual({ type: "status", following: null, away: false, at: { ref: "Genesis 12:7" } });
    older.deliver({ ch: "presence", body: { type: "moved", id: "7", at: { ref: "Genesis 12:3" } } });
    expect(older.state().participants.find((p) => p.id === "7")?.at).toEqual({ ref: "Genesis 12:3" });
    expect(older.fake.calls.report).toEqual([]);
  });
});
