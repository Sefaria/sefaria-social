---
paths:
  - "specs/**"
  - "docs/features/**"
---

# Specs and the feature atlas

Summary of `docs/PLAN.md` sections 5.2, 5.3 and 5.10. Tooling: `npm run factory -- compile|atlas`; how-to: `docs/runbooks/working-in-the-factory.md`.

- Anyone may draft a spec, an agent included. A human code owner agrees to it with the comment `approve spec NNN` on its PR.
  Never write an approval yourself.
- After the approval, change `spec.md` or `acceptance.feature` only in a commit of those two files alone, with
  `--trailer "Spec: NNN" --trailer "Spec-Change: NNN <why>"`, and recompile in the next one. Never remove an approved
  criterion or change `risk`; a finished spec needs a new approval.
- A spec that needs more than about eight tasks is split. UI specs include `mockup.html` using the reader's tokens.
- Every feature a spec adds or changes has an entry in `docs/features/features.json`. Ids are never reused or renumbered.
