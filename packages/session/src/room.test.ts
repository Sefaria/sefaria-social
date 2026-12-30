import { describe, it, expect } from "vitest";
import { createRoom, parseEnvelope, type Outgoing, type RoomLimits } from "./room";
import type { AnyEnvelope, Participant } from "./protocol";
import type { ReaderSnapshot } from "./core/types";

/** A room with a hand-driven clock. */
function setup(opts: { graceMs?: number; limits?: Partial<RoomLimits> } = {}) {
  let clock = 1_000;
  const room = createRoom({
    now: () => clock,
    graceMs: opts.graceMs,
    limits: { maxMessageBytes: 16_384, maxParticipants: 200, stateMessagesPerSecond: 20, ...opts.limits },
  });
  return {
    room,
    advance(ms: number) {
      clock += ms;
    },
    get now() {
      return clock;
    },
  };
}

const host: Participant = { id: "host", name: "Rabbi", isHost: true, canLead: true };
const reader2: Participant = { id: "reader2", name: "Reader Two", isHost: false, canLead: true };
const dan: Participant = { id: "dan", name: "Dan", isHost: false, canLead: false };
const host2: Participant = { id: "host2", isHost: true, canLead: true };

const join = (p: Participant) => ({ ch: "control", body: { type: "join", participant: p } });
const ctl = (body: object) => ({ ch: "control", body });
const snap = (url: string, slices: ReaderSnapshot["slices"] = {}): ReaderSnapshot => ({ v: 1, url, nav: null, slices });
const keyframe = (seq: number, t: number, snapshot: ReaderSnapshot) => ({
  ch: "state",
  body: { type: "keyframe", seq, t, snapshot },
});
const change = (seq: number, t: number, c: object) => ({ ch: "state", body: { type: "change", seq, t, change: c } });

/** Connect and join; returns what the join produced. */
function enter(room: ReturnType<typeof setup>["room"], conn: string, p: Participant): Outgoing[] {
  room.connect(conn);
  return room.handle(conn, join(p));
}

const bodies = (out: Outgoing[]) => out.map((o) => o.envelope.body);
const roomMsgs = (out: Outgoing[]) =>
  out.filter((o) => o.envelope.ch === "control" && o.envelope.body.type === "room") as (Outgoing & {
    envelope: AnyEnvelope & { ch: "control"; body: { type: "room"; spotlight: string | null; term: number } };
  })[];
const refusedOf = (out: Outgoing[]) =>
  out.flatMap((o) => (o.envelope.ch === "control" && o.envelope.body.type === "refused" ? [o.envelope.body] : []));

describe("join and leave", () => {
  it("replies with the room's state to the joiner and broadcasts participants", () => {
    const { room } = setup();
    const out = enter(room, "c1", dan);
    expect(out[0]).toMatchObject({
      to: "c1",
      envelope: { ch: "control", body: { type: "room", spotlight: null, term: 0, mode: "presenter", hands: [], ended: false } },
    });
    expect(out).toContainEqual(
      expect.objectContaining({
        to: "all",
        envelope: expect.objectContaining({
          ch: "presence",
          body: { type: "participants", participants: [{ ...dan, following: null, away: false }] },
        }),
      }),
    );
  });

  it("gives the spotlight to the first host to join while it is empty, bumping the term", () => {
    const { room } = setup();
    enter(room, "c1", dan);
    const out = enter(room, "c2", host);
    expect(room.snapshot()).toMatchObject({ spotlight: "host", term: 1 });
    // The joiner hears it directly; the others hear it too.
    expect(roomMsgs(out).map((o) => o.to)).toEqual(["c2", { except: "c2" }]);
    enter(room, "c3", host2);
    expect(room.snapshot()).toMatchObject({ spotlight: "host", term: 1 });
  });

  it("refuses joins beyond maxParticipants, but lets an existing participant rejoin", () => {
    const { room } = setup({ limits: { maxParticipants: 2 } });
    enter(room, "c1", host);
    enter(room, "c2", reader2);
    expect(refusedOf(enter(room, "c3", dan))).toEqual([{ type: "refused", of: "join", reason: "room full" }]);
    expect(refusedOf(enter(room, "c4", reader2))).toEqual([]);
    expect(room.snapshot().participants.map((p) => [p.id, p.conn])).toEqual([
      ["host", "c1"],
      ["reader2", "c4"],
    ]);
  });

  it("a participant reconnecting on a new connection replaces the old one; the old connection's close does not remove them", () => {
    const { room } = setup();
    enter(room, "c1", reader2);
    enter(room, "c2", reader2);
    expect(room.disconnect("c1")).toEqual([]);
    expect(room.snapshot().participants.map((p) => p.id)).toEqual(["reader2"]);
  });

  it("leave and disconnect remove the participant and broadcast participants", () => {
    const { room } = setup();
    enter(room, "c1", host);
    enter(room, "c2", reader2);
    enter(room, "c3", dan);
    const out = room.handle("c2", ctl({ type: "leave" }));
    expect(bodies(out)).toContainEqual(expect.objectContaining({ type: "participants" }));
    room.disconnect("c3");
    expect(room.snapshot().participants.map((p) => p.id)).toEqual(["host"]);
  });

  it("ignores messages before join, refusing control ones", () => {
    const { room } = setup();
    room.connect("c1");
    expect(room.handle("c1", keyframe(0, 0, snap("/a")))).toEqual([]);
    expect(refusedOf(room.handle("c1", ctl({ type: "spotlight", to: null })))).toEqual([
      { type: "refused", of: "spotlight", reason: "not joined" },
    ]);
  });

  it("ignores connections it was never told about", () => {
    const { room } = setup();
    expect(room.handle("ghost", join(host))).toEqual([]);
  });
});

