# Plan: spec 112, the words one learner selects are highlighted for the room

## Approach

The reader's half is merged: SurfaceHost 1.4 offers `reader.selection` and `reader.segments.ranges`. This build pins it, sends
what a member selects through the room as positions, and has each reader draw the others' selections. It is modelled on specs
067 and 068. No server route, database or routing change, and no new dependency.

How a highlight travels:

1. Dana's reader reports her selection through `host.reader.selection`: refs, language, version key and positions, never words.
2. Social reads it only while Dana is in the room's reader context, checks it with a zod schema, and hands it to the session
   client. The client waits until it has been still for 300 ms and sends it in her presence `status` as `sel`. Clearing is sent
   at once.
3. The room (`packages/session/src/room.ts`, run by the relay) checks it again, keeps one per member, and tells the others
   `{ type: "selected", id, sel }` only when it changed. The members' list never carries it.
4. Avi's client checks what arrives and turns every other member's selection into marks in that member's tone, for
   `host.reader.segments.ranges("social.highlights")`.
5. Avi's reader decides, place by place, whether a mark matches what it shows: the words, or the whole segment lightly.
6. Social draws Dana's circle beside each selected segment through the 1.3 slot, with a mark that does not rely on colour.

The size of the surface: the startup file has about 40 bytes left and the bundle may not gain a file. The circles
(`SegmentPresence`) are in the startup file today, although they show only inside a room. T-001 moves them into a chunk that
already exists, and the marks go there too.

## Risks

| Risk                                                                                                                          | What the plan does                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The surface is at its size limit: 56 of 56 files, about 40 bytes of startup size left                                         | T-001 moves the circles out of the startup file into a chunk that already exists, before anything is added. No task adds a file to the bundle or raises a limit; `npm run surface:budget` is a verify command of every task that touches the surface                                                                         |
| The CSS Custom Highlight API is only newly available                                                                          | The drawing is the reader's: where a browser lacks it, the reader marks the whole segment lightly. T-002 lists that fallback in `docs/decisions/`, as the browser-support rule asks                                                                                                                                          |
| Two readers disagree on positions (vowels or cantillation off, footnote markers, an edited text) and the wrong words light up | SurfaceHost 1.4 counts positions over the version's plain text, independent of display settings, with a `versionKey` that changes when the text does. The reader, not social, decides matched or unmatched (AC-004). Social never computes or adjusts a position                                                             |
| Social reads the page's selection or the highlight registry directly                                                          | T-005 extends architecture rule (e) with a negative test: `getSelection`, `selectionchange`, `createRange`, `new Range`, `CSS.highlights`, `new Highlight` under `app/src` fail the static job                                                                                                                               |
| A hostile member sends junk, a huge selection, or text smuggled in a field                                                    | Checked three times: before sending, in the room, on receipt. No free-text field exists: refs pass the place rules, `versionKey` is 64 characters of a closed alphabet, `lang` is at most 16 characters and the rest are integers. The words are never sent (AC-002). A bad selection clears the member's highlight (AC-008) |
| A selection leaks from outside the room or outside the text                                                                   | The reader reports only selections inside segment text (its guarantee); the client sends only while `canPublish()` is true, the same gate the follow stream and the place use; a broadcast's room never gets the option                                                                                                      |
| A storm of messages while someone drags                                                                                       | 300 ms of stillness before sending, change-only, one `selected` message per change instead of the whole list. At most about three a second per member                                                                                                                                                                        |
| "Within 1 second" after a silent network loss (AC-006)                                                                        | A closed socket removes the member at once and the test covers that. A connection that dies without closing is removed when the relay notices, as places and the member list already are; this plan does not add a heartbeat. If the owner wants a hard second there, that is a relay change and a spec change               |
| Recordings and broadcasts pick highlights up by accident (out of scope)                                                       | The recorder takes state-channel messages only (`recorder.ts`) and a selection travels on presence; no task touches the recorder. A broadcast's room is closed twice: the relay takes `sel` out of a status there (`broadcast.ts`, T-004), and `sessions.ts` gives it no selection source (asserted in `sessions.test.ts`)   |
| The copy scenario (AC-003) is really the reader's behaviour                                                                   | Social adds nothing inside the text, and T-006 asserts that. The journey test checks copy against the fake host's drawing; the reader's own tests prove it for the real drawing                                                                                                                                              |
| The fake host drifts from the reader                                                                                          | T-003 writes it from the reader's merged code, typed from the pinned contract, as spec 068 did; it is never widened to make a test pass                                                                                                                                                                                      |

