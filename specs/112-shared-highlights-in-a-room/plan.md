# Plan: spec 112, the words one learner selects are highlighted for the room

## Approach

**Nothing here is built until the reader publishes the two members.** The reader's side is a `reader-next` pull request in
Sefaria-Project, out of scope for this spec. `docs/plans/shared-highlights.md` is the page for the reader's owner: it
proposes the contract text, the position rule, the limits and the order of work. T-001 pins what that pull request
publishes, and every other task depends on T-001, so `factory next 112` offers nothing else first. The names below
(`reader.selection`, `segments.ranges`, `versionKey`, `tone`) are the proposal's; T-001 takes the names the reader
actually ships and the later tasks follow the pinned types.

The work is modelled on spec 068 (SurfaceHost 1.3, the circles) and spec 067 (a member's place in presence). Seven tasks,
one work order, ordered so the contract and the fake host come first. The mockup is `mockup.html` beside this plan.

### How a highlight travels

1. Dana's reader reports her selection through `host.reader.selection` (segment refs, language, version key, positions;
   never the words).
2. Social reads it only while Dana is in the room's reader context, validates it with a zod schema, and hands it to the
   session client, which waits until it has been still for 300 ms and sends it in her presence `status` as `sel`.
   Clearing is sent at once.
3. The room (`packages/session/src/room.ts`, run by the relay's Durable Object) validates it again, keeps one per
   member, and sends the others `{ type: "selected", id, sel }` only when it changed.
4. Avi's client validates what arrives, turns every other member's selection into marks with that member's tone, and
   calls `host.reader.segments.ranges("social.highlights").set(marks)`.
5. Avi's reader decides, per rendering, whether a mark matches what it shows: the words, or the whole segment lightly.
6. Social draws Dana's circle beside each selected segment through the 1.3 slot, with a mark that does not rely on colour.

### T-001 The contract pin (AC-001)

- Re-pin `packages/host-contract/pinned/` with the `contract-sync` skill from the merge commit of the reader's pull
  request (`npm run pin -w @sefaria-social/host-contract -- <reader checkout> <commit>`): the three pinned files,
  `SOURCE.json` and `contract.sha256`. Never by hand; `pinned/**` is protected, hence the spec's `risk: high`.
- `schemas.ts`: `segmentSelectionSchema` (what the reader hands social: 1 to 50 parts, each ref with the 1.3 ref rule,
  `lang`, `versionKey`, integer positions with `start < end`), `segmentRangeMarksSchema` (what social sends: the same
  parts plus `tone` as `#rrggbb`, at most 400), and `reader.selection` and `segments.ranges` as optional members of the
  host schema. `conformance.ts` proves each schema's type equals the pinned type.
- `docs/CONTRACT.md` gains the section for the new minor and the pin's source line; `packages/host-contract/README.md`
  follows.
- If the pin needs a fallback under the browser-support rule (the CSS Custom Highlight API is only newly available), the
  reader owns it; T-001 records it in `docs/decisions/0016-range-marks-fallback.md` with its removal date.

### T-002 The fake host and the harness (AC-010)

- `fake-host.ts`: `reader.selection` and `segments.ranges`, behaving as the reader's implementation does (read from the
  reader's pull request, as spec 068 read `segments.ts`). Segments rendered by `renderSegments` carry a language, a version
  key and real text. Test handles: `select(parts | null)` makes a selection and tells subscribers; `markedRanges()` reads
  what is marked and how each mark was drawn (`"words"` or `"segment"`); `show({ lang, versionKey })` changes what the
  fake reader shows, for AC-004; `highlightsSupported: false` builds a host without the two members.
- In a browser the fake also follows the real selection inside its own segments, so a person or an agent on the harness
  can drag across words. That code lives in the package, never under `app/src`.
- `harness/`: Genesis 11 and 12 in Hebrew and English with real verse text, a config switch for the shown language and
  version, and `window.__fakeHost.select` / `markedRanges` for the journey test.

### T-003 The protocol and the room (AC-006, AC-008)

- `protocol.ts`: `Selection` (a list of `{ ref, lang, versionKey, start, end }`), `MAX_SELECTION_SEGMENTS = 10`, and
  `isSelection`: at most 10 distinct refs and 20 parts, no two parts with the same ref and language, every ref passing
  the place rules (`isPlace`), `lang` `"he"` or `"en"`, `versionKey` 1 to 64 of `[A-Za-z0-9._-]`, integer positions with
  `0 <= start < end <= 100000`. `status` gains `sel?: Selection | null`; `participants` entries gain `sel?`; a new
  room-to-clients message `{ type: "selected"; id; sel }`.
- `room.ts`: one `sel` per member. A `status` without `sel` keeps it; `null` clears it; an invalid one clears it (AC-008;
  this differs from a place, where a bad value keeps the last good one, and the comment says so). Only a change is sent,
  as `selected`, to everyone. A member who leaves or whose connection closes drops out of `participants`, and their
  selection with them. `sel` is in the list sent on join and reconnect.
- Additive: same protocol version; an older client ignores `sel` and `selected`. `packages/session/SOURCE.json` lists the
  local change. One case on the real relay (`relay.test.ts`): a selection of 11 segments is dropped and the earlier one
  cleared.

### T-004 The client: sending and receiving (AC-002, AC-007, AC-008, AC-009)

- `app/src/features/session/selection.ts`: `selectionSource(host)` returns null unless the host offers **both** new
  members; otherwise `{ get, subscribe }` over `host.reader.selection`, parsed with `segmentSelectionSchema` (a value
  that fails gives null and one `host.report`), reduced to the protocol's shape, and null for more than 10 segments.
- `client.ts`: a `selection` option beside `place`. The client sends `sel` only while `canPublish()` is true (the viewer
  is in the room's reader context), after `selectionQuietMs` (default 300) without change; a cleared selection, leaving
  the context and a rejoin are sent at once. A follower sends theirs like anyone (AC-011; unlike a place, which a
  follower does not have). `sessions.ts` passes the source for rooms and never for a broadcast's room (`b_`).
- `incoming.ts`: `selected` and `participants[].sel` are validated with `isSelection`; a bad one removes that member's
  selection from the state and reports once (AC-008, "again on receipt").
- The architecture rule (e) is extended (`test/architecture/rules.ts`, `segments.test.ts`): under `app/src`, no
  `getSelection`, `"selectionchange"`, `createRange`, `CSS.highlights` or `new Highlight`. Social learns a selection
  only from the host, which is what makes AC-007 hold for everything outside segment text.

### T-005 The marks (AC-003, AC-004, AC-009, AC-011)

- `app/src/ui/Avatar.tsx` exports `toneOf` (today private), so a member's highlight has the colour of their avatar.
- `features/presence/highlights.ts` (pure): from the session state, every member but the viewer with a selection becomes
  marks `{ ref, lang, versionKey, start, end, tone }`, in join order. Followers are not folded: a follower's selection is
  theirs.
- `features/presence/SegmentHighlights.tsx`, rendered by the follow bar beside `SegmentPresence` (so only in the room's
  reader context): opens `segments.ranges("social.highlights")` when both members exist, checks what the reader hands
  back as `SegmentPresence` checks its layer, calls `set` with `segmentRangeMarksSchema`-checked marks when they change
  (under `startTransition`), and disposes on unmount. It renders nothing itself: the reader draws, and the reader
  decides words or whole segment (AC-004). On an older host it does nothing and reports nothing.

### T-006 The circles (AC-005, AC-006)

- `places.ts`: a `Circle` gains `highlighting: boolean` and `tone`. A member with a selection gets a circle beside each
  selected segment, also when they follow someone (their place is none, their selection is not). On their own place's
  segment it is the one circle, marked. Highlighting circles come first within the three-per-segment cap.
- `SegmentPresence.tsx` and its CSS: the mark is a bar under the circle (a shape, not a colour) and the ring takes the
  member's tone. `strings.ts`: `circleHighlightLabel(name, ref)` gives "Dana, highlighting in Genesis 12:3", in English
  and Hebrew.
- The layer's refs now include selected segments, so the circle goes when the selection goes (AC-006).

### T-007 The journey, the atlas (AC-003, AC-004, AC-006, AC-011)

- `e2e/shared-highlights.spec.ts` on the harness with the local relay and two personas: select, see the words marked
  within a second, the page not scrolled and the viewer's selection unchanged, copy gives the verse; English-only viewer
  gets the whole verse; clearing and leaving remove it; a follower sees and shares.
- `docs/features/features.json`: SESS-087 becomes `built` with its tagged tests (HOST-013 in T-002); one `CHANGELOG.md`
  line; `app/src/features/presence/README.md`.

### Size

Seven tasks, under the eight the spec's notes name as the point to split. If the reader's pull request lands with a
shape that makes T-002 much larger (a position mapping the fake has to mirror in full), the split is T-001 and T-002 as
one build and the rest as a second; the task order already allows it.

## Risks

| Risk                                                                                                                          | What the plan does                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The build cannot start before the reader's pull request is merged                                                             | T-001 pins from that merge commit and every other task depends on T-001; until then `factory next 112` has nothing to offer. `docs/plans/shared-highlights.md` is what the reader's owner works from. Approving this plan approves the order, not a start date                                                                                                 |
| The reader ships different names or shapes than the proposal                                                                  | Nothing in this plan is built against the proposal. T-001 pins the real text; `conformance.ts` fails at compile time if a schema and the pinned type differ; later tasks use the pinned types. A shape that cannot meet an AC (no way to tell matched from unmatched, positions that depend on display settings) is a stop for a spec change, not a workaround |
| Two readers disagree on positions (vowels or cantillation off, footnote markers, an edited text) and the wrong words light up | The proposal asks the reader for positions over the version's plain text, independent of display settings, and a `versionKey` that changes when the text does. The reader, not social, decides matched or unmatched (AC-004). Social never computes or adjusts a position                                                                                      |
| The CSS Custom Highlight API is only newly available                                                                          | The drawing is the reader's. The proposal names the fallback the browser-support rule needs (every mark drawn as the whole segment, lightly); T-001 records it in `docs/decisions/` with a removal date if the pinned reader uses it                                                                                                                           |
| Social reads the page's selection or the highlight registry directly                                                          | T-004 extends architecture rule (e) with a negative test: `getSelection`, `selectionchange`, `createRange`, `CSS.highlights`, `new Highlight` under `app/src` fail the static job                                                                                                                                                                              |
| A hostile member sends junk, a huge selection, or text smuggled in a field                                                    | Checked three times: before sending, in the room, on receipt. No free-text field exists: refs pass the place rules, `versionKey` is 64 characters of a closed alphabet, the rest are an enum and integers. The words are never sent (AC-002). A bad selection clears the member's highlight (AC-008)                                                           |
| A selection leaks from outside the room or outside the text                                                                   | The reader reports only selections inside segment text (its guarantee); the client sends only while `canPublish()` is true, the same gate the follow stream and the place use; a broadcast's room never gets the option                                                                                                                                        |
| A storm of messages while someone drags                                                                                       | 300 ms of stillness before sending, change-only, one `selected` message per change instead of the whole list. At most about three a second per member                                                                                                                                                                                                          |
| "Within 1 second" after a silent network loss (AC-006)                                                                        | A closed socket removes the member at once and the test covers that. A connection that dies without closing is removed when the relay notices, as places and the member list already are; this plan does not add a heartbeat. If the owner wants a hard second there, that is a relay change and a spec change                                                 |
| Recordings and broadcasts pick highlights up by accident (out of scope)                                                       | The recorder takes state-channel messages only (`recorder.ts`) and a selection travels on presence; no task touches the recorder or the broadcast code, and `sessions.ts` gives a broadcast's room no selection source (asserted in `sessions.test.ts`)                                                                                                        |
| The copy scenario (AC-003) is really the reader's behaviour                                                                   | Social adds nothing inside the text, and T-005 asserts that. The journey test checks copy against the fake host's drawing; the reader's own tests prove it for the real drawing, and `docs/plans/shared-highlights.md` asks for them                                                                                                                           |
| The fake host drifts from the reader                                                                                          | T-002 writes it from the reader's merged code, typed from the pinned contract, as spec 068 did; it is never widened to make a test pass                                                                                                                                                                                                                        |

## Test strategy

| Criterion | Test, and why it fails today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `packages/host-contract/src/pin.test.ts`: the pinned `surface-host.v1.ts` declares `selection?` on `reader` and `ranges?` on `SegmentDecorations`, and `SOURCE.json` names a reader commit other than the 1.3 one. Fails today: the pinned file has neither member (the assertion on its text). `schemas.test.ts`: `segmentSelectionSchema` and `segmentRangeMarksSchema` accept and refuse the listed cases; loaded as a namespace, so today the first assertion (the schema is defined) fails. `npm run check -w @sefaria-social/host-contract` and `factory doctor` pass on the new hashes |
| AC-002    | `packages/session/src/client.test.ts`: with a fake clock, a selection set on the source is not sent at 299 ms and is sent at 300 ms as `status.sel` with ref, lang, versionKey, start and end; the serialised message does not contain the selected words. Fails today: the client has no `selection` option, so no status carries `sel` (the assertion on the sent message). `app/src/features/session/selection.test.ts` for the source                                                                                                                                                     |
| AC-003    | `app/src/features/presence/SegmentHighlights.test.tsx` (fake host, test relay): a peer's `sel` gives `fake.markedRanges()` exactly those positions, drawn as `"words"`, in `toneOf(peer)`, within a polled second; the segment's text content and the viewer's own `selection.get()` are unchanged. Fails today: the module does not exist (loaded through `import.meta.glob`, the first assertion says so). `e2e/shared-highlights.spec.ts` adds scroll position and copy                                                                                                                    |
| AC-004    | Same file: after `fake.show({ lang: "en", ... })`, the same peer selection is drawn as `"segment"` and no mark is `"words"`. Fails today for the same reason as AC-003. `fake-host.test.ts` (T-002) proves the fake's own matched and unmatched rule                                                                                                                                                                                                                                                                                                                                          |
| AC-005    | `places.test.ts`: a member with a selection yields a circle with `highlighting: true` on each selected ref, also when following. Fails today: `circlesBySegment` ignores `sel`, so the map has no such entry. `SegmentPresence.test.tsx`: the circle's accessible name is "Dana, highlighting in Genesis 12:3" and it carries `data-highlighting`. Fails today: the name is "Dana, reading ..." or the circle is absent                                                                                                                                                                       |
| AC-006    | `packages/session/src/room.test.ts`: `sel: null`, a new selection, a leave and a connection close each give the others a `selected` with null or a list without the member. Fails today: `parsePresence` trims `sel`, so nothing is sent (the assertion on outgoing messages). `client.test.ts`: `canPublish()` turning false sends `sel: null` at once. `SegmentHighlights.test.tsx`: marks go when the peer clears or leaves                                                                                                                                                                |
| AC-007    | `selection.test.ts` and `client.test.ts`: a null from the reader, and any selection while `canPublish()` is false, send no `sel`. Fails today on the positive half of the same test (nothing is ever sent). `test/architecture/segments.test.ts`: an injected file calling `getSelection` is reported. Fails today: `checkReaderMarkup` returns no violation for it                                                                                                                                                                                                                           |
| AC-008    | `room.test.ts`: a selection of 11 segments, a bad ref, a bad position and a bad `versionKey` are each dropped and the member's earlier selection cleared (`selected` with null). Fails today: no `selected` is sent. `packages/relay/src/relay.test.ts`: the same over a real socket. `client.test.ts` for the receiving side: a bad `selected` removes that member's selection from the state                                                                                                                                                                                                |
| AC-009    | `selection.test.ts`: on `createFakeHost({ highlightsSupported: false })` the source is null. `SegmentHighlights.test.tsx`: nothing marked, `fake.calls.report` empty, and the 068 circle for the peer's place still drawn. Fails today: the modules do not exist (first assertion)                                                                                                                                                                                                                                                                                                            |
| AC-010    | `packages/host-contract/src/fake-host.test.ts`: `fake.select(parts)` fires `reader.selection.subscribe` and `get()` returns the parts; marks set through `segments.ranges` come back from `markedRanges()`; a host built with `highlightsSupported: false` has neither member. Fails today: the fake has no `select` (read as an optional property, so the first assertion, that it is defined, is what fails, not a thrown call)                                                                                                                                                             |
| AC-011    | `client.test.ts`: a client that follows someone still sends its `sel`. `highlights.test.ts`: a followed member's and a follower's selections both become marks. Fail today as AC-002 and AC-003 do. `e2e/shared-highlights.spec.ts`: both directions with two personas                                                                                                                                                                                                                                                                                                                        |
