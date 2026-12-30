---
name: contract-sync
description: Updates the pinned copy of the reader's SurfaceHost contract in packages/host-contract/pinned from a given reader commit, regenerates types, records the hash, runs the contract tests and reports what changed. Use when the reader's contract changed or a spec has contract_impact host-minor/host-major. Do not use to hand-edit pinned files, to change the reader, or outside a spec with risk high.
argument-hint: "<reader commit sha>"
---

# Sync the pinned contract

**Critical rules — read first**

1. A change under `packages/host-contract/pinned/**` belongs to a spec with `risk: high`, and the review gives each pinned file a
   verdict (`npm run factory -- risk-files`).
2. Never edit pinned files by hand. The `pin` script copies them from the reader commit.
3. The script also writes `pinned/SOURCE.json` and `pinned/contract.sha256` (`factory doctor` compares it with the files).

## Steps

1. Pin from a reader checkout (it is only read): `npm run pin -w @sefaria-social/host-contract -- <reader checkout> <sha>`.
2. Run `npm run test:contract` and `npm run factory -- doctor --skip-tests`.
3. Report: members added, removed, changed; the version; anything that breaks the surface.
