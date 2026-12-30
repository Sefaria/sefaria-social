// @vitest-environment jsdom
/**
 * The session client against fakes: a fake ReaderStateApi (records what was applied, lets the test make local changes and input), fake
 * stream writer/reader (so these tests do not depend on the core's stream internals), and a scripted room on the other end of the
 * transport. The test plays the room: it sends `room`, `participants` and relayed state envelopes, and reads what the client sent.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { createMemoryPair } from "./core/transports/memory";
import type {
  ApplyContext,
  ReaderSnapshot,
  ReaderStateApi,
  SnapshotChange,
  StateTransport,
  StreamMessage,
  StreamReader,
  StreamWriter,
  TransportStatus,
} from "./core/types";
import type { AnyEnvelope, LeadershipMode, Participant, ParticipantId, Selection, SelectionPart } from "./protocol";
import { createSessionClient, type SessionClientOptions, type SessionState, type StreamFactories } from "./client";

// The core's stream module is another task's; these tests inject their own streams, so only the import has to resolve.
vi.mock("./core/stream", () => ({
  createStreamWriter: () => {
    throw new Error("tests inject streams");
  },
  createStreamReader: () => {
    throw new Error("tests inject streams");
  },
}));

// ── Fakes ────────────────────────────────────────────────────────────────────────────────────────────────────

const snap = (url: string): ReaderSnapshot => ({ v: 1, url, nav: null, slices: { "sefaria.focus": { v: 1, value: null } } });

function fakeApi(initialUrl = "/Genesis.1") {
  let current = snap(initialUrl);
  const applied: { snapshot: ReaderSnapshot; ctx: ApplyContext }[] = [];
  const changeCbs = new Set<(c: SnapshotChange, s: ReaderSnapshot) => void>();
  const inputCbs = new Set<() => void>();
  const api: ReaderStateApi = {
    getSnapshot: () => current,
    async applySnapshot(snapshot, ctx) {
      applied.push({ snapshot, ctx });
      current = snapshot;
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
    applied,
    urls: () => applied.map((a) => a.snapshot.url),
    localChange(url: string) {
      current = snap(url);
      for (const cb of [...changeCbs]) cb({ url }, current);
    },
    input() {
      for (const cb of [...inputCbs]) cb();
    },
    listenerCount: () => changeCbs.size + inputCbs.size,
  };
}

/** Minimal stand-ins with the contract's behaviour: keyframes replace, changes fold the url, seq gaps call onGap, pause keeps folding. */
function fakeStreams() {
  const writers: { keyframes: number; stopped: boolean; opts: unknown }[] = [];
  const readers: StreamReader[] = [];
  const factories: StreamFactories = {
    createStreamWriter(api, opts) {
      const rec = { keyframes: 0, stopped: false, opts };
      writers.push(rec);
      let emit: ((m: StreamMessage) => void) | null = null;
      let seq = 0;
      const w: StreamWriter = {
        start(e) {
          emit = e;
          w.keyframe();
        },
        keyframe() {
          rec.keyframes++;
          emit?.({ type: "keyframe", seq: seq++, t: 0, snapshot: api.getSnapshot() });
        },
        stop() {
          rec.stopped = true;
          emit = null;
        },
      };
      return w;
    },
    createStreamReader(api, ctx) {
      let cur: ReaderSnapshot | undefined;
      let lastSeq = -1;
      let paused = false;
      const gaps = new Set<() => void>();
      const r: StreamReader = {
        async push(msg) {
          if (msg.type === "keyframe") cur = msg.snapshot;
          else {
            if (!cur || msg.seq !== lastSeq + 1) {
              for (const g of gaps) g();
              return undefined;
            }
            cur = { ...cur, ...(msg.change.url ? { url: msg.change.url } : {}) };
          }
          lastSeq = msg.seq;
          return paused ? undefined : api.applySnapshot(cur, ctx);
        },
        current: () => cur,
        pause() {
          paused = true;
        },
        async resume() {
          paused = false;
          return cur ? api.applySnapshot(cur, ctx) : undefined;
        },
        get paused() {
          return paused;
        },
        onGap(cb) {
          gaps.add(cb);
          return () => gaps.delete(cb);
        },
      };
      readers.push(r);
      return r;
    },
  };
  return { factories, writers, readers };
}