describe("spotlight rules", () => {
  function three() {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "s", reader2);
    enter(s.room, "d", dan);
    return s;
  }

  it("a host may move it anywhere a leader can go, and clear it", () => {
    const { room } = three();
    let out = room.handle("h", ctl({ type: "spotlight", to: "reader2" }));
    expect(roomMsgs(out)[0]).toMatchObject({ to: "all", envelope: { body: { spotlight: "reader2", term: 2 } } });
    out = room.handle("h", ctl({ type: "spotlight", to: null }));
    expect(room.snapshot()).toMatchObject({ spotlight: null, term: 3 });
  });

  it("refuses a target who cannot lead or is not here", () => {
    const { room } = three();
    expect(refusedOf(room.handle("h", ctl({ type: "spotlight", to: "dan" })))[0]?.reason).toBe("participant cannot lead");
    expect(refusedOf(room.handle("h", ctl({ type: "spotlight", to: "nobody" })))[0]?.reason).toBe("unknown participant");
    expect(room.snapshot().term).toBe(1);
  });

  it("the holder may hand it over; others may not take it in presenter mode", () => {
    const { room } = three();
    room.handle("h", ctl({ type: "spotlight", to: "reader2" }));
    expect(refusedOf(room.handle("d", ctl({ type: "spotlight", to: "dan" })))[0]).toEqual({
      type: "refused",
      of: "spotlight",
      reason: "not permitted",
    });
    room.handle("s", ctl({ type: "spotlight", to: "host" }));
    expect(room.snapshot()).toMatchObject({ spotlight: "host", term: 3 });
    expect(refusedOf(room.handle("s", ctl({ type: "spotlight", to: "reader2" })))[0]?.reason).toBe("not permitted");
  });

  it("in open mode anyone who canLead takes it for themself (but cannot hand it to others)", () => {
    const { room } = three();
    expect(refusedOf(room.handle("s", ctl({ type: "mode", mode: "open" })))[0]?.reason).toBe("host only");
    room.handle("h", ctl({ type: "mode", mode: "open" }));
    expect(room.snapshot().mode).toBe("open");
    room.handle("s", ctl({ type: "spotlight", to: "reader2" }));
    expect(room.snapshot().spotlight).toBe("reader2");
    expect(refusedOf(room.handle("d", ctl({ type: "spotlight", to: "dan" })))[0]?.reason).toBe("not permitted");
  });

  it("re-setting the current holder does not bump the term", () => {
    const { room } = three();
    const out = room.handle("h", ctl({ type: "spotlight", to: "host" }));
    expect(roomMsgs(out).map((o) => o.to)).toEqual(["h"]);
    expect(room.snapshot().term).toBe(1);
  });

  it("raised hands are listed, and cleared when the hand gets the spotlight or leaves", () => {
    const { room } = three();
    room.handle("h", ctl({ type: "mode", mode: "hand-raise" }));
    expect(refusedOf(room.handle("d", ctl({ type: "raise-hand" })))[0]?.reason).toBe("cannot lead");
    const out = room.handle("s", ctl({ type: "raise-hand" }));
    expect(roomMsgs(out)[0]).toMatchObject({ to: "all", envelope: { body: { hands: ["reader2"] } } });
    room.handle("h", ctl({ type: "spotlight", to: "reader2" }));
    expect(room.snapshot().hands).toEqual([]);
    room.handle("h", ctl({ type: "spotlight", to: "host" }));
    room.handle("s", ctl({ type: "raise-hand" }));
    room.disconnect("s");
    expect(room.snapshot().hands).toEqual([]);
  });
});

describe("grace when the holder leaves", () => {
  it("keeps the spotlight for graceMs, then moves it to a connected host", () => {
    const s = setup({ graceMs: 30_000 });
    enter(s.room, "h", host);
    enter(s.room, "h2", host2);
    s.room.disconnect("h");
    expect(s.room.snapshot()).toMatchObject({ spotlight: "host", term: 1, graceUntil: s.now + 30_000 });
    s.advance(29_999);
    expect(s.room.tick()).toEqual([]);
    s.advance(1);
    const out = s.room.tick();
    expect(roomMsgs(out)[0]).toMatchObject({ to: "all", envelope: { body: { spotlight: "host2", term: 2 } } });
    expect(s.room.snapshot().graceUntil).toBeNull();
    expect(s.room.tick()).toEqual([]);
  });

  it("clears it when no host is left", () => {
    const s = setup({ graceMs: 1000 });
    enter(s.room, "h", host);
    enter(s.room, "s", reader2);
    s.room.handle("h", ctl({ type: "spotlight", to: "reader2" }));
    s.room.disconnect("s");
    s.room.disconnect("h");
    s.advance(1000);
    s.room.tick();
    expect(s.room.snapshot()).toMatchObject({ spotlight: null, term: 3 });
  });

  it("a holder who comes back within the grace keeps it, with the same term", () => {
    const s = setup({ graceMs: 1000 });
    enter(s.room, "h", host);
    s.room.disconnect("h");
    s.advance(500);
    enter(s.room, "h-again", host);
    s.advance(1000);
    expect(s.room.tick()).toEqual([]);
    expect(s.room.snapshot()).toMatchObject({ spotlight: "host", term: 1, graceUntil: null });
  });

  it("keeps the departed holder's stream for resync until the spotlight moves on", () => {
    const s = setup({ graceMs: 1000 });
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.room.handle("h", keyframe(0, 0, snap("/Genesis.1")));
    s.room.disconnect("h");
    const out = s.room.handle("d", { ch: "state", body: { type: "resync", of: "host" } });
    expect(out[0]?.envelope.body).toMatchObject({ type: "keyframe", snapshot: { url: "/Genesis.1" } });
    s.advance(1000);
    s.room.tick();
    expect(s.room.snapshot().streams).toEqual({});
    expect(s.room.handle("d", { ch: "state", body: { type: "resync", of: "host" } })).toEqual([]);
  });
});

