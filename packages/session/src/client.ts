/**
 * The room client (docs/READER_STATE_API.md, "Follow me" and "Sessions"): one per open follow session. It publishes this reader's own
 * stream to the room, follows someone else's (the spotlight holder, or a participant the person picked), and lets the person break away
 * and come back — all over one transport carrying the room protocol (./protocol.ts).
 *
 * It is a small observable controller, not React: the follow UI reads getState() through useSyncExternalStore and calls the commands.
 * Everything that decides *who may* (spotlight permission, terms, resync answers) is the room's job; this side only reacts to what the
 * room says — after checking it (./incoming.ts): nothing from the transport is trusted as the shape it claims.
 *
 * Its own stream goes out only while someone needs it — this reader holds the spotlight, or a participant's presence says they follow it —
 * and through ./outgoing.ts, which keeps search and sign-in pages and search words home. A guest who broke away and wandered off is not
 * broadcasting where they went.
 */
import { createStreamReader, createStreamWriter } from "./core/stream";
import type {
  ApplyContext,
  ReaderSnapshot,
  ReaderStateApi,
  RestoreWarning,
  StateTransport,
  StreamMessage,
  StreamReader,
  StreamWriter,
  StreamWriterOptions,
  TransportStatus,
} from "./core/types";
import {
  PROTOCOL_VERSION,
  type AnyEnvelope,
  type ControlMessage,
  type Envelope,
  type LeadershipMode,
  isPlace,
  parseSelection,
  type Participant,
  type ParticipantId,
  type Place,
  type PresenceMessage,
  type Selection,
  type StateChannelMessage,
} from "./protocol";
import { parseRoomEnvelope } from "./incoming";
import { isPrivateUrl, publicView } from "./outgoing";

export type SessionStatus =
  /** Before the transport first opens and the room first describes itself. */
  | "connecting"
  /** Following someone; their moves are applied as they come. */
  | "live"
  /** The person broke away: messages are folded, not applied, until followAgain(). */
  | "paused"
  /** Whoever is followed is away (tab hidden) or not in the room; the reader stays put. */
  | "leader-away"
  /** Nobody holds the spotlight and nobody was picked. */
  | "no-leader"
  /** The transport dropped after having been open; on reopen the client re-joins and resyncs. */
  | "reconnecting"
  /** The room ended or stop() was called. Terminal. */
  | "ended"
  /** This person holds the spotlight (and has not picked someone to follow). */
  | "leading";

export interface RoomState {
  spotlight: ParticipantId | null;
  term: number;
  mode: LeadershipMode;
  hands: ParticipantId[];
  ended: boolean;
}

/** `at` (spec 067): where they are reading, present only while they have a place. */
export type PresentParticipant = Participant & { following: ParticipantId | null; away: boolean; at?: Place };

export interface SessionState {
  status: SessionStatus;
  room: RoomState;
  participants: PresentParticipant[];
  /**
   * Spec 112: what the other members have selected, by member; only members in `participants`, and never this one. The map, and
   * each member's selection in it, is the same object while it is unchanged. Empty without the `selection` option.
   */
  selections: ReadonlyMap<ParticipantId, Selection>;
  /** Whose stream is being followed now (picked, else the spotlight holder); null when nobody (or self leads). */
  following: ParticipantId | null;
  /** The participant the person picked with follow(id); null means "follow the spotlight". */
  chosen: ParticipantId | null;
  self: Participant;
  /** Warnings from the last apply (e.g. 102: the follower cannot see what the leader opened). */
  warnings: RestoreWarning[];
  /** The last control message the room refused. */
  refused: { of: string; reason: string } | null;
}

export interface SessionClient {
  getState(): SessionState;
  subscribe(cb: () => void): () => void;
  /** Follow a participant; null follows the spotlight holder again. Goes live at once. */
  follow(participantId: ParticipantId | null): void;
  /** After breaking away: apply the held state at once (no round trip) and continue applying. */
  followAgain(): void;
  /** Ask the room to move the spotlight (it checks permission). */
  spotlight(to: ParticipantId | null): void;
  raiseHand(): void;
  setMode(mode: LeadershipMode): void;
  /** Ask the room to end the session for everyone (host). */
  end(): void;
  /** Leave: tell the room, close the transport. The reader stays where it is. */
  stop(): void;
  /** Re-evaluate what depends on outside state (`canPublish`) and notify (local change in social's copy). */
  refresh(): void;
  /** Stop applying the followed stream, as a clear move away would (spec 067: before going to someone's place). No-op unless following. */
  breakAway(): void;
}

