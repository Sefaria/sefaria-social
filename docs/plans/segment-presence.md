# Presence on segments: see where everyone in the room is reading

Status: plan (not a spec). Three specs come out of it (section 5). Nothing here is decided until those specs are agreed.

## 1. What the person sees

**In the text.** I am in a room, reading Genesis 11. Dana, in the same room, is on Genesis 12:3. Beside 12:3 in my column
there is a small circle with Dana's picture or initial. When Dana scrolls to 12:7, the circle moves there (a short fade; no motion
with `prefers-reduced-motion`). When Dana leaves the text for search, or leaves the room, the circle goes.

- A circle only appears on a segment that is on my page. If Dana is in Exodus, there is nothing in my Genesis column; the panel
  (below) still says where she is.
- **Followers collapse into whom they follow.** In a shiur, 30 people follow the teacher. Thirty circles on one verse is noise.
  One circle for the leader with a count ("+29"); people reading on their own each get their own circle. This also means a circle
  in the text always marks someone who chose to be there.
- At most three circles on one segment, then "+N". Never more than a handful in view (the circles are decoration; the text stays
  primary): 16px, muted, in the inline-end margin, never over the text and never moving it.
- The leader's circle carries the room's lead marker; someone away (tab hidden) is drawn hollow.
- I never see my own circle.
- Hover or focus: the name and the place ("Dana · Genesis 12:3"). Click: a small popover with the name and **Follow**. A click
  does not follow straight away: following moves my reader, and a mis-click in the margin should not do that.
- Accessible: each circle is a button whose accessible name is the person and the place; colour is never the only signal; the
  circle is outside the selectable text, so copying a verse never copies a name.

**In the room panel** (the presence list, spec 012, and the room window): under each person's name, their place, e.g.
"Genesis 12:3", or "Following Rabbi Cohen", or nothing when they are on a page that is not a text.

- The place is a link: **go there once**, without following. The existing **Follow** button (spec 014) still follows: I jump to
  where they are and keep moving with them. Following someone myself follows the sticky rules of spec 048 as today.
- The Follow button keeps one label; `aria-pressed` says whether I am following.

**What is shared, and when.** Only inside a room I joined, only to that room's members, only a segment ref (no URL, versions,
search words or panels). On a private page (search, sign-in, password, any social page) my place is "none", exactly as the
follow stream already hides those pages (`packages/session/src/outgoing.ts`). Leaving the room stops it.

## 2. Why it needs two new things

1. **The room has to carry everyone's place.** Today presence says who is here, whom each follows, and who is away
   (`PresenceMessage` in `packages/session/src/protocol.ts`). Where a person reads travels only on the state channel, and only to
   the people who follow them (the stream writer sends nothing unless someone needs it). Turning on every stream for everyone, so
   each client can read the anchor out of it, would cost a full snapshot stream per person per watcher. Presence is the right
   channel: one short ref per person.
2. **Social has to be able to draw beside a segment.** Social is a surface; it may not touch the reader's DOM (the same reason R1
   forbids `history`). The contract has nothing for this yet; PLAN.md 4.2 and CONTRACT.md list "decorations in (mark a segment for
   a person)" as planned. This plan designs that member generally, since presence is only the first decoration.

## 3. Architecture

### 3.1 The contract: segment decoration layers (SurfaceHost 1.3)

An optional member, so a 1.2 reader keeps working (no circles; the panel still shows places).

```ts
reader: {
  // …existing members…
  /**
   * Since 1.3. Lets a surface draw small things beside the reader's segments. The reader owns where (a slot it places and sizes)
   * and when (it mounts and unmounts slots as segments come and go); the surface owns what goes inside.
   */
  segments?: {
    layer(id: string, opts: SegmentLayerOptions): SegmentLayer;
  };
}

interface SegmentLayerOptions {
  /** Where beside the segment. One slot for now; others ("inline-start", "below") are later minors. */
  slot: "inline-end";
  /**
   * Called each time a decorated segment is on the page, once per rendering of it (the same ref in two panels is two calls).
   * `el` is an empty element the reader made and placed; render into it and return a cleanup. The reader may call it again
   * for the same ref after a scroll or a panel change; cleanup always runs before `el` is removed.
   */
  mount(el: HTMLElement, ref: string): Unmount;
}

interface SegmentLayer {
  /** The segment refs that carry this layer now. Replaces the previous set; refs the reader does not render are ignored. */
  set(refs: readonly string[]): void;
  /** Removes the layer and every slot it made. */
  dispose(): void;
}
```