describe("state relay", () => {
  function pair() {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "s", reader2);
    return s;
  }

  it("relays to everyone but the sender, stamping from and t, and term only for the spotlight holder", () => {
    const s = pair();
    s.advance(5);
    const fromHost = s.room.handle("h", keyframe(0, 0, snap("/Genesis.1")));
    expect(fromHost).toEqual([
      {
        to: { except: "h" },
        envelope: {
          ch: "state",
          from: "host",
          t: s.now,
          term: 1,
          body: { type: "keyframe", seq: 0, t: 0, snapshot: snap("/Genesis.1") },
        },
      },
    ]);
    // Reader Two does not hold the spotlight: her stream goes only to whoever follows her.
    expect(s.room.handle("s", keyframe(0, 0, snap("/Exodus.1")))).toEqual([]);
    s.room.handle("h", { ch: "presence", body: { type: "status", following: "reader2", away: false } });
    const fromSarah = s.room.handle("s", keyframe(1, 0, snap("/Exodus.1")));
    expect(fromSarah).toHaveLength(1);
    expect(fromSarah[0]?.to).toBe("h");
    expect(fromSarah[0]?.envelope).not.toHaveProperty("term");
    expect(fromSarah[0]?.envelope.from).toBe("reader2");
  });

  it("sends a non-spotlight stream only to its followers, never to those who wandered off", () => {
    const s = pair();
    enter(s.room, "d", dan);
    s.room.handle("d", { ch: "presence", body: { type: "status", following: "reader2", away: false } });
    const out = s.room.handle("s", change(1, 1, { url: "/search?q=x" }));
    expect(out.map((o) => o.to)).toEqual(["d"]);
    s.room.handle("d", { ch: "presence", body: { type: "status", following: null, away: false } });
    expect(s.room.handle("s", change(2, 2, { url: "/Ruth.1" }))).toEqual([]);
  });

  it("ignores client-sent from, seq, t and term", () => {
    const s = pair();
    s.room.handle("h", { ch: "presence", body: { type: "status", following: "reader2", away: false } });
    const out = s.room.handle("s", { ...keyframe(0, 0, snap("/a")), from: "host", seq: 99, t: 1, term: 42 });
    expect(out[0]?.envelope).toEqual({ ch: "state", from: "reader2", t: s.now, body: expect.anything() });
  });

  it("stamps the term current when relayed, after the spotlight moves", () => {
    const s = pair();
    s.room.handle("h", ctl({ type: "spotlight", to: "reader2" }));
    s.room.handle("h", { ch: "presence", body: { type: "status", following: "reader2", away: false } });
    s.room.handle("s", { ch: "presence", body: { type: "status", following: "host", away: false } });
    expect(s.room.handle("s", change(1, 10, { url: "/b" }))[0]?.envelope.term).toBe(2);
    expect(s.room.handle("h", change(1, 10, { url: "/c" }))[0]?.envelope).not.toHaveProperty("term");
  });

  it("relays only the fields the protocol defines", () => {
    const s = pair();
    const out = s.room.handle("h", {
      ch: "state",
      body: { type: "change", seq: 1, t: 1, change: { url: "/x", evil: 1 }, extra: true },
    });
    expect(out[0]?.envelope.body).toEqual({ type: "change", seq: 1, t: 1, change: { url: "/x" } });
  });

  it("answers hello with the spotlight holder's keyframe", () => {
    const s = pair();
    s.room.handle("h", keyframe(3, 30, snap("/Genesis.1")));
    const out = s.room.handle("s", { ch: "state", body: { type: "hello", protocol: 1, slices: [], client: "test" } });
    expect(out).toEqual([
      {
        to: "s",
        envelope: {
          ch: "state",
          from: "host",
          t: s.now,
          term: 1,
          body: { type: "keyframe", seq: 3, t: 30, snapshot: snap("/Genesis.1") },
        },
      },
    ]);
    // The holder's own hello gets nothing.
    expect(s.room.handle("h", { ch: "state", body: { type: "hello", protocol: 1, slices: [], client: "test" } })).toEqual([]);
  });
});

describe("resync", () => {
  it("answers with a keyframe of the running snapshot (keyframe + folded changes), latest seq and t", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.room.handle("h", keyframe(0, 0, snap("/Genesis.1", { "sefaria.settings": { v: 1, value: { size: 1 } } })));
    s.room.handle("h", change(1, 100, { url: "/Genesis.2" }));
    s.room.handle(
      "h",
      change(2, 250, { slices: { "sefaria.scroll": { v: 1, value: { ref: "Genesis 2:3" } }, "sefaria.settings": null } }),
    );
    s.room.handle("h", change(3, 400, { nav: { kind: "text" } }));
    s.advance(7);
    const out = s.room.handle("d", { ch: "state", body: { type: "resync", of: "host" } });
    expect(out).toEqual([
      {
        to: "d",
        envelope: {
          ch: "state",
          from: "host",
          t: s.now,
          term: 1,
          body: {
            type: "keyframe",
            seq: 3,
            t: 400,
            snapshot: {
              v: 1,
              url: "/Genesis.2",
              nav: { kind: "text" },
              slices: { "sefaria.scroll": { v: 1, value: { ref: "Genesis 2:3" } } },
            },
          },
        },
      },
    ]);
  });

  it("a later keyframe replaces the running snapshot", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.room.handle("h", keyframe(0, 0, snap("/a", { x: { v: 1, value: 1 } })));
    s.room.handle("h", keyframe(1, 10, snap("/b")));
    expect(s.room.snapshot().streams.host).toEqual({ seq: 1, t: 10, snapshot: snap("/b") });
  });

  it("answers nothing for a participant without a keyframe (changes before a keyframe are not folded)", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.room.handle("h", change(1, 10, { url: "/b" }));
    expect(s.room.handle("d", { ch: "state", body: { type: "resync", of: "host" } })).toEqual([]);
    expect(s.room.handle("d", { ch: "state", body: { type: "resync", of: "nobody" } })).toEqual([]);
  });

  it("never folds a __proto__ slice", () => {
    const s = setup();
    enter(s.room, "h", host);
    s.room.handle("h", keyframe(0, 0, snap("/a")));
    s.room.handle("h", JSON.stringify(change(1, 1, { slices: JSON.parse('{"__proto__": {"v": 1, "value": "x"}}') })));
    s.room.handle(
      "h",
      '{"ch":"state","body":{"type":"change","seq":2,"t":2,"change":{"slices":{"__proto__":{"v":1,"value":"y"}}}}}',
    );
    const kept = s.room.snapshot().streams.host!.snapshot!;
    expect(Object.keys(kept.slices)).toEqual([]);
    expect(Object.getPrototypeOf(kept.slices)).toBe(Object.prototype);
  });
});