/** A transport whose status the test drives, with synchronous delivery both ways. */
function controllableTransport(initial: TransportStatus = "connecting") {
  let status = initial;
  const msgCbs = new Set<(m: AnyEnvelope) => void>();
  const statusCbs = new Set<(s: TransportStatus) => void>();
  const sent: AnyEnvelope[] = [];
  const transport: StateTransport<AnyEnvelope> = {
    send: (m) => void sent.push(JSON.parse(JSON.stringify(m))),
    onMessage(cb) {
      msgCbs.add(cb);
      return () => msgCbs.delete(cb);
    },
    onStatus(cb) {
      statusCbs.add(cb);
      return () => statusCbs.delete(cb);
    },
    get status() {
      return status;
    },
    close() {
      setStatus("closed");
    },
  };
  function setStatus(s: TransportStatus) {
    status = s;
    for (const cb of [...statusCbs]) cb(s);
  }
  return { transport, sent, setStatus, deliver: (m: AnyEnvelope) => [...msgCbs].forEach((cb) => cb(m)) };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

const me: Participant = { id: "me", isHost: false, canLead: true };
const reader1: Participant = { id: "reader1", name: "Reader One", isHost: true, canLead: true };
const reader2: Participant = { id: "reader2", name: "Reader Two", isHost: false, canLead: true };

function roomMsg(
  spotlight: ParticipantId | null,
  term: number,
  extra: { ended?: boolean; mode?: LeadershipMode } = {},
): AnyEnvelope {
  return {
    ch: "control",
    body: { type: "room", spotlight, term, mode: extra.mode ?? "presenter", hands: [], ended: extra.ended ?? false },
  };
}
function people(...ps: (Participant & { away?: boolean })[]): AnyEnvelope {
  return {
    ch: "presence",
    body: { type: "participants", participants: ps.map((p) => ({ ...p, following: null, away: p.away ?? false })) },
  };
}
const keyframe = (from: ParticipantId, url: string, seq = 0, term?: number): AnyEnvelope => ({
  ch: "state",
  from,
  ...(term !== undefined ? { term } : {}),
  body: { type: "keyframe", seq, t: 0, snapshot: snap(url) },
});
const change = (from: ParticipantId, url: string, seq: number, term?: number): AnyEnvelope => ({
  ch: "state",
  from,
  ...(term !== undefined ? { term } : {}),
  body: { type: "change", seq, t: 0, change: { url } },
});

function setup(initial: TransportStatus = "open", extra: Partial<SessionClientOptions> = {}) {
  const a = fakeApi();
  const s = fakeStreams();
  const t = controllableTransport(initial);
  const client = createSessionClient({
    api: a.api,
    transport: t.transport,
    self: me,
    streams: s.factories,
    clientName: "test",
    ...extra,
  });
  const resyncs = () =>
    t.sent.filter((e) => e.ch === "state" && e.body.type === "resync").map((e) => (e.body as { of: string }).of);
  const presence = () => t.sent.filter((e) => e.ch === "presence").map((e) => e.body);
  return { a, s, t, client, resyncs, presence };
}

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────

describe("createSessionClient", () => {
  it("joins and says hello on open, and publishes nothing until someone needs its stream", () => {
    const { t, s, client } = setup("connecting");
    expect(client.getState().status).toBe("connecting");
    expect(t.sent).toHaveLength(0);
    t.setStatus("open");
    expect(t.sent[0]).toEqual({ ch: "control", body: { type: "join", participant: me } });
    expect(t.sent[1]).toEqual({
      ch: "state",
      body: { type: "hello", protocol: 1, slices: [{ id: "sefaria.focus", v: 1 }], client: "test" },
    });
    expect(t.sent).toHaveLength(2);
    expect(s.writers).toHaveLength(0);
    expect(client.getState().status).toBe("connecting");
  });

  it("publishes its moment stream while it holds the spotlight or someone follows it, and stops when nobody does", () => {
    const { t, s } = setup();
    t.deliver(people(me, reader1));
    t.deliver(roomMsg("reader1", 1));
    expect(s.writers).toHaveLength(0);
    // Reader Two picks this reader to follow: her presence says so.
    t.deliver({
      ch: "presence",
      body: {
        type: "participants",
        participants: [
          { ...me, following: "reader1", away: false },
          { ...reader1, following: null, away: false },
          { ...reader2, following: "me", away: false },
        ],
      },
    });
    expect(s.writers).toHaveLength(1);
    expect(s.writers[0]!.opts).toMatchObject({ filter: { scope: "moment" }, sampleMs: { "sefaria.scroll": 100 } });
    expect(t.sent.filter((e) => e.ch === "state" && e.body.type === "keyframe")).toMatchObject([
      { body: { snapshot: { url: "/Genesis.1" } } },
    ]);
    t.deliver(people(me, reader1, reader2));
    expect(s.writers[0]!.stopped).toBe(true);
    t.deliver(roomMsg("me", 2));
    expect(s.writers).toHaveLength(2);
    expect(s.writers[1]!.stopped).toBe(false);
  });

  it("drops what is not a room message instead of trusting its shape", () => {
    const { t, client } = setup();
    t.deliver(people(me, reader1));
    t.deliver(roomMsg("reader1", 1));
    const before = client.getState();
    t.deliver({ ch: "presence", body: { type: "participants", participants: null } } as unknown as AnyEnvelope);
    t.deliver({
      ch: "control",
      body: { type: "room", spotlight: "reader2", term: "9", mode: "presenter", hands: [], ended: false },
    } as unknown as AnyEnvelope);
    t.deliver({
      ch: "control",
      body: { type: "room", spotlight: "reader2", term: 9, mode: "presenter", hands: "x", ended: false },
    } as unknown as AnyEnvelope);
    expect(client.getState()).toBe(before);
    // A bad entry costs only itself.
    t.deliver({
      ch: "presence",
      body: { type: "participants", participants: [{ ...reader1, following: null, away: false }, { id: 5 }] },
    } as unknown as AnyEnvelope);
    expect(client.getState().participants.map((p) => p.id)).toEqual(["reader1"]);
    expect(client.getState().status).toBe("live");
  });

  it("follows the spotlight holder and applies their moves with origin follow, persist false", async () => {
    const { a, t, client, resyncs, presence } = setup();
    t.deliver(people(me, reader1));
    t.deliver(roomMsg("reader1", 1));
    expect(client.getState()).toMatchObject({ status: "live", following: "reader1", chosen: null });
    expect(resyncs()).toEqual(["reader1"]);
    expect(presence().at(-1)).toEqual({ type: "status", following: "reader1", away: false });

    t.deliver(keyframe("reader1", "/Exodus.3", 0, 1));
    t.deliver(change("reader1", "/Exodus.4", 1, 1));
    // Someone else's stream is not ours to apply.
    t.deliver(keyframe("reader2", "/Ruth.1", 0));
    await flush();
    expect(a.urls()).toEqual(["/Exodus.3", "/Exodus.4"]);
    expect(a.applied[0]!.ctx).toEqual({ origin: "follow", persist: false });
  });

  it("switches streams when the spotlight moves and drops older-term messages", async () => {
    const { a, t, client, resyncs } = setup();
    t.deliver(people(me, reader1, reader2));
    t.deliver(roomMsg("reader1", 1));
    t.deliver(keyframe("reader1", "/Exodus.3", 0, 1));
    await flush();

    t.deliver(roomMsg("reader2", 2));
    expect(client.getState().following).toBe("reader2");
    expect(resyncs()).toEqual(["reader1", "reader2"]);
    // A lagging message from Reader One's term is ignored; Reader Two's keyframe applies at once.
    t.deliver(change("reader1", "/Exodus.5", 1, 1));
    t.deliver(keyframe("reader2", "/Ruth.2", 0, 2));
    await flush();
    expect(a.urls()).toEqual(["/Exodus.3", "/Ruth.2"]);

    // Same holder, newer term: messages stamped with the old term are dropped.
    t.deliver(roomMsg("reader2", 3));
    t.deliver(change("reader2", "/Ruth.3", 1, 2));
    t.deliver(change("reader2", "/Ruth.4", 1, 3));
    await flush();
    expect(a.urls()).toEqual(["/Exodus.3", "/Ruth.2", "/Ruth.4"]);
  });

  it("breaks away on local input (not on a change without input), keeps folding, and Follow again applies the latest", async () => {
    const { a, t, client, presence } = setup();
    t.deliver(people(me, reader1));
    t.deliver(roomMsg("reader1", 1));
    t.deliver(keyframe("reader1", "/Exodus.3", 0, 1));
    await flush();

    a.input();
    expect(client.getState().status).toBe("paused");
    expect(presence().at(-1)).toEqual({ type: "status", following: null, away: false });
    t.deliver(change("reader1", "/Exodus.4", 1, 1));
    t.deliver(change("reader1", "/Exodus.5", 2, 1));
    await flush();
    expect(a.urls()).toEqual(["/Exodus.3"]);

    client.followAgain();
    await flush();
    expect(client.getState().status).toBe("live");
    expect(a.urls()).toEqual(["/Exodus.3", "/Exodus.5"]);
    expect(presence().at(-1)).toEqual({ type: "status", following: "reader1", away: false });

    // the reader settling itself (a first position report after joining) is not the person: no break-away
    a.localChange("/Psalms.23");
    expect(client.getState().status).toBe("live");
  });

  it("stays paused when the spotlight moves while broken away", async () => {
    const { a, t, client } = setup();
    t.deliver(people(me, reader1, reader2));
    t.deliver(roomMsg("reader1", 1));
    a.input();
    t.deliver(roomMsg("reader2", 2));
    t.deliver(keyframe("reader2", "/Ruth.1", 0, 2));
    await flush();
    expect(client.getState()).toMatchObject({ status: "paused", following: "reader2" });
    expect(a.urls()).toEqual([]);
    client.followAgain();
    await flush();
    expect(a.urls()).toEqual(["/Ruth.1"]);
  });

  it("follows a chosen participant regardless of the spotlight, and null returns to the spotlight", async () => {
    const { a, t, client, resyncs } = setup();
    t.deliver(people(me, reader1, reader2));
    t.deliver(roomMsg("reader1", 1));
    client.follow("reader2");
    expect(client.getState()).toMatchObject({ status: "live", following: "reader2", chosen: "reader2" });
    expect(resyncs()).toEqual(["reader1", "reader2"]);
    // Chosen streams are not term-filtered (terms belong to the spotlight).
    t.deliver(keyframe("reader2", "/Ruth.1", 0, 0));
    t.deliver(roomMsg("reader1", 5));
    t.deliver(change("reader2", "/Ruth.2", 1, 0));
    await flush();
    expect(a.urls()).toEqual(["/Ruth.1", "/Ruth.2"]);

    client.follow(null);
    expect(client.getState().following).toBe("reader1");
    expect(resyncs().at(-1)).toBe("reader1");
  });

  it("never follows itself; holding the spotlight is leading, and taking it refreshes the room's keyframe", () => {
    const { t, s, client } = setup();
    t.deliver(people(me, reader1));
    t.deliver(roomMsg(null, 0));
    expect(client.getState()).toMatchObject({ status: "no-leader", following: null });
    expect(s.writers).toHaveLength(0);
    t.deliver(roomMsg("me", 1));
    expect(client.getState()).toMatchObject({ status: "leading", following: null });
    expect(s.writers[0]!.keyframes).toBe(1);
    client.follow("me");
    expect(client.getState().chosen).toBeNull();
  });

  it("answers a resync addressed to itself with a keyframe", () => {
    const { t, s } = setup();
    t.deliver(roomMsg("me", 1));
    const before = s.writers[0]!.keyframes;
    t.deliver({ ch: "state", body: { type: "resync", of: "someone-else" } });
    expect(s.writers[0]!.keyframes).toBe(before);
    t.deliver({ ch: "state", body: { type: "resync", of: "me" } });
    expect(s.writers[0]!.keyframes).toBe(before + 1);
  });

  it("asks for a resync on a gap", async () => {
    const { t, resyncs } = setup();
    t.deliver(people(me, reader1));
    t.deliver(roomMsg("reader1", 1));
    t.deliver(keyframe("reader1", "/Exodus.3", 0, 1));
    t.deliver(change("reader1", "/Exodus.9", 5, 1));
    await flush();
    expect(resyncs()).toEqual(["reader1", "reader1"]);
  });

  it("shows leader-away when the followed participant is hidden or gone", () => {
    const { t, client } = setup();
    t.deliver(people(me, { ...reader1, away: true }));
    t.deliver(roomMsg("reader1", 1));
    expect(client.getState().status).toBe("leader-away");
    t.deliver(people(me, reader1));
    expect(client.getState().status).toBe("live");
    t.deliver(people(me));
    expect(client.getState().status).toBe("leader-away");
  });

  it("reconnects: status reconnecting, then re-joins, keyframes and resyncs on reopen", () => {
    const { t, s, client, resyncs } = setup();
    t.deliver({
      ch: "presence",
      body: {
        type: "participants",
        participants: [
          { ...me, following: null, away: false },
          { ...reader1, following: "me", away: false },
        ],
      },
    });
    t.deliver(roomMsg("reader1", 1));
    expect(s.writers).toHaveLength(1); // Reader One follows this reader
    t.setStatus("connecting");
    expect(client.getState().status).toBe("reconnecting");

    const sentBefore = t.sent.length;
    const keyframesBefore = s.writers[0]!.keyframes;
    t.setStatus("open");
    const after = t.sent.slice(sentBefore);
    expect(after[0]).toEqual({ ch: "control", body: { type: "join", participant: me } });
    expect(after.some((e) => e.ch === "state" && e.body.type === "hello")).toBe(true);
    expect(s.writers).toHaveLength(1);
    expect(s.writers[0]!.keyframes).toBe(keyframesBefore + 1);
    expect(resyncs()).toEqual(["reader1", "reader1"]);
    expect(client.getState().status).toBe("reconnecting");
    t.deliver(roomMsg("reader1", 1));
    expect(client.getState().status).toBe("live");
  });

  it("ends when the room ends: stops the writer, closes the transport, ignores later messages", async () => {
    const { a, t, s, client } = setup();
    const cb = vi.fn();
    client.subscribe(cb);
    t.deliver(people(me, reader1));
    t.deliver(roomMsg("me", 1));
    t.deliver(roomMsg("reader1", 1, { ended: true }));
    expect(client.getState().status).toBe("ended");
    expect(s.writers[0]!.stopped).toBe(true);
    expect(t.transport.status).toBe("closed");
    expect(a.listenerCount()).toBe(0);
    expect(cb).toHaveBeenCalled();
    t.deliver(keyframe("reader1", "/Exodus.3", 0, 1));
    await flush();
    expect(a.urls()).toEqual([]);
  });

  it("stop() sends leave and ends", () => {
    const { t, client } = setup();
    t.deliver(roomMsg("reader1", 1));
    client.stop();
    expect(t.sent.at(-1)).toEqual({ ch: "control", body: { type: "leave" } });
    expect(client.getState().status).toBe("ended");
    expect(t.transport.status).toBe("closed");
  });

  it("sends control commands", () => {
    const { t, client } = setup();
    client.spotlight("reader2");
    client.raiseHand();
    client.setMode("open");
    client.end();
    expect(t.sent.filter((e) => e.ch === "control").map((e) => e.body)).toEqual([
      { type: "join", participant: me },
      { type: "spotlight", to: "reader2" },
      { type: "raise-hand" },
      { type: "mode", mode: "open" },
      { type: "end" },
    ]);
  });

  it("reports away on visibilitychange", () => {
    const { t, presence } = setup();
    t.deliver(roomMsg(null, 0));
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(presence().at(-1)).toEqual({ type: "status", following: null, away: true });
    vis.mockRestore();
  });

  it("keeps the state object stable between changes (useSyncExternalStore)", () => {
    const { t, client } = setup();
    t.deliver(roomMsg("reader1", 1));
    const s1 = client.getState();
    expect(client.getState()).toBe(s1);
    t.deliver(roomMsg("reader2", 2));
    expect(client.getState()).not.toBe(s1);
  });

  it("works over a memory transport pair with a scripted room", async () => {
    const a = fakeApi();
    const s = fakeStreams();
    const [clientEnd, roomEnd] = createMemoryPair<AnyEnvelope>();
    const fromClient: AnyEnvelope[] = [];
    roomEnd.onMessage((m) => {
      fromClient.push(m);
      if (m.ch === "state" && m.body.type === "resync" && m.body.of === "reader1")
        roomEnd.send(keyframe("reader1", "/Exodus.3", 0, 1));
    });
    const client = createSessionClient({ api: a.api, transport: clientEnd, self: me, streams: s.factories });
    await flush();
    expect(fromClient[0]).toMatchObject({ ch: "control", body: { type: "join" } });
    roomEnd.send(people(me, reader1));
    roomEnd.send(roomMsg("reader1", 1));
    await flush();
    await flush();
    expect(client.getState().status).toBe("live");
    expect(a.urls()).toEqual(["/Exodus.3"]);
    client.stop();
  });

  describe("spec 048: sticky following, and the leader takes followers along", () => {
    /** A test comparator over `/Book.chapter.segment` urls: another book or chapter, or 5 or more segments apart, is away. */
    const drifted = (mine: ReaderSnapshot, theirs: ReaderSnapshot) => {
      const place = (url: string) => {
        const [book = "", chapter = "", segment = "0"] = url.replace(/^\//, "").split(".");
        return { section: `${book}.${chapter}`, segment: Number(segment) };
      };
      const m = place(mine.url);
      const t = place(theirs.url);
      return m.section !== t.section || Math.abs(m.segment - t.segment) >= 5;
    };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

    async function following(url = "/Genesis.1.3") {
      const ctx = setup("open", { drifted, settleMs: 10 });
      ctx.t.deliver(people(me, reader1));
      ctx.t.deliver(roomMsg("reader1", 1));
      ctx.t.deliver(keyframe("reader1", url, 0, 1));
      await flush();
      return ctx;
    }

    // @ac 048/AC-001
    // @feature SESS-070 Sticky following: break away only by a clear move
    it("keeps a follower following through clicks that do not move the reader", async () => {
      const { a, client } = await following();
      a.input();
      a.input();
      expect(client.getState().status).toBe("live");
      await wait(30);
      expect(client.getState().status).toBe("live");
    });

    // @ac 048/AC-002
    // @feature SESS-070 Sticky following: break away only by a clear move
    it("keeps following after a move of fewer than 5 segments, and the next move brings the follower along", async () => {
      const { a, t, client } = await following();
      a.input();
      a.localChange("/Genesis.1.6");
      expect(client.getState().status).toBe("live");
      await wait(30);
      expect(client.getState().status).toBe("live");
      t.deliver(change("reader1", "/Genesis.1.10", 1, 1));
      await flush();
      expect(a.urls().at(-1)).toBe("/Genesis.1.10");
    });

    // @ac 048/AC-003
    // @feature SESS-070 Sticky following: break away only by a clear move
    it("breaks away once the reader settles 5 or more segments away, or in another section", async () => {
      // A scroll: the reader moved without a new address; the comparison waits until it is still.
      const far = await following();
      far.a.localChange("/Genesis.1.8");
      far.a.input();
      expect(far.client.getState().status).toBe("live");
      await wait(30);
      expect(far.client.getState().status).toBe("paused");

      // A link to another section: a finished move, compared as soon as the address changes.
      const other = await following();
      other.a.input();
      expect(other.client.getState().status).toBe("live");
      other.a.localChange("/Genesis.2.3");
      expect(other.client.getState().status).toBe("paused");
    });

    // @ac 048/AC-008
    // @feature SESS-072 Follow a person by clicking them; the leader takes followers along
    it("passes on a move the leader took from someone they follow, once per move", async () => {
      const { t, s, client } = setup();
      // reader1 follows me (the leader); reader2 is the one I will follow.
      const following = (who: Participant, of: ParticipantId | null) => ({ ...who, following: of, away: false });
      t.deliver({
        ch: "presence",
        body: { type: "participants", participants: [following(me, null), following(reader1, "me"), following(reader2, null)] },
      });
      t.deliver(roomMsg("me", 1));
      expect(client.getState().status).toBe("leading");
      const keyframesSent = () =>
        t.sent
          .filter((e) => e.ch === "state" && e.body.type === "keyframe")
          .map((e) => (e.body as { snapshot: ReaderSnapshot }).snapshot.url);
      const before = keyframesSent().length;

      client.follow("reader2");
      t.deliver(keyframe("reader2", "/Exodus.3", 0));
      await wait(200);
      expect(keyframesSent().slice(before)).toEqual(["/Exodus.3"]);
      expect(s.writers[0]!.stopped).toBe(false);

      // The same place again is not sent twice.
      t.deliver(keyframe("reader2", "/Exodus.3", 1));
      await wait(200);
      expect(keyframesSent().slice(before)).toEqual(["/Exodus.3"]);

      // Lead again, then follow reader2 again, still on Exodus 3: those who follow me are taken there again.
      client.follow(null);
      client.follow("reader2");
      t.deliver(keyframe("reader2", "/Exodus.3", 0));
      await wait(200);
      expect(
        keyframesSent()
          .slice(before)
          .filter((u) => u === "/Exodus.3"),
      ).toHaveLength(2);
    });

    // @feature SESS-072 Follow a person by clicking them; the leader takes followers along
    it("does not pass a move back to the one it came from, and ignores the leader's echo of one's own place", async () => {
      const { a, t, client } = setup();
      const following = (who: Participant, of: ParticipantId | null) => ({ ...who, following: of, away: false });
      // reader1 leads and follows me; I follow reader1 (the spotlight).
      t.deliver({
        ch: "presence",
        body: { type: "participants", participants: [following(me, "reader1"), following(reader1, "me")] },
      });
      t.deliver(roomMsg("reader1", 1));
      expect(client.getState().following).toBe("reader1");
      t.deliver(keyframe("reader1", "/Exodus.3", 0, 1));
      await wait(200);
      expect(a.urls(), "the leader's stream is my own place echoed back").toEqual([]);
      const sentKeyframes = t.sent.filter((e) => e.ch === "state" && e.body.type === "keyframe").length;
      expect(sentKeyframes).toBe(1); // only the keyframe of being followed, nothing passed back
    });
  });
});

describe("places (spec 067)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  /** The test's place: the URL's path as a ref, none on "/". */
  const place = (s: ReaderSnapshot) => (s.url === "/" ? null : s.url.slice(1).split("?")[0]!);
  const statuses = (sent: AnyEnvelope[]) =>
    sent.flatMap((e) => (e.ch === "presence" && e.body.type === "status" ? [e.body] : []));
  const ats = (sent: AnyEnvelope[]) => statuses(sent).map((b) => b.at);

  function inRoom(extra: Partial<SessionClientOptions> = {}) {
    vi.useFakeTimers();
    const s = setup("open", { place, ...extra });
    s.t.deliver(people(me, reader1));
    s.t.deliver(roomMsg(null, 1)); // nobody leads: this reader is on its own
    return s;
  }

  // @feature SESS-076 A room carries where each member is reading
  // @ac 067/AC-001
  it("sends its place on joining, then one message per settled change, not one per scrolled segment", () => {
    const { a, t } = inRoom();
    expect(ats(t.sent)).toEqual([{ ref: "Genesis.1" }]);
    for (const url of ["/Genesis.11.2", "/Genesis.11.9", "/Genesis.12.1", "/Genesis.12.3"]) {
      a.localChange(url);
      vi.advanceTimersByTime(100);
    }
    expect(ats(t.sent)).toEqual([{ ref: "Genesis.1" }]);
    vi.advanceTimersByTime(400);
    expect(ats(t.sent)).toEqual([{ ref: "Genesis.1" }, { ref: "Genesis.12.3" }]);
  });

  // @ac 067/AC-002
  it("sends no place, and no address or search words, on a private page", () => {
    const { a, t } = inRoom();
    a.localChange("/search?q=Babel");
    vi.advanceTimersByTime(1000);
    expect(ats(t.sent).at(-1)).toBeNull();
    expect(JSON.stringify(t.sent)).not.toContain("Babel");
    expect(JSON.stringify(t.sent)).not.toContain("/search");
  });

  // @ac 067/AC-002
  it("sends no place of its own while following someone, and its place again once on its own", () => {
    const { a, t, client } = inRoom();
    t.deliver(roomMsg("reader1", 2));
    expect(client.getState().status).toBe("live");
    expect(statuses(t.sent).at(-1)).toEqual({ type: "status", following: "reader1", away: false, at: null });
    client.breakAway();
    expect(client.getState().status).toBe("paused");
    a.localChange("/Ruth.1.4");
    vi.advanceTimersByTime(600);
    expect(statuses(t.sent).at(-1)).toEqual({ type: "status", following: null, away: false, at: { ref: "Ruth.1.4" } });
  });

  // @ac 067/AC-001
  it("says where it is, not where it was before following, when the one it followed stops leading", async () => {
    const { t } = inRoom();
    t.deliver(roomMsg("reader1", 2));
    t.deliver(keyframe("reader1", "/Exodus.20", 0, 2));
    await vi.advanceTimersByTimeAsync(0); // the followed place is applied: not a move of this reader's own
    t.deliver(roomMsg(null, 3)); // the leader is gone: nobody to follow
    expect(statuses(t.sent).at(-1)).toEqual({ type: "status", following: null, away: false, at: { ref: "Exodus.20" } });
  });

  // @ac 067/AC-002
  it("does not send the place from before a private page on the way back, until the reader has settled", () => {
    const { a, t } = inRoom();
    a.localChange("/search?q=Babel");
    vi.advanceTimersByTime(100);
    a.localChange("/Ruth.1.4");
    expect(ats(t.sent).at(-1)).toBeNull();
    vi.advanceTimersByTime(600);
    expect(ats(t.sent).at(-1)).toEqual({ ref: "Ruth.1.4" });
  });

  // @ac 067/AC-002
  it("sends no place while social says this reader is not in the room's reader", () => {
    const { t } = inRoom({ canPublish: () => false });
    expect(ats(t.sent)).toEqual([null]);
  });

  // @ac 067/AC-002
  it("sends no place when the reader shows no text", () => {
    const { a, t } = inRoom();
    a.localChange("/");
    vi.advanceTimersByTime(600);
    expect(ats(t.sent).at(-1)).toBeNull();
  });

  it("takes a moved message in as one participant's new place", () => {
    const { t, client } = inRoom();
    t.deliver({ ch: "presence", body: { type: "moved", id: "reader1", at: { ref: "Genesis 12:3" } } });
    expect(client.getState().participants.find((p) => p.id === "reader1")?.at).toEqual({ ref: "Genesis 12:3" });
    t.deliver({ ch: "presence", body: { type: "moved", id: "reader1", at: null } });
    expect(client.getState().participants.find((p) => p.id === "reader1")?.at).toBeUndefined();
  });

  // @ac 067/AC-005
  it("ignores a malformed place from the room and reports it once", () => {
    const report = vi.fn();
    const { t, client } = inRoom({ report });
    t.deliver({ ch: "presence", body: { type: "moved", id: "reader1", at: { ref: "Genesis 12:7" } } });
    const before = client.getState();
    t.deliver({ ch: "presence", body: { type: "moved", id: "reader1", at: 5 } } as unknown as AnyEnvelope);
    t.deliver({ ch: "presence", body: { type: "moved", id: "reader1", at: { ref: "x".repeat(201) } } } as unknown as AnyEnvelope);
    expect(client.getState()).toBe(before);
    expect(report.mock.calls).toEqual([["room_message_invalid"]]);
  });

  // @ac 067/AC-005
  it("ignores a participants list that carries a malformed place, keeps the list as it was, and reports it", () => {
    const report = vi.fn();
    const { t, client } = inRoom({ report });
    const before = client.getState();
    const bad = { ...reader1, following: null, away: false, at: { ref: "//elsewhere.example/sign-in" } };
    t.deliver({ ch: "presence", body: { type: "participants", participants: [bad] } } as unknown as AnyEnvelope);
    expect(client.getState()).toBe(before);
    expect(report.mock.calls).toEqual([["room_message_invalid"]]);
  });

  it("ignores a presence message of a type it does not know, without reporting it", () => {
    const report = vi.fn();
    const { t, client } = inRoom({ report });
    const before = client.getState();
    t.deliver({ ch: "presence", body: { type: "typing", id: "reader1" } } as unknown as AnyEnvelope);
    expect(client.getState()).toBe(before);
    expect(report.mock.calls).toEqual([]);
  });
});

describe("selections (spec 112)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const part = (over: Partial<SelectionPart> = {}): SelectionPart => ({
    ref: "Genesis 12:3",
    lang: "he",
    versionKey: "k1",
    start: 4,
    end: 9,
    ...over,
  });
  const words = [part()];
  const others = [part({ ref: "Genesis 12:4", versionKey: "k2" })];

  /** The reader's side: what is selected now, and telling whoever listens. */
  function fakeSource() {
    let now: unknown = null;
    const cbs = new Set<() => void>();
    return {
      source: {
        get: () => now as Selection | null,
        subscribe: (cb: () => void) => (cbs.add(cb), () => void cbs.delete(cb)),
      },
      select(next: unknown) {
        now = next;
        for (const cb of [...cbs]) cb();
      },
      listeners: () => cbs.size,
    };
  }
  /** What each status said of the selection, those that said nothing left out. */
  const sels = (sent: AnyEnvelope[]) =>
    sent.flatMap((e) => (e.ch === "presence" && e.body.type === "status" && "sel" in e.body ? [e.body.sel] : []));
  const selected = (id: string, sel: unknown) =>
    ({ ch: "presence", body: { type: "selected", id, sel } }) as unknown as AnyEnvelope;

  function inRoom(extra: Partial<SessionClientOptions> = {}) {
    vi.useFakeTimers();
    const r = fakeSource();
    const s = setup("open", { selection: r.source, ...extra });
    s.t.deliver(people(me, reader1, reader2));
    s.t.deliver(roomMsg(null, 1));
    return { ...s, select: r.select, listeners: r.listeners };
  }
  /** A selection that has been still long enough, and that the room has said it holds. */
  function sharing(extra: Partial<SessionClientOptions> = {}) {
    const s = inRoom(extra);
    s.select(words);
    vi.advanceTimersByTime(300);
    s.t.deliver(selected("me", words));
    return s;
  }

  describe("sending", () => {
    // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
    // @ac 112/AC-002
    it("sends a selection once it has been still for 300 ms, as positions and never the words", () => {
      const { t, select } = inRoom();
      select([part({ end: 5 })]);
      vi.advanceTimersByTime(200);
      select([{ ...part(), text: "and I will bless", words: ["bless"] }]);
      vi.advanceTimersByTime(299);
      expect(sels(t.sent)).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(sels(t.sent)).toEqual([[{ ref: "Genesis 12:3", lang: "he", versionKey: "k1", start: 4, end: 9 }]]);
      expect(JSON.stringify(t.sent)).not.toContain("bless");
    });

    // @ac 112/AC-002
    it("clears at once, and sends nothing for a selection that changes back within the wait", () => {
      const { t, select } = sharing();
      select(others);
      vi.advanceTimersByTime(299);
      select([part()]);
      vi.advanceTimersByTime(5_000);
      expect(sels(t.sent)).toEqual([words]);
      select(null);
      expect(sels(t.sent)).toEqual([words, null]);
      // made and cleared within the wait: never told
      select(others);
      vi.advanceTimersByTime(200);
      select(null);
      vi.advanceTimersByTime(5_000);
      expect(sels(t.sent)).toEqual([words, null]);
    });

    // @ac 112/AC-002
    it("says nothing of the selection in a status that is about something else", () => {
      const { t, client } = sharing();
      client.follow("reader1");
      const last = t.sent.at(-1);
      expect(sels(t.sent)).toEqual([words]);
      expect(last).toEqual({ ch: "presence", body: { type: "status", following: "reader1", away: false } });
    });

    // @ac 112/AC-007
    // @ac 112/AC-006
    it("clears at once when the member may no longer share, and drops what was waiting", () => {
      let allowed = true;
      const { t, select, client } = sharing({ canPublish: () => allowed });
      select(others);
      allowed = false;
      client.refresh();
      expect(sels(t.sent)).toEqual([words, null]);
      vi.advanceTimersByTime(5_000);
      expect(sels(t.sent)).toEqual([words, null]);
    });

    // @ac 112/AC-007
    it("never sends a selection made while the member may not share, not even once they may", () => {
      let allowed = false;
      const { t, select, client } = inRoom({ canPublish: () => allowed });
      select(words);
      vi.advanceTimersByTime(1_000);
      allowed = true;
      client.refresh();
      vi.advanceTimersByTime(1_000);
      expect(sels(t.sent)).toEqual([]);
      select(others); // made in the room's reader
      vi.advanceTimersByTime(300);
      expect(sels(t.sent)).toEqual([others]);
    });

    // @ac 112/AC-007
    it("clears on moving to a private page, and sends nothing from one", () => {
      const { a, t, select } = sharing();
      a.localChange("/search?q=Babel");
      expect(sels(t.sent)).toEqual([words, null]);
      select(others);
      vi.advanceTimersByTime(1_000);
      expect(sels(t.sent)).toEqual([words, null]);
    });

    // @ac 112/AC-007
    it("sends nothing after leaving, and listens to the reader no more", () => {
      const { t, select, client, listeners } = sharing();
      expect(listeners()).toBe(1);
      select(others);
      client.stop();
      const sent = t.sent.length;
      vi.advanceTimersByTime(5_000);
      expect(t.sent.length).toBe(sent);
      expect(sels(t.sent)).toEqual([words]);
      expect(listeners()).toBe(0);
    });

    // @ac 112/AC-008
    it("does not send a selection of more than 10 segments, never cuts it, and ends the one before", () => {
      const { t, select } = sharing();
      const verses = (n: number) =>
        Array.from({ length: n }, (_, i) => part({ ref: `Genesis 12:${i + 1}`, versionKey: `k${i}` }));
      select(verses(11));
      expect(sels(t.sent)).toEqual([words, null]);
      // ten segments in two languages are ten segments
      const both = verses(10).flatMap((p) => [p, { ...p, lang: "en", versionKey: "e" }]);
      select(both);
      vi.advanceTimersByTime(300);
      expect(sels(t.sent)).toEqual([words, null, both]);
    });

    // @ac 112/AC-011
    it("shares a follower's own selection", () => {
      const { t, select, client } = inRoom();
      t.deliver(roomMsg("reader1", 2));
      expect(client.getState().status).toBe("live");
      select(words);
      vi.advanceTimersByTime(300);
      expect(sels(t.sent)).toEqual([words]);
    });

    // @ac 112/AC-006
    it("sends the current selection again after a lost connection, only while it is allowed", () => {
      let allowed = true;
      const { t, client } = sharing({ canPublish: () => allowed });
      const reopen = () => {
        t.setStatus("open");
        t.deliver(people(me));
        t.deliver(roomMsg(null, 1));
      };
      t.setStatus("closed");
      reopen();
      expect(sels(t.sent)).toEqual([words, words]);

      t.setStatus("closed");
      allowed = false;
      client.refresh();
      allowed = true; // out of the room's reader and back while the connection was down
      client.refresh();
      reopen();
      vi.advanceTimersByTime(5_000);
      expect(sels(t.sent)).toEqual([words, words]);
    });

    // @ac 112/AC-006
    it("does not send the selection from before a lost connection when another is still being made", () => {
      const { t, select } = sharing();
      t.setStatus("closed");
      select(others);
      t.setStatus("open");
      t.deliver(people(me));
      t.deliver(roomMsg(null, 1));
      expect(sels(t.sent)).toEqual([words]);
      vi.advanceTimersByTime(300);
      expect(sels(t.sent)).toEqual([words, others]);
    });

    // @ac 112/AC-002
    it("sends a selection again when the room does not say it holds it, at most 3 times", () => {
      const { t, select, client } = inRoom();
      select(words);
      vi.advanceTimersByTime(300);
      expect(sels(t.sent)).toEqual([words]);
      client.follow("reader1"); // the whole status goes again, as it is now
      vi.advanceTimersByTime(1_199);
      expect(sels(t.sent)).toEqual([words]);
      vi.advanceTimersByTime(1);
      expect(t.sent.at(-1)).toEqual({ ch: "presence", body: { type: "status", following: "reader1", away: false, sel: words } });
      vi.advanceTimersByTime(60_000);
      expect(sels(t.sent)).toEqual([words, words, words, words]);
    });

    // @ac 112/AC-002
    it("goes by the room's last word: held, it is not sent again; ended by the rate limit, it is, until it is cleared", () => {
      const { t, select } = sharing();
      vi.advanceTimersByTime(60_000);
      expect(sels(t.sent)).toEqual([words]);

      select(others);
      vi.advanceTimersByTime(300);
      t.deliver(selected("me", null)); // over the limit: the one before ended, the new one was lost
      vi.advanceTimersByTime(1_200);
      expect(sels(t.sent)).toEqual([words, others, others]);
      t.deliver(selected("me", others));
      vi.advanceTimersByTime(60_000);
      expect(sels(t.sent)).toEqual([words, others, others]);

      select(words);
      vi.advanceTimersByTime(300);
      select(null);
      vi.advanceTimersByTime(60_000);
      expect(sels(t.sent)).toEqual([words, others, others, words, null]);
    });
  });

  // @ac 112/AC-002
  it("does not send a selection again while another is being made, but does if that one changes back", () => {
    const { t, select } = inRoom();
    select(words);
    vi.advanceTimersByTime(300);
    vi.advanceTimersByTime(1_100);
    select(others); // no word from the room about the first one yet
    vi.advanceTimersByTime(300);
    expect(sels(t.sent)).toEqual([words, others]);

    vi.advanceTimersByTime(1_100);
    select(words);
    vi.advanceTimersByTime(200);
    select(others);
    vi.advanceTimersByTime(1_200);
    expect(sels(t.sent)).toEqual([words, others, others]);
  });

  it("reads no snapshot for a selection it has no source for", () => {
    const { a, t } = setup();
    const read = vi.spyOn(a.api, "getSnapshot");
    t.deliver(people(me, reader1));
    t.deliver(roomMsg(null, 1));
    expect(read).toHaveBeenCalledTimes(0);
  });

  describe("receiving", () => {
    const held = (client: { getState(): SessionState }) => [...(client.getState().selections ?? [])];

    // @ac 112/AC-011
    it("holds each other member's selection, also of one it follows, and never its own", () => {
      const { t, client } = inRoom();
      client.follow("reader1");
      t.deliver(selected("reader1", words));
      t.deliver(selected("reader2", others));
      t.deliver(selected("me", words));
      expect(held(client)).toEqual([
        ["reader1", words],
        ["reader2", others],
      ]);
      t.deliver(selected("reader1", null));
      expect(held(client)).toEqual([["reader2", others]]);
    });

    // @ac 112/AC-011
    it("keeps the same objects and tells nobody while nothing changed", () => {
      const { t, client } = inRoom();
      t.deliver(selected("reader1", words));
      const { selections } = client.getState();
      const of = selections?.get("reader1");
      expect(of).toEqual(words);
      const cb = vi.fn();
      client.subscribe(cb);
      t.deliver(selected("reader1", words));
      t.deliver(selected("reader2", null));
      t.deliver(selected("me", words));
      t.deliver(selected("me", null));
      expect(cb).toHaveBeenCalledTimes(0);
      t.deliver(people(me, reader1, reader2)); // the list came again: the list is new, the selections are not
      expect(client.getState().selections).toBe(selections);
      t.deliver(selected("reader2", others));
      expect(client.getState().selections).not.toBe(selections);
      expect(client.getState().selections.get("reader1")).toBe(of);
    });

    // @ac 112/AC-006
    it("keeps selections when a list arrives, and drops those of members no longer in it", () => {
      const { t, client } = inRoom();
      t.deliver(selected("reader1", words));
      t.deliver(selected("reader2", others));
      t.deliver(people(me, reader2));
      expect(held(client)).toEqual([["reader2", others]]);
      t.deliver(people(me, reader1, reader2)); // back, with nothing selected
      expect(held(client)).toEqual([["reader2", others]]);
    });

    // @ac 112/AC-006
    it("drops all of them when its connection is lost and at the session's end", () => {
      const { t, client } = inRoom();
      t.deliver(selected("reader1", words));
      expect(held(client)).toHaveLength(1);
      t.setStatus("connecting");
      expect(held(client)).toEqual([]);
      t.setStatus("open");
      t.deliver(people(me, reader1));
      t.deliver(roomMsg(null, 1));
      t.deliver(selected("reader1", words));
      expect(held(client)).toHaveLength(1);
      t.setStatus("open"); // joined again without a word about the loss
      expect(held(client)).toEqual([]);
      t.deliver(selected("reader1", words));
      t.deliver(roomMsg(null, 1, { ended: true }));
      expect(client.getState().status).toBe("ended");
      expect(held(client)).toEqual([]);
    });

    // @ac 112/AC-008
    it("removes a member's selection when a bad one arrives, and reports it once", () => {
      const report = vi.fn();
      const { t, client } = inRoom({ report });
      t.deliver(selected("reader1", words));
      t.deliver(selected("reader2", others));
      expect(held(client)).toHaveLength(2);
      t.deliver(selected("reader1", [part({ start: 9, end: 4 })]));
      expect(held(client)).toEqual([["reader2", others]]);
      t.deliver(selected("reader2", "all of it"));
      t.deliver(selected("", words));
      expect(held(client)).toEqual([]);
      expect(report.mock.calls).toEqual([["room_message_invalid"]]);
    });

    it("ignores the selection of someone who is not in the list", () => {
      const { t, client } = inRoom();
      const before = client.getState();
      t.deliver(selected("stranger", words));
      expect(client.getState()).toBe(before);
    });

    it("without a source, sends no selection, keeps none and reports none, good or bad", () => {
      const report = vi.fn();
      const { t, client } = inRoom({ selection: null, report });
      const before = client.getState();
      t.deliver(selected("reader1", words));
      t.deliver(selected("reader1", 5));
      expect(client.getState()).toBe(before);
      expect(sels(t.sent)).toEqual([]);
      expect(report.mock.calls).toEqual([]);
    });
  });
});
