---
name: shape-spec
description: Writes the spec files (spec.md + acceptance.feature, planned atlas entries) of one feature from its Labs story in Ready, on the build branch. Use when build-spec starts on a Ready story. Do not use on an idea, or a story in Planning, that still has open questions (grill-architecture), to change code, to plan tasks (use plan-spec), or to build the spec (build-spec).
argument-hint: "NNN-slug sc-<story number>"
---

# Shape a spec

**Critical rules — read first**

1. The story in Ready is the approved spec; these files are its form in the repository. Keep every criterion and everything
   under "Out of scope" as the story has them: add no wish of your own and drop none of the owner's.
2. The commit holds spec assets only (`specs/NNN-slug/…` and the planned atlas entries). No product code.
3. Every acceptance criterion is testable and has an id: `- AC-001 WHEN <trigger> THE SYSTEM SHALL <observable result>`.
4. Every AC has at least one Gherkin scenario tagged `@AC-001` in `acceptance.feature`; `npm run factory -- check NNN` says
   which has none.
5. One story is one spec, however many tasks it takes: a story is split only in Planning (grill-architecture). UI specs add
   `mockup.html` (tokens only) or a design link.

## Steps

1. Pick the next free number from the ranges in `docs/runbooks/working-in-the-factory.md`, unless build-spec already did: free
   means no folder under `specs/` on the landing branch and no branch `origin/b/NNN-*` has it; the slug is kebab-case.
2. Extract from the story: the problem, who observes the behaviour, what must be true when done, what is out of scope. Settle
   what it leaves open yourself, from the code and `docs/PLAN.md`, and write it under "Notes for the planner" as "Chosen
   without asking"; only a case of build-spec's stop rule goes to the owner.
3. Write `specs/NNN-slug/spec.md` from `references/spec-template.md`. Frontmatter is validated by
   `factory/schemas/spec.schema.json`: quote nothing, use `status: proposed`, put the story's number in `story:`, list every
   atlas feature id in `features:` (prefixes FEED, ROOM, SHIUR, SESS, IDENT, HOST, API, OPS; ids are never reused).
   `risk: high` for auth, tokens, deletion, migrations, the contract, CI, hooks or the factory.
4. Write `specs/NNN-slug/acceptance.feature` from `references/feature-template.md`.
5. Run `npm run factory -- check NNN` and fix what it names.
6. Commit to the build branch with the message `spec(NNN): <title>` and `--trailer "Spec: NNN"`. It has no pull request of its
   own.