describe("rate limit", () => {
  it("drops state messages beyond the per-second limit, keyframes beyond their own, and resets each second", () => {
    const s = setup({ limits: { stateMessagesPerSecond: 3, keyframesPerSecond: 2 } });
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    const relayed = (out: Outgoing[]) => out.length;
    expect(relayed(s.room.handle("h", keyframe(0, 0, snap("/a"))))).toBe(1);
    expect(relayed(s.room.handle("h", change(1, 1, { url: "/b" })))).toBe(1);
    expect(relayed(s.room.handle("h", change(2, 2, { url: "/c" })))).toBe(1);
    expect(relayed(s.room.handle("h", change(3, 3, { url: "/d" })))).toBe(1);
    expect(relayed(s.room.handle("h", change(4, 4, { url: "/d" })))).toBe(0);
    expect(relayed(s.room.handle("h", keyframe(4, 4, snap("/e"))))).toBe(1);
    expect(relayed(s.room.handle("h", keyframe(4, 4, snap("/e"))))).toBe(0);
    expect(relayed(s.room.handle("h", change(5, 5, { url: "/f" })))).toBe(0);
    // Dropped from the relay, still folded: the follower that sees the gap resyncs to the true state.
    expect(s.room.snapshot().streams.host).toMatchObject({ seq: 5, snapshot: { url: "/f" } });
    s.advance(1000);
    expect(relayed(s.room.handle("h", change(6, 6, { url: "/g" })))).toBe(1);
  });

  it("is per participant", () => {
    const s = setup({ limits: { stateMessagesPerSecond: 1 } });
    enter(s.room, "h", host);
    enter(s.room, "s", reader2);
    s.room.handle("h", { ch: "presence", body: { type: "status", following: "reader2", away: false } });
    expect(s.room.handle("h", change(1, 1, { url: "/b" }))).toHaveLength(1);
    expect(s.room.handle("s", change(1, 1, { url: "/b" }))).toHaveLength(1);
    expect(s.room.handle("h", change(2, 2, { url: "/c" }))).toHaveLength(0);
  });
});

describe("control and presence limits", () => {
  it("caps control and presence per connection, but always lets leave through", () => {
    const s = setup({ limits: { controlMessagesPerSecond: 2 } });
    enter(s.room, "h", host); // the join is the first
    enter(s.room, "d", dan);
    const status = (away: boolean) => ({ ch: "presence", body: { type: "status", following: null, away } });
    expect(s.room.handle("d", status(true))).toHaveLength(1);
    expect(s.room.handle("d", status(false))).toEqual([]);
    expect(s.room.handle("d", ctl({ type: "leave" }))).not.toEqual([]);
    s.advance(1000);
    expect(s.room.handle("h", status(true))).toHaveLength(1);
  });

  it("broadcasts nothing for a presence status that changes nothing, or the same join again", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    const status = { ch: "presence", body: { type: "status", following: "host", away: false } };
    expect(s.room.handle("d", status)).toHaveLength(1);
    expect(s.room.handle("d", status)).toEqual([]);
    s.advance(1000);
    const again = s.room.handle("d", join(dan));
    expect(again.map((o) => o.to)).toEqual(["d", "d"]);
  });
});

describe("size limit and validation", () => {
  it("drops envelopes larger than maxMessageBytes (JSON length), as objects or text", () => {
    const s = setup({ limits: { maxMessageBytes: 200 } });
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    const big = keyframe(0, 0, snap("/" + "x".repeat(300)));
    expect(s.room.handle("h", big)).toEqual([]);
    expect(s.room.handle("h", JSON.stringify(big))).toEqual([]);
    expect(s.room.handle("h", keyframe(0, 0, snap("/ok")))).toHaveLength(1);
  });

  it.each([
    ["not an object", 42],
    ["bad JSON text", "{nope"],
    ["unknown channel", { ch: "video", body: { type: "x" } }],
    ["chat (reserved)", { ch: "chat", body: { type: "message" } }],
    ["no body", { ch: "state" }],
    ["unknown state type", { ch: "state", body: { type: "explode" } }],
    ["negative seq", { ch: "state", body: { type: "change", seq: -1, t: 0, change: {} } }],
    [
      "snapshot of another version",
      { ch: "state", body: { type: "keyframe", seq: 0, t: 0, snapshot: { v: 2, url: "/a", slices: {} } } },
    ],
    ["slice value without v", { ch: "state", body: { type: "change", seq: 0, t: 0, change: { slices: { a: { value: 1 } } } } }],
    ["join without flags", { ch: "control", body: { type: "join", participant: { id: "x" } } }],
    ["unknown mode", { ch: "control", body: { type: "mode", mode: "anarchy" } }],
    [
      "a client sending room",
      { ch: "control", body: { type: "room", spotlight: "x", term: 9, mode: "open", hands: [], ended: false } },
    ],
    ["presence with a bad following", { ch: "presence", body: { type: "status", following: 3, away: false } }],
    [
      "a cycle",
      (() => {
        const o: Record<string, unknown> = { ch: "state" };
        o.body = o;
        return o;
      })(),
    ],
  ])("drops %s", (_, raw) => {
    expect(parseEnvelope(raw)).toBeNull();
  });

  it("trims a participant to the protocol's fields", () => {
    expect(parseEnvelope({ ch: "control", body: { type: "join", participant: { ...host, admin: true } } })).toEqual({
      ch: "control",
      body: { type: "join", participant: host },
    });
  });
});

describe("presence", () => {
  it("stores following/away and broadcasts participants", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    const out = s.room.handle("d", { ch: "presence", body: { type: "status", following: "host", away: true } });
    expect(out).toEqual([
      {
        to: "all",
        envelope: {
          ch: "presence",
          t: s.now,
          body: {
            type: "participants",
            participants: [
              { ...host, following: null, away: false },
              { ...dan, following: "host", away: true },
            ],
          },
        },
      },
    ]);
  });
});