export interface StreamFactories {
  createStreamWriter(api: ReaderStateApi, opts?: StreamWriterOptions): StreamWriter;
  createStreamReader(api: ReaderStateApi, ctx: ApplyContext): StreamReader;
}

/** What this reader has selected (spec 112): `subscribe` fires when `get()` may answer differently. */
export interface SelectionSource {
  get(): Selection | null;
  subscribe(cb: () => void): () => void;
}

export interface SessionClientOptions {
  api: ReaderStateApi;
  transport: StateTransport<AnyEnvelope>;
  self: Participant;
  /** Injected clock for the stream writer (ms). */
  now?: () => number;
  /** Sent in `hello` ("sefaria-reader@<version>"). */
  clientName?: string;
  /** Stream writer/reader factories; default: the core's. Tests may substitute. */
  streams?: StreamFactories;
  /**
   * May this client publish its own stream now? Default: always. Social's surface publishes only while the viewer is in the
   * room's reader context; call `refresh()` when the answer changes (local change in social's copy).
   */
  canPublish?: () => boolean;
  /**
   * Has this reader clearly moved away from the place of the person it follows (spec 048)? With it, input alone never breaks
   * away: input starts a settle timer (`settleMs`, reset by more input or a local change), and when the reader is still the
   * client compares its own snapshot with the followed stream's (`mine`, `theirs`) and breaks away only on `true`. Without it,
   * any input breaks away at once.
   */
  drifted?: (mine: ReaderSnapshot, theirs: ReaderSnapshot) => boolean;
  /** How long the reader must be still after input before `drifted` is asked (ms). Default 400. */
  settleMs?: number;
  /**
   * Spec 067 (local change in social's copy): this reader's place, from its public snapshot — a segment ref, or null for none.
   * With it, every presence status carries `at`: the place once the reader has been still for `placeQuietMs`, and none while it
   * follows someone, while `canPublish` says no, or on a private page. Without it, statuses carry no `at`.
   */
  place?: (snapshot: ReaderSnapshot) => string | null;
  /** How long the reader must be still before a new place is sent (ms). Default 500. */
  placeQuietMs?: number;
  /**
   * Spec 112 (local change in social's copy): what this reader has selected. With it, a selection made while `canPublish` holds,
   * off a private page, is sent as `sel` once it has been still for 300 ms, and its end at once; and the others' are kept in
   * `selections`. Without it (null), no status carries `sel` and what the others select is ignored.
   */
  selection?: SelectionSource | null;
  /** Errors worth knowing about (`room_message_invalid`: a presence message from the room failed its checks), each name once. */
  report?: (name: string) => void;
}

/** Follow streams scroll at most 10 times a second (READER_STATE_API.md, "Streams"). */
const FOLLOW_SCROLL_SAMPLE_MS = 100;
const FOLLOW_APPLY: ApplyContext = { origin: "follow", persist: false };
/** Spec 048 AC-002: the reader is "still" this long after the last input or local change. */
const SETTLE_MS = 400;
/** Spec 048 AC-008: moves taken from a followed stream are passed on at most this often (trailing edge). */
const PASS_ON_MS = 150;
/** Spec 067 AC-001: a place is sent once the reader has been still this long. */
const PLACE_QUIET_MS = 500;
/** Spec 112 AC-002: a selection is sent once it has been still this long. */
const SELECTION_QUIET_MS = 300;
/** Spec 112: how long to wait for the room to say it holds a selection, past its one-second rate window; and how often to ask. */
const SELECTION_ECHO_MS = 1_200;
const SELECTION_RESENDS = 3;

const INITIAL_ROOM: RoomState = { spotlight: null, term: 0, mode: "presenter", hands: [], ended: false };