Why slots and not data ("here is a list of people, draw them"):

- The user's ask is a general way to put things around segments; a data API needs reader work for every new kind of decoration.
- With slots, the reader still owns everything that matters to it: placement, size, stacking, selection, and which segment
  exists. The surface owns contents, as it already owns its page mount.
- The surface bundle is already trusted code in the page (integrity-hashed, loaded from an allowlisted origin), so handing it an
  element adds no new trust; the untrusted parts are the _data_ (names, refs from other people), which the surface treats as text.

Rules the reader enforces (and the contract states):

- **No layout shift, no re-render.** `Segment` is memoised so a moving focus re-renders nothing; decorations must not break that.
  The slot is filled imperatively, outside React, the way the column already marks the focused segment: the reader keeps a
  registry (layer id → refs) and, when a segment element mounts or a layer's set changes, inserts or removes
  `<span data-decoration="social.presence">` in the segment's margin. Absolutely positioned in the inline-end gutter with a fixed
  budget (e.g. 3 × 16px plus a count), `contain: layout paint`, `overflow: clip`. The surface cannot grow it over the text.
- **Not part of the text.** The slot is `data-no-select`, outside the `<p>` that holds the text, and `Segment`'s activate handler
  ignores clicks inside `[data-decoration]` (today it ignores `a, [data-note]`), so clicking a circle never opens connections.
- **Layer ids** are namespaced like `ctx` (R3): social's start with `social.`. One layer per id; a second `layer()` with the same
  id disposes the first.
- **Matching.** Refs are matched exactly against the segment's `data-ref` (the reader's own English segment ref). No range
  expansion in 1.3.
- **Bounded.** The reader caps refs per layer (say 500) and reports the excess; `set` with junk (non-strings, very long strings) is
  ignored and reported, like a refused `navigate`.

Social side of the contract: `packages/host-contract` gets schemas for what it passes (layer id, refs), the fake host gets an
in-memory `segments` that the harness renders against fake segments with `data-ref`, and an architecture test that no surface
code queries `[data-ref]` or the reader's markup (the only way in is `host.reader.segments`).

### 3.2 The protocol: a place in presence

```ts
// client → room
| { type: "status"; following: ParticipantId | null; away: boolean; at?: Place | null }
// room → clients, on join and full resync
| { type: "participants"; participants: (Participant & { following; away; at: Place | null })[] }
// room → clients, when only someone's place changed (new)
| { type: "moved"; id: ParticipantId; at: Place | null }

type Place = { ref: string }; // a segment ref, ≤ 200 chars, no control characters
```

- `moved` instead of rebroadcasting the whole list: places change far more often than membership, and the full list to every
  member on every scroll is O(n²) in a 200-person shiur.
- `at` is optional on `status` and new on `participants`, so it is additive; an older client ignores it, and the room treats a
  missing `at` as "unchanged". Same protocol version, one more line in `protocol.contract.test.ts`.
- The room (`packages/session/src/room.ts`, run by the relay's Durable Object) validates the place and drops a bad one, keeps it
  per participant, sends `moved` only when it changed, and counts it in the existing control/presence rate limit.
- `incoming.ts` validates every `participants` and `moved` from the room before the client stores them.
- The relay never parses a ref. Nothing on the Django side changes: refs are opaque strings here.

**Where the place comes from.** The session client derives it from the reader's `sefaria.scroll` moment slice (the reading-line
anchor of each panel), read through `publicView`, so a private page yields `null`. That is the same source `place.ts` already uses
for sticky following (spec 048), and it is a segment ref in exactly the form the reader puts in `data-ref`. With several panels,
v1 sends one place: the first panel's anchor (open question 3).