describe("places (spec 067)", () => {
  const status = (at: unknown, following: string | null = null, away = false) => ({
    ch: "presence",
    body: { type: "status", following, away, at },
  });
  const placesOf = (s: ReturnType<typeof setup>) =>
    Object.fromEntries(s.room.snapshot().participants.map((p) => [p.id, (p as { at?: { ref: string } }).at ?? null]));

  // @feature SESS-076 A room carries where each member is reading
  // @ac 067/AC-003
  it("sends every member only the change of a place, and nothing when it is the same", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    const out = s.room.handle("d", status({ ref: "Genesis 12:3" }));
    expect(out).toEqual([
      { to: "all", envelope: { ch: "presence", t: s.now, body: { type: "moved", id: "dan", at: { ref: "Genesis 12:3" } } } },
    ]);
    s.advance(1000);
    expect(s.room.handle("d", status({ ref: "Genesis 12:3" }))).toEqual([]);
    expect(bodies(s.room.handle("d", status(null)))).toEqual([{ type: "moved", id: "dan", at: null }]);
  });

  // @ac 067/AC-003
  it("gives each member's place in the participant list sent on join and reconnect", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.room.handle("d", status({ ref: "Genesis 12:7" }));
    s.advance(1000);
    // The host's connection drops and comes back.
    s.room.disconnect("h");
    const back = enter(s.room, "h2", host);
    const list = back.flatMap((o) =>
      o.envelope.ch === "presence" && o.envelope.body.type === "participants" ? [o.envelope.body.participants] : [],
    );
    expect(list.at(-1)).toContainEqual({ ...dan, following: null, away: false, at: { ref: "Genesis 12:7" } });
  });

  // @ac 067/AC-003
  it("sends the whole list when following or away changes along with the place", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    const out = s.room.handle("d", status({ ref: "Genesis 12:3" }, "host", true));
    // one message: the list, with the place in it, and no separate "moved"
    expect(bodies(out)).toEqual([
      {
        type: "participants",
        participants: [
          { ...host, following: null, away: false },
          { ...dan, following: "host", away: true, at: { ref: "Genesis 12:3" } },
        ],
      },
    ]);
  });

  // @ac 067/AC-004
  it.each([
    ["a number", 42],
    ["a ref that is not a string", { ref: 7 }],
    ["a ref over 200 characters", { ref: "x".repeat(201) }],
    ["a ref with a control character", { ref: "Genesis 12:3\u0000" }],
    ["an empty ref", { ref: "" }],
    ["a ref that is a path", { ref: "/search" }],
    ["a ref that is another site's address", { ref: "//elsewhere.example/sign-in" }],
    ["a ref with a query", { ref: "Genesis 12?ctx=social.room.other" }],
    ["a ref with a fragment", { ref: "Genesis 12#x" }],
    ["a ref with a backslash", { ref: "\\elsewhere.example" }],
    ["a ref with a text-direction override", { ref: "Genesis 12:3\u202e" }],
    ["a ref with a C1 control character", { ref: "Genesis 12:3\u0085" }],
    ["a ref with a line separator", { ref: "Genesis 12:3\u2028" }],
  ])("drops %s and keeps the last good place, counting the message", (_, bad) => {
    const s = setup({ limits: { controlMessagesPerSecond: 3 } });
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.advance(1000);
    s.room.handle("d", status({ ref: "Genesis 12:7" }));
    expect(s.room.handle("d", status(bad))).toEqual([]);
    expect(placesOf(s).dan).toEqual({ ref: "Genesis 12:7" });
    // The bad one counted: this is the connection's fourth message in the window.
    expect(s.room.handle("d", status({ ref: "Genesis 13:1" }))).toHaveLength(1);
    expect(s.room.handle("d", status({ ref: "Genesis 13:2" }))).toEqual([]);
  });

  // @ac 067/AC-004
  it("keeps the place when a status comes without one", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.room.handle("d", status({ ref: "Genesis 12:7" }));
    const out = s.room.handle("d", { ch: "presence", body: { type: "status", following: null, away: true } });
    expect(placesOf(s).dan).toEqual({ ref: "Genesis 12:7" });
    expect(bodies(out)[0]).toMatchObject({ type: "participants" });
  });

  // @ac 067/AC-008
  it("forgets the place of a member who leaves", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.room.handle("d", status({ ref: "Genesis 12:3" }));
    expect(placesOf(s)).toEqual({ host: null, dan: { ref: "Genesis 12:3" } });
    const out = s.room.handle("d", ctl({ type: "leave" }));
    expect(bodies(out)).toContainEqual({ type: "participants", participants: [{ ...host, following: null, away: false }] });
    expect(placesOf(s)).toEqual({ host: null });
    // Coming back starts with no place.
    expect(bodies(enter(s.room, "d2", dan))).toContainEqual({
      type: "participants",
      participants: [
        { ...host, following: null, away: false },
        { ...dan, following: null, away: false },
      ],
    });
  });

  it("trims a status to the protocol's fields, place included", () => {
    expect(
      parseEnvelope({ ch: "presence", body: { type: "status", following: null, away: false, at: { ref: "Genesis 1:1", x: 1 } } }),
    ).toEqual({ ch: "presence", body: { type: "status", following: null, away: false, at: { ref: "Genesis 1:1" } } });
  });
});

