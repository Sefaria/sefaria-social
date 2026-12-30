/**
 * The session client end to end against the real room (./room.ts) and the core's real stream writer and reader, over memory transports.
 * The reader APIs are fakes (no router): each records what was applied and lets the test make local changes.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { createMemoryPair } from "./core/transports/memory";
import type { ApplyContext, ReaderSnapshot, ReaderStateApi, SnapshotChange, StateTransport, TransportStatus } from "./core/types";
import type { AnyEnvelope, Participant, Selection } from "./protocol";
import { createRoom } from "./room";
import { createSessionClient } from "./client";

const snap = (url: string): ReaderSnapshot => ({ v: 1, url, nav: null, slices: {} });

function fakeApi(url: string) {
  let current = snap(url);
  const applied: { snapshot: ReaderSnapshot; ctx: ApplyContext }[] = [];
  const changeCbs = new Set<(c: SnapshotChange, s: ReaderSnapshot) => void>();
  const inputCbs = new Set<() => void>();
  const api: ReaderStateApi = {
    getSnapshot: () => current,
    async applySnapshot(snapshot, ctx) {
      applied.push({ snapshot, ctx });
      current = { ...current, ...snapshot };
      return { warnings: [] };
    },
    subscribe(cb) {
      changeCbs.add(cb);
      return () => changeCbs.delete(cb);
    },
    onLocalInput(cb) {
      inputCbs.add(cb);
      return () => inputCbs.delete(cb);
    },
    applying: false,
  };
  return {
    api,
    urls: () => applied.map((a) => a.snapshot.url),
    localChange(next: string) {
      current = snap(next);
      for (const cb of [...changeCbs]) cb({ url: next }, current);
    },
    input: () => [...inputCbs].forEach((cb) => cb()),
  };
}

function harness() {
  let clock = 0;
  const room = createRoom({ now: () => clock });
  const ends = new Map<string, StateTransport<AnyEnvelope>>();
  const deliver = (out: ReturnType<typeof room.handle>) => {
    for (const o of out) for (const conn of room.recipients(o.to)) ends.get(conn)?.send(o.envelope);
  };
  let n = 0;
  return {
    room,
    advance: (ms: number) => (clock += ms),
    connect(self: Participant, url: string, selection?: { get(): Selection | null; subscribe(cb: () => void): () => void }) {
      const messageCbs = new Set<(m: AnyEnvelope) => void>();
      const statusCbs = new Set<(s: TransportStatus) => void>();
      /** A connection of its own to the room, as each socket is. */
      const dial = () => {
        const conn = `c${n++}`;
        const [near, roomEnd] = createMemoryPair<AnyEnvelope>();
        ends.set(conn, roomEnd);
        room.connect(conn);
        roomEnd.onMessage((m) => deliver(room.handle(conn, m)));
        roomEnd.onStatus((s) => {
          if (s === "closed") deliver(room.disconnect(conn));
        });
        near.onMessage((m) => messageCbs.forEach((cb) => cb(m)));
        near.onStatus((s) => statusCbs.forEach((cb) => cb(s)));
        return near;
      };
      let end = dial();
      const clientEnd: StateTransport<AnyEnvelope> = {
        send: (m) => end.send(m),
        onMessage: (cb) => (messageCbs.add(cb), () => messageCbs.delete(cb)),
        onStatus: (cb) => (statusCbs.add(cb), () => statusCbs.delete(cb)),
        get status() {
          return end.status;
        },
        close: () => end.close(),
      };
      const lose = () => end.close();
      const comeBack = () => {
        end = dial();
        statusCbs.forEach((cb) => cb("open"));
      };
      const reader = fakeApi(url);
      const client = createSessionClient({ api: reader.api, transport: clientEnd, self, now: () => clock, selection });
      return { client, reader, lose, comeBack };
    },
  };
}

/** Let microtask-delivered messages and async applies settle. */
async function settle() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

const host: Participant = { id: "reader1", name: "Reader One", isHost: true, canLead: true };
const guest: Participant = { id: "guest", isHost: false, canLead: true };
const reader2: Participant = { id: "reader2", name: "Reader Two", isHost: false, canLead: true };

