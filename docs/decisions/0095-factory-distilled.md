# 0095. The factory is skills, two hooks, CI and seven commands

- Status: accepted; how a spec is agreed is superseded by [0096](0096-ready-is-the-approval.md)
- Date: 2026-12-27
- Deciders: the owner, who decided it for Sefaria/torah-wiki (its decision 0100) and asked for the same factory here

## Context

The factory was built to keep a person in the loop: approval comments, a gate in CI, protected paths, task file lists. The owner
is the only developer, writes the specs, reviews architecture and reads no code. Sefaria/torah-wiki began as a copy of this
factory; while its specs 001 to 005 were built those parts made the build wait for the owner and caught no defect; what caught defects was the written standards, tests written first, a
review by a fresh session and two hooks (the audit is in that repository, in its spec 100).

## Decision

A spec on the landing branch is agreed. The factory is the skills, the hooks `post-edit-check` and `stop-verify`, one CI
workflow of seven jobs feeding `result`, seven commands and two scheduled tasks. A person promotes `dev` to `main`
(`specs/095-factory-distilled/spec.md`).

Removed, from the audit:

- Each part that existed to show a person something or to wait for one: approval comments and `approve`, the CI gate
  `spec-gate`, work orders and the compiler, task file lists, the hook `guard-paths`, the build commands (`next`, `aside`,
  `stop`, `landable`, `report`) and the plan and result pages.
- The review command and its Codex run: the `review` skill starts a fresh session instead.
- Parts that never ran: the agent review, agent QA and security review lanes, the nightly and retro workflows with their
  commands, the metrics job and the `factory-data` branch, the holdout scenarios, mutation testing.

## Consequences

- The factory here and in torah-wiki are the same but for the values listed in `specs/095-factory-distilled/plan.md`. A change to
  one is made in the other by hand.
- Replaces decisions 0002 (the guard hook) and 0080 (agent jobs in CI) where they describe removed
  parts, and overrides plan sections 5.3, 5.4, 5.8 and 5.9 as [factory-design.md](../factory-design.md) now states them.
- A change to auth, the deletion webhook or a migration merges on the reviewing session's verdict, and so does a weakened test.

Knowingly given up:

- Nothing in code ties a changed file to a task.
- Nothing stops a build with every task set aside from landing; its pull request body is what says so.
- A change to a protected path no longer needs a spec with `risk: high`.
- A change to `factory/**`, `.claude/**`, `.github/**` or `REVIEW.md` now merges into `dev` with no verdict line and no owner
  review.
- That only a person merges to `main` is held by the skills' rule (build-spec rule 1), unless the owner adds a required
  approving review to the ruleset on `main`.
- The owner has no stop file; a build is stopped by telling its session.
- `promotion` lists only the spec changes whose commit carries a `Spec-Change:` trailer.
- `prove-red` is run by the builder and no longer by CI.
- The nightly and the retro run only while the owner's computer is on.