describe("selections (spec 112)", () => {
  const words = { ref: "Genesis 12:3", lang: "he", versionKey: "k-12.3_a", start: 4, end: 17 };
  const presence = (fields: object) => ({ ch: "presence", body: { type: "status", following: null, away: false, ...fields } });
  const cleared = { type: "selected", id: "dan", sel: null };
  /** The presence messages, with who gets them; a list only as the ids in it. */
  const told = (out: Outgoing[]) =>
    out.flatMap(({ to, envelope }) => {
      if (envelope.ch !== "presence") return [];
      const { body } = envelope;
      return [body.type === "participants" ? [to, "list", body.participants.map((p) => p.id)] : [to, body]];
    });
  /** Does any entry of any list hold a selection? */
  const listed = (out: Outgoing[]) =>
    bodies(out).some((b) => b.type === "participants" && b.participants.some((p) => Object.hasOwn(p, "sel")));
  /** Two members, Dan with a selection, and a fresh rate window. */
  const withSelection = (sel: unknown = [words]) => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    const out = s.room.handle("d", presence({ sel }));
    s.advance(1000);
    return { ...s, out };
  };

  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-006
  it("tells everyone a new selection, another one and its clearing, each once and alone", () => {
    const s = withSelection();
    expect(s.out).toEqual([
      { to: "all", envelope: { ch: "presence", t: 1_000, body: { type: "selected", id: "dan", sel: [words] } } },
    ]);
    const elsewhere = { ...words, ref: "Genesis 12:4" };
    expect(bodies(s.room.handle("d", presence({ sel: [elsewhere] })))).toEqual([
      { type: "selected", id: "dan", sel: [elsewhere] },
    ]);
    expect(bodies(s.room.handle("d", presence({ sel: null })))).toEqual([cleared]);
    expect(s.room.handle("d", presence({ sel: null }))).toEqual([]);
  });

  // @ac 112/AC-006
  it("does not send an unchanged selection again, whatever the order of its keys, nor when a status leaves it out", () => {
    const s = withSelection();
    expect(bodies(s.out)).toHaveLength(1);
    const { ref, lang, versionKey, start, end } = words;
    expect(s.room.handle("d", presence({ sel: [{ end, start, versionKey, lang, ref }] }))).toEqual([]);
    expect(s.room.handle("d", presence({}))).toEqual([]);
    // Nor does a list bring it: everyone holds it already.
    const out = s.room.handle("d", presence({ away: true, sel: [words] }));
    expect(told(out)).toEqual([["all", "list", ["host", "dan"]]]);
    expect(listed(out)).toBe(false);
  });

  // @ac 112/AC-006
  it("loses nothing when one status changes the place, following or away, and the selection", () => {
    const s = withSelection();
    const place = { ref: "Genesis 12:4" };
    const both = s.room.handle("d", presence({ at: place, sel: null }));
    expect(bodies(both)).toEqual([{ type: "moved", id: "dan", at: place }, cleared]);
    const all = s.room.handle("d", presence({ at: { ref: "Genesis 12:5" }, sel: [words], following: "host", away: true }));
    expect(bodies(all)).toEqual([
      {
        type: "participants",
        participants: [
          { ...host, following: null, away: false },
          { ...dan, following: "host", away: true, at: { ref: "Genesis 12:5" } },
        ],
      },
      { type: "selected", id: "dan", sel: [words] },
    ]);
    expect(told(s.room.handle("d", presence({ sel: null })))).toEqual([
      ["all", "list", ["host", "dan"]],
      ["all", cleared],
    ]);
  });

  // @ac 112/AC-006
  it("tells a joining and a reconnecting member the selections there are now, and nobody else", () => {
    const s = withSelection();
    s.room.handle("h", presence({ sel: [words] }));
    const hosts = { type: "selected", id: "host", sel: [words] };
    const dans = { type: "selected", id: "dan", sel: [words] };
    const out = enter(s.room, "r", reader2);
    expect(told(out)).toEqual([
      ["all", "list", ["host", "dan", "reader2"]],
      ["r", hosts],
      ["r", dans],
    ]);
    expect(listed(out)).toBe(false);
    // The same join sent again is answered in full, without the member's own.
    expect(told(s.room.handle("d", join(dan)))).toEqual([
      ["d", "list", ["host", "dan", "reader2"]],
      ["d", hosts],
    ]);
    s.room.disconnect("h");
    expect(told(enter(s.room, "h2", host))).toEqual([
      ["all", "list", ["dan", "reader2", "host"]],
      ["h2", dans],
    ]);
  });

  // @ac 112/AC-006
  it("tells everyone a selection is gone when its member left, dropped, came back on another connection or joined as someone else", () => {
    const after = (act: (s: ReturnType<typeof withSelection>) => Outgoing[]) => told(act(withSelection()));
    expect({
      left: after((s) => s.room.handle("d", ctl({ type: "leave" }))),
      dropped: after((s) => s.room.disconnect("d")),
      droppedAndBack: after((s) => [...s.room.disconnect("d"), ...enter(s.room, "d2", dan)]),
      anotherConnection: after((s) => enter(s.room, "d2", dan)),
      someoneElse: after((s) => s.room.handle("d", join(reader2))),
    }).toEqual({
      left: [
        ["all", "list", ["host"]],
        ["all", cleared],
      ],
      dropped: [
        ["all", "list", ["host"]],
        ["all", cleared],
      ],
      droppedAndBack: [
        ["all", "list", ["host"]],
        ["all", cleared],
        ["all", "list", ["host", "dan"]],
      ],
      anotherConnection: [
        ["all", "list", ["host", "dan"]],
        ["all", cleared],
      ],
      someoneElse: [
        ["all", "list", ["host", "reader2"]],
        ["all", cleared],
      ],
    });
    // Nothing extra for a member who had none.
    expect(told(withSelection(null).room.disconnect("d"))).toEqual([["all", "list", ["host"]]]);
  });

  // @ac 112/AC-006
  it("clears every selection when a session ends, and has none in the next one in the same room", () => {
    const ended = (end: (s: ReturnType<typeof withSelection>) => Outgoing[]) => {
      const s = withSelection();
      const out = bodies(end(s));
      // The host starts a new session while Dan's connection is still there.
      return { out, isEnded: s.room.snapshot().ended, next: told(enter(s.room, "h2", host)) };
    };
    const expected = {
      // Before the room's state: a client that hears the session ended listens no more.
      out: [cleared, expect.objectContaining({ type: "room", ended: true })],
      isEnded: true,
      next: [["all", "list", expect.arrayContaining(["host", "dan"])]],
    };
    expect(ended((s) => s.room.handle("h", ctl({ type: "end" })))).toEqual(expected);
    expect(
      ended((s) => {
        s.room.disconnect("h");
        s.advance(120_000);
        return s.room.tick();
      }),
    ).toEqual(expected);
  });

  // @ac 112/AC-008
  it("relays a selection of 10 segments in two languages, and only the fields the protocol knows", () => {
    const full = Array.from({ length: 10 }, (_, i) =>
      ["he", "en"].map((lang) => ({ ...words, ref: `Genesis 12:${i + 1}`, lang })),
    );
    const sel = full.flat();
    expect(sel).toHaveLength(20);
    expect(bodies(withSelection(sel).out)).toEqual([{ type: "selected", id: "dan", sel }]);
    const extra = [{ ...words, text: "the selected words", tone: "#ff0000", nested: { a: 1 } }];
    const s = withSelection(extra);
    expect(bodies(s.out)).toEqual([{ type: "selected", id: "dan", sel: [words] }]);
    expect(s.room.snapshot().participants[1]).toEqual({ ...dan, following: null, away: false, sel: [words], conn: "d" });
    // Any language the contract allows, the shortest and longest values, and the last position.
    const edges = [
      { ref: "x".repeat(200), lang: "f", versionKey: "k", start: 0, end: 1 },
      { ref: "Genesis 1:1", lang: "zh-Hant-TW-x-abc", versionKey: "Az09.-_".padEnd(64, "k"), start: 99_999, end: 100_000 },
    ];
    expect(bodies(withSelection(edges).out)).toEqual([{ type: "selected", id: "dan", sel: edges }]);
  });

  // @ac 112/AC-008
  it("drops a selection that fails a check, clears the member's earlier one, and applies the rest of the status", () => {
    const many = (n: number, part: (i: number) => object) => Array.from({ length: n }, (_, i) => ({ ...words, ...part(i) }));
    const bad: Record<string, unknown> = {
      "11 segments": many(11, (i) => ({ ref: `Genesis 12:${i + 1}` })),
      "21 parts": many(21, (i) => ({ ref: `Genesis 12:${(i % 10) + 1}`, lang: `l${i}` })),
      "the same ref and language twice": [words, { ...words, start: 20, end: 22 }],
      "no parts": [],
      "not a list": words,
      "a string": "Genesis 12:3",
      "a number": 0,
      false: false,
      "a part that is not an object": [words, null],
      "a ref that is an address": [{ ...words, ref: "//elsewhere.example" }],
      "a ref over 200 characters": [{ ...words, ref: "x".repeat(201) }],
      "a ref with a control character": [{ ...words, ref: "Genesis 12:3\u0000" }],
      "a ref with half a character": [{ ...words, ref: "Genesis \ud800" }],
      "no ref": [{ ...words, ref: undefined }],
      "an empty language": [{ ...words, lang: "" }],
      "a language of 17 characters": [{ ...words, lang: "a".repeat(17) }],
      "a language with a space": [{ ...words, lang: "he il" }],
      "a language that is not a string": [{ ...words, lang: ["he"] }],
      "an empty version key": [{ ...words, versionKey: "" }],
      "a version key over 64 characters": [{ ...words, versionKey: "k".repeat(65) }],
      "a version key with words in it": [{ ...words, versionKey: "the selected words" }],
      "a version key ending in a new line": [{ ...words, versionKey: "k\n" }],
      "a version key that is not a string": [{ ...words, versionKey: 7 }],
      "a negative start": [{ ...words, start: -1 }],
      "a start that is not whole": [{ ...words, start: 1.5 }],
      "a start that is a string": [{ ...words, start: "4" }],
      "an empty range": [{ ...words, start: 17 }],
      "an end before the start": [{ ...words, end: 3 }],
      "an end past the limit": [{ ...words, end: 100_001 }],
      "no end": [{ ...words, end: undefined }],
      "one bad part among good ones": [words, { ...words, ref: "Genesis 12:4", end: null }],
    };
    const at = { ref: "Genesis 12:9" };
    const answers = Object.fromEntries(
      Object.entries(bad).map(([name, sel]) => [name, bodies(withSelection().room.handle("d", presence({ at, sel })))]),
    );
    const expected = [{ type: "moved", id: "dan", at }, cleared];
    expect(answers).toEqual(Object.fromEntries(Object.keys(bad).map((name) => [name, expected])));
  });

  // @ac 112/AC-008
  it("sends the largest selection the rules allow in a frame a client accepts", () => {
    const s = setup();
    // The longest id, and refs of the characters that take the most bytes for their length.
    const id = "\u20ac".repeat(128);
    const largest = Array.from({ length: 20 }, (_, i) => ({
      ref: String(i % 10).padEnd(200, "\u20ac"),
      lang: `language-${String(i).padStart(7, "0")}`,
      versionKey: "k".repeat(64),
      start: 99_998,
      end: 99_999,
    }));
    enter(s.room, "c", { id, isHost: false, canLead: false });
    const out = s.room.handle("c", presence({ sel: largest }));
    expect(bodies(out)).toEqual([{ type: "selected", id, sel: largest }]);
    expect(new TextEncoder().encode(JSON.stringify(out[0]?.envelope)).length).toBeLessThanOrEqual(16_384);
  });

  // @ac 112/AC-006
  it("ends the selection held for a status over the rate limit that no longer has it, and ignores the rest of that status", () => {
    const over = (fields: object) => {
      const s = setup({ limits: { controlMessagesPerSecond: 2 } });
      enter(s.room, "d", dan);
      const accepted = bodies(s.room.handle("d", presence({ sel: [words] })));
      const first = s.room.handle("d", presence({ at: { ref: "Genesis 12:9" }, following: "host", away: true, ...fields }));
      const again = s.room.handle("d", presence({ sel: [{ ...words, ref: "Genesis 12:8" }] }));
      return { accepted, first, again: bodies(again), held: s.room.snapshot().participants };
    };
    const accepted = [{ type: "selected", id: "dan", sel: [words] }];
    const member = { ...dan, following: null, away: false, conn: "d" };
    const ended = {
      accepted,
      first: [{ to: "all", envelope: { ch: "presence", t: 1_000, body: cleared } }],
      again: [], // nothing is held now, so nothing more is sent, however many come
      held: [member],
    };
    expect(over({ sel: null })).toEqual(ended);
    expect(over({ sel: "not a selection" })).toEqual(ended);
    expect(over({ sel: [{ ...words, start: 5 }] })).toEqual(ended);
    // The same selection, or none mentioned: dropped, as any status over the limit.
    const dropped = { accepted, first: [], again: [cleared], held: [member] };
    expect(over({ sel: [{ ...words }] })).toEqual(dropped);
    expect(over({})).toEqual(dropped);
  });

  it("drops a message over 16 KB before reading it, so it clears nothing", () => {
    const s = withSelection();
    const large = JSON.stringify({ ...presence({ sel: null }), pad: "x".repeat(16_384) });
    expect(s.room.handle("d", large)).toEqual([]);
    expect(s.room.snapshot().participants[1]?.sel).toEqual([words]);
  });

  it("never puts a selection in a member's stream, which is all a recording takes", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "d", dan);
    s.room.handle("h", keyframe(0, 0, snap("/Genesis.12")));
    const out = [
      ...s.room.handle("h", presence({ sel: [words] })),
      ...s.room.handle("d", { ch: "state", body: { type: "resync", of: "host" } }),
    ];
    expect(out.map((o) => o.envelope.ch)).toEqual(["presence", "state"]);
    expect(out[1]?.envelope.body).toEqual({ type: "keyframe", seq: 0, t: 0, snapshot: snap("/Genesis.12") });
    expect(JSON.stringify(s.room.snapshot().streams)).not.toContain(words.versionKey);
  });
});