describe("session client with the real room", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("a follower lands on the host's state, follows, breaks away and follows again", async () => {
    const h = harness();
    const leader = h.connect(host, "/Genesis.1");
    await settle();
    expect(leader.client.getState().status).toBe("leading");

    const follower = h.connect(guest, "/Psalms.1");
    await settle();
    expect(follower.client.getState()).toMatchObject({ status: "live", following: "reader1" });
    expect(follower.reader.urls().at(-1)).toBe("/Genesis.1");

    h.advance(1000);
    leader.reader.localChange("/Genesis.2");
    await settle();
    expect(follower.reader.urls().at(-1)).toBe("/Genesis.2");

    follower.reader.input();
    h.advance(1000);
    leader.reader.localChange("/Genesis.3");
    await settle();
    expect(follower.client.getState().status).toBe("paused");
    expect(follower.reader.urls().at(-1)).toBe("/Genesis.2");
    // The room hears that the follower wandered off.
    expect(h.room.snapshot().participants.find((p) => p.id === "guest")?.following).toBeNull();

    follower.client.followAgain();
    await settle();
    expect(follower.reader.urls().at(-1)).toBe("/Genesis.3");
    expect(h.room.snapshot().participants.find((p) => p.id === "guest")?.following).toBe("reader1");
  });

  it("switches to a new spotlight holder and lands on their state", async () => {
    const h = harness();
    const leader = h.connect(host, "/Genesis.1");
    await settle();
    const s = h.connect(reader2, "/Ruth.1");
    const follower = h.connect(guest, "/Psalms.1");
    await settle();
    expect(follower.reader.urls().at(-1)).toBe("/Genesis.1");

    leader.client.spotlight("reader2");
    await settle();
    expect(s.client.getState().status).toBe("leading");
    expect(follower.client.getState().following).toBe("reader2");
    // Reader Two was following Reader One, so her state is Genesis.1 too: the new leader does not jump.
    expect(follower.reader.urls().at(-1)).toBe("/Genesis.1");

    h.advance(1000);
    s.reader.localChange("/Ruth.2");
    await settle();
    expect(follower.reader.urls().at(-1)).toBe("/Ruth.2");
  });

  it("ends everyone when the host ends the room", async () => {
    const h = harness();
    const leader = h.connect(host, "/Genesis.1");
    const follower = h.connect(guest, "/Psalms.1");
    await settle();
    leader.client.end();
    await settle();
    expect(follower.client.getState().status).toBe("ended");
    expect(leader.client.getState().status).toBe("ended");
  });

  // Spec 112: the list comes before any `selected`, so ignoring one of someone unlisted loses none.
  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-011
  it("gives whoever joins, joins later or comes back the others' selections, both ways", async () => {
    vi.useFakeTimers();
    const h = harness();
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const reads = (sel: Selection | null) => ({ get: () => sel, subscribe: () => () => undefined });
    const selecting = (verse: number) => {
      const sel = [{ ref: `Genesis 12:${verse}`, lang: "he", versionKey: "k", start: 0, end: 4 }];
      let tell = () => {};
      const source = { get: () => sel, subscribe: (cb: () => void) => ((tell = cb), () => undefined) };
      return { sel, source, tell: () => tell() };
    };
    const one = selecting(3);
    const two = selecting(4);
    const leader = h.connect(host, "/Genesis.12", one.source);
    const follower = h.connect(reader2, "/Genesis.12", two.source);
    await pass(10);
    one.tell();
    two.tell(); // a follower's, too
    await pass(300);
    expect([...(leader.client.getState().selections ?? [])]).toEqual([["reader2", two.sel]]);
    expect([...(follower.client.getState().selections ?? [])]).toEqual([["reader1", one.sel]]);

    const late = h.connect(guest, "/Genesis.12", reads(null));
    await pass(10);
    expect([...(late.client.getState().selections ?? [])]).toEqual([
      ["reader1", one.sel],
      ["reader2", two.sel],
    ]);

    follower.lose();
    await pass(10);
    expect([...follower.client.getState().selections]).toEqual([]);
    expect([...leader.client.getState().selections]).toEqual([]);
    follower.comeBack();
    await pass(10);
    expect([...follower.client.getState().selections]).toEqual([["reader1", one.sel]]);
    expect([...leader.client.getState().selections]).toEqual([["reader2", two.sel]]);

    follower.client.stop();
    await pass(10);
    expect([...late.client.getState().selections]).toEqual([["reader1", one.sel]]);
  });

  // @ac 112/AC-002
  it("sends a selection again that the room lost, without a word, over its rate limit", async () => {
    vi.useFakeTimers();
    const h = harness();
    const pass = async (ms: number) => {
      h.advance(ms);
      await vi.advanceTimersByTimeAsync(ms);
    };
    const sel = [{ ref: "Genesis 12:3", lang: "he", versionKey: "k", start: 0, end: 4 }];
    let tell = () => {};
    const source = { get: () => sel, subscribe: (cb: () => void) => ((tell = cb), () => undefined) };
    const leader = h.connect(host, "/Genesis.12", source);
    const other = h.connect(reader2, "/Genesis.12", { get: () => null, subscribe: () => () => undefined });
    await pass(1_000);
    tell();
    await pass(250);
    for (let i = 0; i < 5; i++) leader.client.raiseHand();
    await pass(50);
    expect(h.room.snapshot().participants.map((p) => p.sel)).toEqual([undefined, undefined]);
    await pass(1_199);
    expect([...(other.client.getState().selections ?? [])]).toEqual([]);
    await pass(1);
    expect([...(other.client.getState().selections ?? [])]).toEqual([["reader1", sel]]);
  });
});
