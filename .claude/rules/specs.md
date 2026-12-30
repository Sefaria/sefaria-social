---
paths:
  - "specs/**"
  - "docs/features/**"
---

# Specs and the feature atlas

Summary of `docs/factory-design.md` sections 5.2, 5.3 and 5.10. Tooling: `npm run factory -- check|atlas`; how-to: `docs/runbooks/working-in-the-factory.md`.

- A story of the Labs team in Ready on the Shortcut board is an approved spec: the owner approves by moving it there, and
  nothing else is asked. An agent never moves a story to Ready. `spec.md` is written from the story at the start of its build.
- Once a spec is written, change `spec.md` or `acceptance.feature` only in a commit of those two files alone,
  with `--trailer "Spec: NNN" --trailer "Spec-Change: NNN <why>"`, and say it in the landing pull request. Never remove a
  criterion or change `risk`.
- A story that needs more than about eight tasks is split while it is in Planning; one story is one spec. UI specs include
  `mockup.html` using the reader's tokens.
- Every feature a spec adds or changes has an entry in `docs/features/features.json`. Ids are never reused or renumbered.