describe("end", () => {
  it("is host-only; broadcasts ended, then refuses control and drops everything else", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "s", reader2);
    expect(refusedOf(s.room.handle("s", ctl({ type: "end" })))[0]?.reason).toBe("host only");
    const out = s.room.handle("h", ctl({ type: "end" }));
    expect(roomMsgs(out)[0]).toMatchObject({ to: "all", envelope: { body: { ended: true } } });
    expect(refusedOf(s.room.handle("h", ctl({ type: "spotlight", to: "reader2" })))[0]?.reason).toBe("ended");
    expect(s.room.handle("h", keyframe(0, 0, snap("/a")))).toEqual([]);
    expect(s.room.handle("s", { ch: "presence", body: { type: "status", following: null, away: false } })).toEqual([]);
    expect(s.room.tick()).toEqual([]);
    // A late joiner is told the room ended, and is not registered.
    const late = enter(s.room, "d", dan);
    expect(late).toHaveLength(1);
    expect(late[0]).toMatchObject({ to: "d", envelope: { body: { type: "room", ended: true } } });
  });
});

describe("envelope stamping and recipients", () => {
  it("numbers control messages it sends", () => {
    const s = setup();
    const out = enter(s.room, "h", host);
    const seqs = out.filter((o) => o.envelope.ch === "control").map((o) => o.envelope.seq);
    expect(seqs).toEqual([1, 2]);
    expect(s.room.handle("h", ctl({ type: "mode", mode: "open" }))[0]?.envelope.seq).toBe(3);
  });

  it("resolves recipients to joined connections", () => {
    const s = setup();
    enter(s.room, "h", host);
    enter(s.room, "s", reader2);
    s.room.connect("lurker");
    expect(s.room.recipients("all")).toEqual(["h", "s"]);
    expect(s.room.recipients({ except: "h" })).toEqual(["s"]);
    expect(s.room.recipients("lurker")).toEqual(["lurker"]);
    expect(s.room.recipients("gone")).toEqual([]);
  });
});