## Test strategy

| Criterion | Test, and why it fails today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `packages/host-contract/src/pin.test.ts`: the pinned `surface-host.v1.ts` declares `selection?` on `reader` and `ranges?` on `SegmentDecorations`, and `SOURCE.json` names a reader commit other than the 1.3 one. Fails today: the pinned file has neither member (the assertion on its text). `schemas.test.ts`: `segmentSelectionSchema` and `segmentRangeMarksSchema` accept and refuse the listed cases; loaded as a namespace, so today the first assertion (the schema is defined) fails. `npm run check -w @sefaria-social/host-contract` and `factory doctor` pass on the new hashes |
| AC-002    | `packages/session/src/client.test.ts`: with a fake clock, a selection set on the source is not sent at 299 ms and is sent at 300 ms as `status.sel` with ref, lang, versionKey, start and end; the serialised message does not contain the selected words. Fails today: the client has no `selection` option, so no status carries `sel` (the assertion on the sent message). `app/src/features/session/selection.test.ts` for the source                                                                                                                                                     |
| AC-003    | `app/src/features/presence/SegmentHighlights.test.tsx` (fake host, test relay): a peer's `sel` gives `fake.markedRanges()` exactly those positions, drawn as `"words"`, in `toneOf(peer)`, within a polled second; the segment's text content and the viewer's own `selection.get()` are unchanged. Fails today: the module does not exist (loaded through `import.meta.glob`, the first assertion says so). `e2e/shared-highlights.spec.ts` adds scroll position and copy                                                                                                                    |
| AC-004    | Same file: after `fake.show({ lang: "en", ... })`, the same peer selection is drawn as `"segment"` and no mark is `"words"`. Fails today for the same reason as AC-003. `fake-host.test.ts` (T-003) proves the fake's own matched and unmatched rule                                                                                                                                                                                                                                                                                                                                          |
| AC-005    | `places.test.ts`: a member with a selection yields a circle with `highlighting: true` on each selected ref, also when following. Fails today: `circlesBySegment` ignores `sel`, so the map has no such entry. `SegmentPresence.test.tsx`: the circle's accessible name is "Dana, highlighting in Genesis 12:3" and it carries `data-highlighting`. Fails today: the name is "Dana, reading ..." or the circle is absent                                                                                                                                                                       |
| AC-006    | `packages/session/src/room.test.ts`: `sel: null`, a new selection, a leave, a connection close, a rejoin on another connection and an ended session each give the others a `selected`, with null when nothing is selected any more; who joins gets one for each member who has a selection. Fails today: `parsePresence` trims `sel`, so nothing is sent (the assertion on outgoing messages). `client.test.ts`: `canPublish()` turning false sends `sel: null` at once. `SegmentHighlights.test.tsx`: marks go when the peer clears or leaves                                                |
| AC-007    | `selection.test.ts` and `client.test.ts`: a null from the reader, and any selection while `canPublish()` is false, send no `sel`. Fails today on the positive half of the same test (nothing is ever sent). `test/architecture/segments.test.ts`: an injected file calling `getSelection` is reported. Fails today: `checkReaderMarkup` returns no violation for it                                                                                                                                                                                                                           |
| AC-008    | `room.test.ts`: a selection of 11 segments, a bad ref, a bad position and a bad `versionKey` are each dropped and the member's earlier selection cleared (`selected` with null). Fails today: no `selected` is sent. `packages/relay/src/relay.test.ts`: the same over a real socket. `client.test.ts` for the receiving side: a bad `selected` removes that member's selection from the state                                                                                                                                                                                                |
| AC-009    | `selection.test.ts`: on `createFakeHost({ highlightsSupported: false })` the source is null. `SegmentHighlights.test.tsx`: nothing marked, `fake.calls.report` empty, and the 068 circle for the peer's place still drawn. Fails today: the modules do not exist (first assertion)                                                                                                                                                                                                                                                                                                            |
| AC-010    | `packages/host-contract/src/fake-host.test.ts`: `fake.select(parts)` fires `reader.selection.subscribe` and `get()` returns the parts; marks set through `segments.ranges` come back from `markedRanges()`; a host built with `highlightsSupported: false` has neither member. Fails today: the fake has no `select` (read as an optional property, so the first assertion, that it is defined, is what fails, not a thrown call)                                                                                                                                                             |
| AC-011    | `client.test.ts`: a client that follows someone still sends its `sel`. `highlights.test.ts`: a followed member's and a follower's selections both become marks. Fail today as AC-002 and AC-003 do. `e2e/shared-highlights.spec.ts`: both directions with two personas                                                                                                                                                                                                                                                                                                                        |

