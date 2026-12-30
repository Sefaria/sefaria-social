# @sefaria-social/session

The room protocol (channels `state`, `control`, `presence`, `chat`), the pure room the relay runs, and the session client
the surface uses. Started from the reader's `reader-next/src/lib/session` and the reader-state core it needs; `SOURCE.json`
records the reader commit, the sha256 of every copied file, and each local change. Decision:
`docs/decisions/0007-session-and-relay-from-the-reader.md`.

- `npm test -- packages/session`: the reader's own tests, carried over.
- Limits: 16 KB frames, 200 participants, 20 state messages per second (`LIMITS` in `src/protocol.ts`).
- Places (spec 067, social only): `status` may carry `at: { ref } | null`, the room keeps one place per member, lists it as
  `at` (only while set) and sends `{ type: "moved", id, at }` when only a place changed. Additive: the reader's recorded
  fixtures still pass, and a client that does not know `moved` drops it.
- Selections (spec 112, social only): `status` may carry `sel`, a list of `{ ref, lang, versionKey, start, end }` (positions,
  never words) or null. The room rebuilds it from those fields, at most 10 segments and 20 parts, one part per ref and language
  (`parseSelection`), and keeps one per member and connection: left out keeps it, null clears it, and a bad one clears it too,
  unlike a place. Every change is a `{ type: "selected", id, sel }` to all, null when the selection ended (the member left,
  lost the connection, came back on another or as someone else, or the session ended). The list never carries `sel`: who joins
  gets the list, then one `selected`, alone, for each other member who has a selection. A client keeps the selections it holds
  when a list arrives, drops those of members no longer in it, and drops all when its own connection is lost or it joins again.
  The largest valid selection fits the 16 KB frame. A status over the rate limit is dropped, but one whose `sel` differs from
  the selection held still ends that one; a new selection dropped this way is the client's to send again. A message over 16 KB
  is dropped whole, before it is read, so it clears nothing. The relay takes `sel` out of a status in a broadcast's room, so
  that room holds none. Presence only: never in a stream, so never
  in a recording. An older client ignores it.
- The client's side of selections: the option `selection` (`SelectionSource`: `get`, `subscribe`) and `getState().selections`, a map
  from member id to `Selection`. It holds the others' only, never this member's, and only of members in `participants`; the map, and
  each selection in it, is the same object while unchanged. Its order means nothing: go by `participants` for the join order. A new
  selection is sent after 300 ms of stillness, only if it was made while `canPublish` holds and off a private page; its end is sent
  at once. If the room's last `selected` for this member is not what was sent, the whole status goes again after 1.2 s, at most 3
  times. If another selection is settling at that moment, nothing is sent, no try is used up, and it looks again 1.2 s later. Without
  a source nothing is sent, kept or reported, and the map stays empty.