describe("spec 050: a session ends, and starts again", () => {
  // @feature SESS-075 Close, Finish and Leave, and the closed room
  // @ac 050/AC-004
  it("keeps an ended room ended for a member, and starts a new session when a host comes in", () => {
    const { room } = setup();
    enter(room, "c1", host);
    enter(room, "c2", dan);
    room.handle("c1", ctl({ type: "end" }));
    expect(room.snapshot().ended).toBe(true);
    room.disconnect("c1");
    room.disconnect("c2");

    // A member first: still closed.
    const member = enter(room, "c3", dan);
    expect(roomMsgs(member)[0]?.envelope.body).toMatchObject({ ended: true });
    expect(room.snapshot().participants).toEqual([]);

    // The host: a new session, with the spotlight and a new term.
    const termBefore = room.snapshot().term;
    const back = enter(room, "c4", host);
    expect(room.snapshot()).toMatchObject({ ended: false, spotlight: "host" });
    expect(room.snapshot().term).toBeGreaterThan(termBefore);
    expect(roomMsgs(back).map((m) => m.envelope.body)).toContainEqual(
      expect.objectContaining({ ended: false, spotlight: "host" }),
    );
  });

  // @feature SESS-075 Close, Finish and Leave, and the closed room
  // @ac 050/AC-005
  it("ends a live session 2 minutes after its last host left, unless a host comes back first", () => {
    const quick = setup();
    enter(quick.room, "c1", host);
    enter(quick.room, "c2", dan);
    quick.room.disconnect("c1");
    quick.advance(60_000);
    expect(quick.room.tick()).toEqual(expect.any(Array));
    expect(quick.room.snapshot().ended).toBe(false);
    enter(quick.room, "c3", host); // back within 2 minutes
    quick.advance(120_000);
    quick.room.tick();
    expect(quick.room.snapshot().ended).toBe(false);

    const gone = setup();
    enter(gone.room, "c1", host);
    enter(gone.room, "c2", dan);
    gone.room.disconnect("c1");
    gone.advance(119_000);
    gone.room.tick();
    expect(gone.room.snapshot().ended).toBe(false);
    gone.advance(1_000);
    const out = gone.room.tick();
    expect(gone.room.snapshot().ended).toBe(true);
    expect(roomMsgs(out).map((m) => [m.to, m.envelope.body.type])).toEqual([["all", "room"]]);
  });
});