export function createSessionClient(opts: SessionClientOptions): SessionClient {
  const { api, transport, self } = opts;
  const streams: StreamFactories = opts.streams ?? { createStreamWriter, createStreamReader };
  const clientName = opts.clientName ?? "sefaria-reader";
  /** What the writer reads: the API with private pages and search words filtered out. */
  const outgoing = publicView(api);

  let room: RoomState = INITIAL_ROOM;
  /** Have we heard the room describe itself since the transport (re)opened? Until then the status stays connecting/reconnecting. */
  let roomKnown = false;
  let participants: PresentParticipant[] = [];
  let participantsKnown = false;
  let chosen: ParticipantId | null = null;
  /** Broke away from following. Survives a spotlight change (a new leader does not drag back someone who wandered off). */
  let paused = false;
  let wasOpen = false;
  let ended = false;
  let away = typeof document !== "undefined" && document.visibilityState === "hidden";
  let warnings: RestoreWarning[] = [];
  let refused: SessionState["refused"] = null;

  let writer: StreamWriter | null = null;
  /** The stream reader for `readerOf`; replaced whenever the target changes, so one stream never folds onto another's state. */
  let reader: StreamReader | null = null;
  let readerOf: ParticipantId | null = null;
  let offGap: (() => void) | null = null;
  let lastPresence: string | null = null;
  /** Spec 048: the settle timer after input, and the local-change subscription that resets it while it runs. */
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let offSettleChanges: (() => void) | null = null;
  /** Spec 048 AC-008: the pending pass-on of a followed move, and the last snapshot passed on (the loop guard). */
  let passOnTimer: ReturnType<typeof setTimeout> | null = null;
  let lastPassedOn: string | null = null;
  /** Spec 067: the place last settled on (sent with presence), and the timer that settles the next one. */
  let settledPlace: Place | null = null;
  let placeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Spec 112: this reader's selection as last settled on (what the room should hold), and the timer that settles the next one. */
  let settledSelection: Selection | null = null;
  let selectionTimer: ReturnType<typeof setTimeout> | null = null;
  /** Spec 112, as JSON: the selection last sent on this connection, and the one the room last said it holds for this member. */
  let sentSelection = "null";
  let roomSelection = "null";
  let echoTimer: ReturnType<typeof setTimeout> | null = null;
  let selections: SessionState["selections"] = new Map();
  const reported = new Set<string>();

  const listeners = new Set<() => void>();
  let state: SessionState = buildState();

  // ── Derived state ──────────────────────────────────────────────────────────────────────────────────────────

  /** Whom to follow: the person's pick, else the spotlight holder — never self. */
  function target(): ParticipantId | null {
    const t = chosen ?? room.spotlight;
    return t === self.id ? null : t;
  }

  function isLeading(): boolean {
    return chosen === null && room.spotlight === self.id;
  }

  function targetAway(t: ParticipantId): boolean {
    if (!participantsKnown) return false;
    const p = participants.find((x) => x.id === t);
    return !p || p.away;
  }

  function computeStatus(): SessionStatus {
    if (ended) return "ended";
    if (transport.status !== "open") return wasOpen ? "reconnecting" : "connecting";
    if (!roomKnown) return wasOpen && room !== INITIAL_ROOM ? "reconnecting" : "connecting";
    if (isLeading()) return "leading";
    const t = target();
    if (t === null) return "no-leader";
    if (paused) return "paused";
    if (targetAway(t)) return "leader-away";
    return "live";
  }

  function buildState(): SessionState {
    return {
      status: computeStatus(),
      room,
      participants,
      selections,
      following: target(),
      chosen,
      self,
      warnings,
      refused,
    };
  }

  /** Rebuild the snapshot (a new object only when something changed, for useSyncExternalStore), sync presence, notify. */
  function update(): void {
    const next = buildState();
    const changed =
      next.status !== state.status ||
      next.room !== state.room ||
      next.participants !== state.participants ||
      next.selections !== state.selections ||
      next.following !== state.following ||
      next.chosen !== state.chosen ||
      next.warnings !== state.warnings ||
      next.refused !== state.refused;
    if (changed) state = next;
    syncWriter();
    syncPresence();
    if (changed) for (const cb of [...listeners]) cb();
  }

  // ── Sending ────────────────────────────────────────────────────────────────────────────────────────────────

  function send(env: AnyEnvelope): void {
    // A transport that is not open may throw or silently drop; either way the message is stale by reopen, when we re-join and resync.
    if (ended && env.body.type !== "leave") return;
    if (transport.status !== "open") return;
    try {
      transport.send(env);
    } catch {
      /* the reconnect path recovers */
    }
  }
  const sendControl = (body: ControlMessage) => send({ ch: "control", body });
  const sendState = (body: StateChannelMessage) => send({ ch: "state", body });
  const sendPresence = (body: PresenceMessage) => send({ ch: "presence", body });

  /**
   * Presence says whom I am actually watching: null when leading, paused, or nobody. Sent only when it changes, or `again` when
   * the room seems to have dropped it.
   */
  function syncPresence(again = false): void {
    // Before anything else, also while the connection is down: what may not be said is forgotten, not kept for later.
    if (opts.selection && !maySay()) {
      settledSelection = null;
      cancelSelectionTimer();
    }
    if (ended || transport.status !== "open" || !roomKnown) return;
    const following = state.status === "live" || state.status === "leader-away" ? target() : null;
    // Spec 067: no place of my own while I follow someone, nor whenever the place itself says none (checked now, not after the quiet).
    const now = currentPlace();
    // The settled place is only as good as the last move of this reader's own. Having none now forgets it (coming back from a
    // private page waits for the quiet again), and with no move pending it is where the reader is: a follower who was taken
    // somewhere and then stops following says where they are, not where they were before they followed.
    if (now === null) settledPlace = null;
    else if (following === null && !placeTimer) settledPlace = now;
    const at = !opts.place ? undefined : following !== null || now === null ? null : settledPlace;
    const sel = JSON.stringify(settledSelection);
    const key = JSON.stringify([following, away, at, sel]);
    if (key === lastPresence && !again) return;
    lastPresence = key;
    const reselected = sel !== sentSelection;
    sentSelection = sel;
    sendPresence({
      type: "status",
      following,
      away,
      ...(at !== undefined ? { at } : {}),
      ...(reselected || again ? { sel: settledSelection } : {}),
    });
    if (reselected) expectEcho(SELECTION_RESENDS);
  }

  /** May this reader's place and selection be said now? Not while social keeps it out of the room's reader, nor on a private page. */
  function maySay(): boolean {
    return !ended && (!opts.canPublish || opts.canPublish()) && !isPrivateUrl(api.getSnapshot().url);
  }

  // ── Own selection (spec 112) ──────────────────────────────────────────────────────────────────────────────

  function cancelSelectionTimer(): void {
    if (selectionTimer) clearTimeout(selectionTimer);
    selectionTimer = null;
  }

  /** What is selected now, checked as the room will check it, if it may be said. */
  function currentSelection(): Selection | null {
    return opts.selection && maySay() ? parseSelection(opts.selection.get()) : null;
  }

  /**
   * The selection changed. Only this ever takes a selection up, so one made outside the room's reader stays unsaid when the
   * reader comes in (AC-007). A new one waits until it is still; none, or one the room would refuse, goes at once.
   */
  function onSelection(): void {
    if (ended) return;
    cancelSelectionTimer();
    const now = currentSelection();
    if (now === null) settledSelection = null;
    else if (JSON.stringify(now) !== JSON.stringify(settledSelection))
      selectionTimer = setTimeout(() => {
        selectionTimer = null;
        settledSelection = currentSelection();
        syncPresence();
      }, SELECTION_QUIET_MS);
    syncPresence();
  }

  /**
   * The room says back what it holds, to the sender too. Over its rate limit it loses a new selection, and says nothing if it held
   * none: when its last word is not what was sent, the whole status goes again, a few times (an old relay never answers).
   */
  function expectEcho(resends: number): void {
    if (echoTimer) clearTimeout(echoTimer);
    echoTimer = null;
    if (settledSelection === null || resends === 0) return;
    echoTimer = setTimeout(() => {
      if (roomSelection === sentSelection) return;
      // Being replaced: not sent again, but asked about later, should the member change back to it.
      if (selectionTimer) return expectEcho(resends);
      syncPresence(true);
      expectEcho(resends - 1);
    }, SELECTION_ECHO_MS);
  }

  // ── The others' selections (spec 112) ─────────────────────────────────────────────────────────────────────

  function onSelected(id: ParticipantId, sel: Selection | null): void {
    if (!opts.selection) return;
    if (id === self.id) {
      roomSelection = JSON.stringify(sel);
      return;
    }
    // Someone not in the list has no name to show it under. The room sends the list first, so this loses none.
    if (sel && !participants.some((p) => p.id === id)) return;
    if (JSON.stringify(sel) === JSON.stringify(selections.get(id) ?? null)) return;
    const next = new Map(selections);
    if (sel) next.set(id, sel);
    else next.delete(id);
    selections = next;
    update();
  }

  /** Keep the selections of these members only; the same map when that is all of them. */
  function keepSelections(keep: (id: ParticipantId) => boolean): void {
    const kept = [...selections].filter(([id]) => keep(id));
    if (kept.length < selections.size) selections = new Map(kept);
  }

  // ── Own place (spec 067) ──────────────────────────────────────────────────────────────────────────────────

  /** Where this reader is now, if it may say: none on a private page or while social keeps it out of the room's reader. */
  function currentPlace(): Place | null {
    if (!opts.place || !maySay()) return null;
    let ref: string | null = null;
    try {
      ref = opts.place(outgoing.getSnapshot());
    } catch {
      ref = null;
    }
    const at = { ref: ref ?? "" };
    return isPlace(at) ? at : null;
  }

  /** The reader moved: settle on the new place after a quiet spell (a scroll sends one message, not one per segment). */
  function onOwnChange(): void {
    if (ended) return;
    if (placeTimer) clearTimeout(placeTimer);
    placeTimer = setTimeout(() => {
      placeTimer = null;
      settledPlace = currentPlace();
      syncPresence();
    }, opts.placeQuietMs ?? PLACE_QUIET_MS);
    // Leaving for a private page (or for nothing) says so at once: the quiet spell is for places, not for their absence.
    syncPresence();
  }

  function reportOnce(name: string): void {
    if (reported.has(name)) return;
    reported.add(name);
    try {
      opts.report?.(name);
    } catch {
      /* reporting never breaks the session */
    }
  }

  // ── Own stream ─────────────────────────────────────────────────────────────────────────────────────────────

  /** Does anyone need this reader's stream? The spotlight holder always publishes (late joiners land on its keyframe); others when followed. */
  function shouldPublish(): boolean {
    if (ended) return false;
    if (opts.canPublish && !opts.canPublish()) return false;
    if (room.spotlight === self.id) return true;
    return participants.some((p) => p.id !== self.id && p.following === self.id);
  }

  /** Start the writer when someone needs the stream (starting sends a keyframe), stop it when nobody does. */
  function syncWriter(): void {
    if (shouldPublish()) startWriter();
    else if (writer) {
      writer.stop();
      writer = null;
    }
  }

  function startWriter(): void {
    if (writer) return;
    writer = streams.createStreamWriter(outgoing, {
      filter: { scope: "moment" },
      sampleMs: { "sefaria.scroll": FOLLOW_SCROLL_SAMPLE_MS },
      ...(opts.now ? { now: opts.now } : {}),
    });
    writer.start((msg: StreamMessage) => sendState(msg));
  }

  function join(): void {
    sendControl({ type: "join", participant: self });
    const slices = Object.entries(api.getSnapshot().slices).map(([id, s]) => ({ id, v: s.v }));
    sendState({ type: "hello", protocol: PROTOCOL_VERSION, slices, client: clientName });
    // A writer that survived a reconnect refreshes the room's copy; otherwise update() starts one once the room says it is needed.
    writer?.keyframe();
  }

  // ── Following ──────────────────────────────────────────────────────────────────────────────────────────────

  function dropReader(): void {
    offGap?.();
    offGap = null;
    reader = null;
    readerOf = null;
  }

  /** Point a fresh reader at `t` (or none) and ask the room for its keyframe; the keyframe applies on arrival unless paused. */
  function retarget(): void {
    const t = isLeading() ? null : target();
    if (t === readerOf && reader) return;
    dropReader();
    if (t === null) return;
    reader = streams.createStreamReader(api, FOLLOW_APPLY);
    readerOf = t;
    if (paused) reader.pause();
    offGap = reader.onGap(() => {
      if (readerOf) sendState({ type: "resync", of: readerOf });
    });
    sendState({ type: "resync", of: t });
  }

  function track(p: Promise<{ warnings: RestoreWarning[] } | undefined>): void {
    p.then(
      (res) => {
        if (!res || ended) return;
        warnings = res.warnings;
        update();
        passOn();
      },
      () => {
        /* applySnapshot never throws by contract; a broken reader must not take the session down */
      },
    );
  }

  function onStateMessage(env: Envelope<"state">): void {
    const body = env.body;
    if (body.type === "hello") return;
    if (body.type === "resync") {
      // The room answers resyncs from what it holds; one relayed to us means it has nothing fresh of ours.
      if (body.of === self.id) writer?.keyframe();
      return;
    }
    if (!reader || !env.from || env.from !== readerOf) return;
    // Spec 048 AC-008: while the leader follows this person, the leader's stream is this person's own place echoed back.
    if (env.from === room.spotlight && participants.find((p) => p.id === env.from)?.following === self.id) return;
    // A lagging message from an earlier spotlight term must not pull followers back to the previous leader.
    if (chosen === null && env.term !== undefined && env.term < room.term) return;
    track(reader.push(body));
  }

  function onControl(body: ControlMessage): void {
    if (body.type === "room") {
      const prevSpotlight = room.spotlight;
      room = { spotlight: body.spotlight, term: body.term, mode: body.mode, hands: body.hands, ended: body.ended };
      roomKnown = true;
      if (body.ended) {
        finish(false);
        return;
      }
      // Just took the spotlight: refresh the room's copy of our state, so followers land where we are, not on an old keyframe.
      if (body.spotlight === self.id && prevSpotlight !== self.id) writer?.keyframe();
      retarget();
      update();
    } else if (body.type === "refused") {
      refused = { of: body.of, reason: body.reason };
      update();
    }
  }

  function onPresence(body: PresenceMessage): void {
    if (body.type === "moved") {
      // Spec 067: only one member's place changed; a new array, so the list re-renders.
      if (!participants.some((p) => p.id === body.id)) return;
      participants = participants.map((p) => {
        if (p.id !== body.id) return p;
        const { at: _old, ...rest } = p;
        return body.at ? { ...rest, at: body.at } : rest;
      });
      update();
      return;
    }
    if (body.type === "selected") return onSelected(body.id, body.sel);
    if (body.type !== "participants") return;
    participants = body.participants;
    participantsKnown = true;
    keepSelections((id) => participants.some((p) => p.id === id));
    update();
  }

  function onMessage(raw: AnyEnvelope): void {
    if (ended) return;
    const env = parseRoomEnvelope(raw, (type) => {
      // Spec 112 AC-009: without a source, selections are ignored, good or bad.
      if (type !== "selected" || opts.selection) reportOnce("room_message_invalid");
    });
    if (!env) return;
    if (env.ch === "state") onStateMessage(env);
    else if (env.ch === "control") onControl(env.body);
    else if (env.ch === "presence") onPresence(env.body);
  }

  function onStatus(status: TransportStatus): void {
    if (ended) return;
    // Spec 112: a selection lasts no longer than the connection it came on, the others' and this reader's own.
    keepSelections(() => false);
    sentSelection = roomSelection = "null";
    expectEcho(0);
    if (status === "open") {
      const reopening = wasOpen;
      wasOpen = true;
      roomKnown = false;
      lastPresence = null;
      if (selectionTimer) settledSelection = null; // being replaced: the next one is sent when it is still
      settledPlace = currentPlace(); // a (re)join says where this reader is at once
      join();
      // On reopen, the reader may have missed messages: ask for a fresh keyframe of whoever we follow.
      if (reopening && readerOf) sendState({ type: "resync", of: readerOf });
    } else {
      roomKnown = false;
    }
    update();
  }

  /**
   * This reader just took a move from the stream it follows. If anyone needs this reader's own stream (it holds the spotlight,
   * or someone follows it), send them where it is now: an applied change is never reported as the person's own, so without
   * this the leader's followers would stay behind when the leader follows someone (spec 048 AC-008). Trailing, and never the
   * same snapshot twice, so two people who follow each other stop after one exchange.
   */
  function passOn(): void {
    if (ended || !writer || passOnTimer) return;
    // Only someone other than the person this reader follows needs it: they already have their own place.
    if (!participants.some((p) => p.id !== self.id && p.id !== readerOf && p.following === self.id)) return;
    passOnTimer = setTimeout(() => {
      passOnTimer = null;
      if (ended || !writer || isLeading()) return;
      const key = JSON.stringify(outgoing.getSnapshot());
      if (key === lastPassedOn) return;
      lastPassedOn = key;
      writer.keyframe();
    }, PASS_ON_MS);
  }

  // ── Breaking away ──────────────────────────────────────────────────────────────────────────────────────────

  function breakAway(): void {
    if (ended || paused || !reader || state.status === "leading") return;
    cancelSettle();
    paused = true;
    reader.pause();
    update();
  }

  function cancelSettle(): void {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = null;
    offSettleChanges?.();
    offSettleChanges = null;
  }

  function armSettle(): void {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(onSettled, opts.settleMs ?? SETTLE_MS);
  }

  /** The person's input (spec 048 AC-001): with `drifted`, wait until the reader is still, then compare places. */
  function onInput(): void {
    lastPassedOn = null; // the person acts: whatever they reach next is new to those who follow them
    if (!opts.drifted) return breakAway();
    if (ended || paused || !reader || state.status === "leading") return;
    // A local change while the timer runs (the scroll the input started) pushes the comparison back; a new address is a
    // finished move (a link, Back), compared at once.
    offSettleChanges ??= api.subscribe((change) => {
      if (!settleTimer) return;
      if (change.url !== undefined) {
        clearTimeout(settleTimer);
        onSettled();
      } else armSettle();
    });
    armSettle();
  }

  function onSettled(): void {
    settleTimer = null;
    offSettleChanges?.();
    offSettleChanges = null;
    if (ended || paused || !reader) return;
    const theirs = reader.current();
    if (!theirs) return;
    let away = false;
    try {
      away = opts.drifted!(api.getSnapshot(), theirs);
    } catch {
      away = false; // a comparator that cannot tell keeps the person following
    }
    if (away) breakAway();
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────────────────────────────────────

  function onVisibility(): void {
    away = document.visibilityState === "hidden";
    update();
  }

  const offs: (() => void)[] = [];
  offs.push(transport.onMessage(onMessage));
  offs.push(transport.onStatus(onStatus));
  // Breaking away starts with the person's input. A local change with no input is the reader settling itself — the text panel
  // reporting its first position after a join, a column restoring its anchor — and must not pause a follower (it did, 1 join in 15).
  // With `drifted` (spec 048), input only starts the comparison; the place decides.
  offs.push(api.onLocalInput(onInput));
  if (opts.place || opts.selection) offs.push(api.subscribe(onOwnChange, { scope: "moment" }));
  if (opts.selection) offs.push(opts.selection.subscribe(onSelection));
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
    offs.push(() => document.removeEventListener("visibilitychange", onVisibility));
  }

  /** Tear down. `leave`: we chose to go (tell the room); otherwise the room ended. */
  function finish(leave: boolean): void {
    if (ended) return;
    if (leave) sendControl({ type: "leave" });
    ended = true;
    cancelSettle();
    if (placeTimer) clearTimeout(placeTimer);
    placeTimer = null;
    cancelSelectionTimer();
    expectEcho(0);
    keepSelections(() => false);
    if (passOnTimer) clearTimeout(passOnTimer);
    passOnTimer = null;
    writer?.stop();
    writer = null;
    dropReader();
    for (const off of offs.splice(0)) off();
    try {
      transport.close();
    } catch {
      /* already closed */
    }
    state = buildState();
    for (const cb of [...listeners]) cb();
  }

  if (transport.status === "open") onStatus("open");

  return {
    getState: () => state,
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    follow(participantId) {
      if (ended) return;
      chosen = participantId === self.id ? null : participantId;
      paused = false;
      cancelSettle();
      lastPassedOn = null;
      const before = readerOf;
      retarget();
      // Same stream as before (e.g. picking the spotlight holder explicitly): just resume it.
      if (reader && readerOf === before && reader.paused) track(reader.resume());
      update();
    },
    followAgain() {
      if (ended || !paused) return;
      paused = false;
      cancelSettle();
      lastPassedOn = null;
      if (reader) track(reader.resume());
      update();
    },
    spotlight: (to) => sendControl({ type: "spotlight", to }),
    raiseHand: () => sendControl({ type: "raise-hand" }),
    setMode: (mode) => sendControl({ type: "mode", mode }),
    end: () => sendControl({ type: "end" }),
    stop: () => finish(true),
    refresh: () => {
      if (ended) return;
      settledPlace = currentPlace(); // canPublish may have changed: the place follows it at once
      update();
    },
    breakAway,
  };
}