**How often.** On a change of segment only, trailing-debounced (~500ms) so a fast scroll sends one message when it settles, and
always on join and reconnect. A follower sends `at: null`: where they are is where their leader is, and the panel says
"Following X".

### 3.3 The surface

- `app/src/features/presence/places.ts` (pure): from the room's participants, the viewer and the following edges, build
  `Map<segmentRef, Person[]>` with followers folded into their leader, the viewer removed, and each segment capped at three plus a
  count. Unit-tested on its own.
- `app/src/features/presence/SegmentPresence.tsx`: mounted once from the persistent mount while a room is held. It opens the layer
  `social.presence` if `host.reader.segments` exists, calls `set(refs)` when the map's keys change, and keeps a small store of the
  slot elements the reader hands it. It renders all circles from the persistent mount's single React root through portals into
  those elements, so no React root per segment. Updates from the room go through `startTransition`, so a burst of `moved` never
  competes with the reader's scrolling.
- `PresenceList` gains the place line and the "go there" link (`host.reader.commands.go` to that ref, which by spec 048 sets the
  viewer on their own if they were following someone).
- Styles in the surface's CSS, themed through the reader's custom properties; names with `dir="auto"`.
- Everything else (one session per room, holds, reconnect) is unchanged: circles only exist while a room is joined, because the
  layer is opened and disposed with the hold.

## 4. Risks and what guards them

| Risk                                             | Guard                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Decorations re-render or shift the reader's text | Reader: imperative slot, fixed-size gutter; its `e2e/scroll.spec.ts` render counter must stay flat with a layer on |
| Social reaches into the reader's DOM anyway      | Architecture test: no `[data-ref]` / reader selectors in `app/src`                                                 |
| Places leak something private                    | Place comes through `publicView`; ref only; test: on search, `at` is `null`                                        |
| A hostile client sends junk places               | Room validates and caps; client validates again (`incoming.ts`); places are rendered as text only                  |
| Message storm in a big room                      | `moved` deltas, change-only, debounce, existing per-connection limit                                               |
| A 1.2 reader                                     | `segments` absent → no circles; panel still works. Covered by a fake host without the member                       |

## 5. How it gets built (factory order)

1. **Decision record** `docs/decisions/NNNN-segment-decorations.md`: slots, not data; inline-end only; layer ids namespaced.
2. **Spec A, reader (Sefaria-Project `reader-next`), `contract_impact: host-minor`**: SurfaceHost 1.3 `reader.segments`, the
   registry and slot in `Segment`/`TextColumn`, the activate-ignore, caps, tests (render counter, selection excludes the slot).
   Then `contract-sync` re-pins in social (risk-high work order; `pinned/**` is protected), fake host and schemas follow.
3. **Spec B, social, `contract_impact: none`**: the place in presence (protocol, room, client, debounce) and the place line + "go
   there" in the presence list. Ships value on its own and does not wait for the reader.
4. **Spec C, social, depends on A and B**: circles on segments (`places.ts`, `SegmentPresence`, popover, styles), with an e2e on
   the test relay: two personas, A on Genesis 11, B scrolls to 12:3, a circle for B appears beside 12:3 in A's column; B opens
   search, it goes; B follows A, B's circle folds into A's count.

Atlas: one `ROOM-` entry per social spec, one `HOST-` entry for the contract member, each with a tagged test.

## 6. Open questions for the owner

1. **Click on a circle**: popover with Follow (proposed), or follow straight away?
2. **Opting out**: is joining a room consent to share your place, or do people get a "hide my place" switch in the room window?
3. **Several panels**: one place per person (the first panel's, proposed), or one per panel?
4. **Hebrew interface**: the place line shows the English ref with `dir="auto"` in v1. A Hebrew label needs either the sender to
   include one (untrusted text, fine to show) or a reader helper to label a ref; which?
5. **Big rooms**: in a broadcast shiur, should individual readers' circles show at all, or only the leader's?