## Tasks

### T-001 The circles load with the room, not at startup

- Criteria: AC-009
- Depends on: none
- Verify: `npm test -- app/src/features/presence app/src/features/session`, `npm run build:surface`, `npm run surface:budget`, `npm run typecheck`

`FollowBar` renders `SegmentPresence` from a lazy chunk that already exists (the one of `features/room/JoinOnArrival.tsx`, as
spec 108 did for the recording's card), so the startup file shrinks and the number of files stays. The circles behave as
before, and the existing tests of spec 068 pass unchanged but for waiting for the chunk. No limit is raised. The pull request
gives the budget's numbers before and after.

### T-002 The pinned contract is SurfaceHost 1.4

- Criteria: AC-001
- Depends on: T-001
- Verify: `npm run test:contract`, `npm run typecheck`, `npm run factory -- doctor --skip-tests`, `npm run surface:budget`

Pin from the reader's merge commit `de7dee689a76e02e91cd9c4b415bd2ca32351f7b` with the `contract-sync` skill, never by hand.
`schemas.ts` gains `segmentSelectionSchema` (what the reader reports: 1 to 50 parts), `segmentRangeMarksSchema` (what social
sends: at most 400 marks with a `#rrggbb` tone) and the range layer's id, with the contract's limits; `reader.selection` and
`segments.ranges` are optional in the host schema; `conformance.ts` ties each to the pinned types. `docs/CONTRACT.md` and the
package's README describe 1.4. A decision record lists the reader's fallback for browsers without the CSS Custom Highlight API.

### T-003 The fake host selects and marks as the reader does

- Criteria: AC-010
- Depends on: T-002
- Verify: `npm run test:contract`, `npm run typecheck`, `npm run lint`, `npm run build:harness`
- Completes: HOST-013

The fake offers both members as the reader's merged code behaves at the pinned commit (`reader-next/src/lib/surfaces/`).
Segments drawn by `renderSegments` carry a language, a version key and text. Handles for tests: `select(parts | null)`,
`markedRanges()` with how each mark is drawn, `show({ lang, version })`, and `highlightsSupported: false` for a host
without the two members. In a browser it also follows a real selection inside its own segments. The harness gets Genesis 11
and 12 with real words in Hebrew and English, and those handles on its window.

### T-004 The room holds one checked selection per member

- Criteria: AC-006, AC-008
- Depends on: T-002
- Verify: `npm test -- packages/session/src/room.test.ts`, `npm run test:relay`, `npm run test:contract`, `npm run typecheck`

`protocol.ts`: `Selection`, `MAX_SELECTION_SEGMENTS = 10` and `isSelection` (at most 10 refs and 20 parts, no two parts with the
same ref and language, every ref a valid place, `lang`, `versionKey` and positions by the contract's rules, no other field kept).
`status` gains `sel?: Selection | null`, and the room sends `{ type: "selected"; id; sel }`; the list's entries stay as they are.
`room.ts`: left out keeps it, null clears it, a bad one clears it (unlike a place, whose last good value stays). Only a change is
sent. Leaving, or a closed connection, removes it. The protocol's version stays: an older client ignores both. One case runs on
the real relay (`packages/relay/src/relay.test.ts`, `npm run test:relay`).

A client drops a frame over 16 KB, and a few full selections would make the list larger than that. So the list never carries a
selection: every change is a `selected` to all, after the list where one status changes both. Who joins, or repeats a join, gets
the list and then one `selected`, to them alone, for each other member who has a selection. A selection that ends because its
member left, lost the connection, came back on another or as someone else, or because the session ended, is a `selected` with
null to all. A client keeps the selections it holds when a list arrives, drops those of members no longer in it, and drops all
of them when its own connection is lost or it joins again (T-005).

A `status` over the control rate limit is dropped, but one whose `sel` differs from the selection held still ends that selection
(a `selected` with null to all); the rest of it, a new selection included, is lost, and the client sends it again (T-005). In a
broadcast's room the relay takes `sel` out of what a host sends, so that room never holds a selection.

### T-005 A still selection is sent, only from the room's reader

- Criteria: AC-002, AC-007, AC-008, AC-009, AC-011
- Depends on: T-003, T-004
- Verify: `npm test -- packages/session app/src/features/session`, `npm run test:arch`, `npm run typecheck`, `npm run lint`, `npm run surface:budget`

`app/src/features/session/selection.ts` gives a source over `host.reader.selection` only when the host offers both members, else
null; what fails the schema is null and one report. `sessions.ts` passes it for rooms and never for a broadcast's room. `client.ts`
takes it as the option `selection`, beside `place`, and checks each selection with the room's own `parseSelection`: more than 10
segments is null, so it is not sent and ends the one before. The rules for sending:

- Only while `canPublish()` holds and the page is not private, after 300 ms of stillness. A clear, and leaving the room's reader, go
  at once and drop what was waiting. A selection that changes back within the wait sends nothing. A follower sends theirs too.
- Only a selection made there: one that was already there when the member came into the room's reader is not sent until it
  changes (AC-007). After a lost connection the current one is sent again with the first status, if it is still allowed.
- `sel` is in a status only when it changed. The room's `selected` comes back to the sender: when the last one is not what was sent,
  1,200 ms after (longer than the room's one-second window), the whole status is sent again, at most 3 times, so a relay that never
  answers is not asked for ever. When that moment comes while another selection is settling, nothing is sent and no try is used up: it
  is looked at again 1,200 ms later. A status without a new selection that the rate limit drops stays lost, as before this spec.

Receiving: `incoming.ts` checks what arrives; a bad selection removes that member's and is reported once. The client's state gets
`selections`, by member, never the viewer's own, and the same objects while nothing changed. A `selected` for someone not in the list is
ignored: the room always sends the list first. Without a source (an older reader, a broadcast) the client ignores `selected`
altogether, so nothing is kept, drawn or reported there (AC-009).

The architecture rule on the reader's markup also forbids `getSelection`, `selectionchange`, `createRange`, `new Range`,
`CSS.highlights` and `new Highlight` under `app/src`.

### T-006 The words are marked in the other member's colour

- Criteria: AC-003, AC-004, AC-009, AC-011
- Depends on: T-005
- Verify: `npm test -- app/src/features/presence app/src/features/session`, `npm run typecheck`, `npm run lint`, `npm run surface:budget`

`features/presence/highlights.ts` (pure) turns every other member's selection into marks in `toneOf` of that member, in join
order; followers are not folded. `SegmentHighlights.tsx`, beside `SegmentPresence` in the same chunk, opens
`segments.ranges("social.highlights")`, checks what the reader hands back, sets the marks when they change and disposes on
unmount. It draws nothing itself. On an older host it does nothing and reports nothing.

### T-007 The highlighter's circle sits beside each selected verse

- Criteria: AC-005, AC-006
- Depends on: T-006
- Verify: `npm test -- app/src/features/presence`, `npm run typecheck`, `npm run lint`, `npm run surface:budget`

`places.ts`: a member with a selection has a circle beside each selected segment, also while they follow someone; beside their
own place it is the one circle, marked; highlighting circles come first within the three. `SegmentPresence.tsx`: a bar under the
circle (a shape, not a colour) and the ring in the member's tone, as in `mockup.html`; the name is "Dana, highlighting in Genesis
12:3", in English and Hebrew.

### T-008 Two learners see each other's highlights

- Criteria: AC-003, AC-004, AC-006, AC-011
- Depends on: T-007
- Verify: `npm run typecheck`, `npm run lint`, `npm run factory -- atlas`, `npm run factory -- check 112 --built`
- Completes: SESS-090

`e2e/shared-highlights.spec.ts` on the harness with the relay and two personas: the words are marked within a second, the page
has not scrolled, the viewer's selection and a copy are unchanged; an English reader gets the whole verse; clearing and leaving
remove it; a follower sees and shares. It runs in CI's `e2e-harness`. The atlas, the changelog and the presence README follow.
