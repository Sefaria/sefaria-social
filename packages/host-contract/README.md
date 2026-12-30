# @sefaria-social/host-contract

- `pinned/`: the reader's SurfaceHost v1 contract and manifest schema, copied verbatim from a reader commit (`SOURCE.json`,
  `contract.sha256`). Protected; never edit by hand. `npm run pin -- <reader checkout> <commit>` re-pins; `npm run check`
  verifies the hashes.
- `src/contract.ts`: the types, re-exported from the pinned file. `src/schemas.ts`: zod schemas for everything that crosses the
  contract; `src/conformance.ts` proves they match the types.
- The pin is SurfaceHost 1.4: `reader.selection` (what the viewer selected, as positions) and `reader.segments.ranges` (marks on
  words), both optional. An older 1.x reader still works; check for the member, never for the minor.
- `src/fake-host.ts` (`@sefaria-social/host-contract/fake-host`): the in-memory SurfaceHost for tests and the harness.
  Its selection and marks on words are in `src/fake-highlights.ts`; `fakeVersionKey(text)` is the version key it reports for a text.

See [docs/CONTRACT.md](../../docs/CONTRACT.md) and plan sections 4.2 and 4.6.
