---
id: "095"
title: A spec is built to completion by skills, two hooks and CI, with no approval step
status: proposed
features: [OPS-111]
owner: akiva10b
surfaces: []
risk: high
contract_impact: none
---

## Problem

This repository and Sefaria/torah-wiki share one factory: the wiki's was copied from here on 23 December 2026. The wiki's has
since been cut to the parts that caught defects (its spec 100), and builds flow faster there. The owner wants the factory here to
work exactly as it does there. This spec is that port: the same commands, hooks, skills and rules, with only the values that name
this repository changed.

## Acceptance criteria

- AC-001 WHEN a session starts in the repository THE SYSTEM SHALL register exactly two hooks, `post-edit-check` after an edit
  and `stop-verify` on stop, and SHALL block no edit of any file: `guard-paths` does not exist
- AC-002 WHEN the `stop-verify` hook runs in a session where `TEST_DATABASE_URL` is not set THE SYSTEM SHALL run typecheck, lint on
  the changed files and the related tests of the `unit` and `factory` projects only, and SHALL not report a test of the
  `integration` or `e2e` project as failed
- AC-003 WHEN CI runs on a pull request THE SYSTEM SHALL make `result` depend on `static`, `unit`, `integration`, `build`,
  `container`, `contract` and `e2e-harness` only (the last two test this product and have no counterpart in the wiki), and
  `ci.yml` SHALL have no `spec-gate`, `prove-red` or `metrics` job and write nothing to the `factory-data` branch
- AC-004 WHEN the repository's workflows are listed THE SYSTEM SHALL have `ci.yml`, and for the product `release.yml`, `deploy.yml` (spec 102) and
  `e2e-reader.yml`, and no other: no approval recorder, no agent review, agent QA or security review lane, no nightly and no
  retro workflow
- AC-005 WHEN `npm run factory -- help` is run THE SYSTEM SHALL list `check`, `risk-files`, `prove-red`, `atlas`,
  `atlas:build`, `promotion` and `doctor` and no other command, and any other command SHALL exit with "unknown command"
- AC-006 WHEN `npm run factory -- check NNN` is run THE SYSTEM SHALL fail and name the criterion when a criterion of the spec
  has no scenario tagged with it, and with `--built` SHALL also fail and name it when a criterion has no test tagged
  `@ac NNN/AC-xxx`, or when a feature the spec lists is not `built` in the atlas or has no tagged test
- AC-007 WHEN `npm run factory -- risk-files --base <ref>` is run THE SYSTEM SHALL print every changed file under
  `app/src/server/auth/**`, `app/src/server/webhooks/**`, `app/src/server/db/migrations/**`,
  `packages/host-contract/pinned/**` and `packages/relay/wrangler.toml`, and every test file that exists on the base and lost or
  changed a line, one per line, and nothing else
- AC-008 WHEN a spec is approved, by its story being in Ready (spec 096), THE SYSTEM SHALL ask for no other approval: nothing under `factory/`, `.claude/` or
  `.github/` reads `specs/approvals.json` or a `workorder.json`, `factory/owners.json` does not exist, and no skill, rule or
  document tells an agent to wait for another approval or to ask the owner for one
- AC-009 WHEN the `build-spec` skill is run for a spec THE SYSTEM SHALL instruct the agent to build every task test-first, to
  run `prove-red` for each task's new tests, to have each task reviewed with the `review` skill, to fix every blocking finding,
  to merge a task only on a passed `result` and a passed review, to run `check NNN --built` and the `security-review` skill
  once before landing, to merge the finished build into the landing branch, and never to merge into or open a pull request
  into the default branch
- AC-010 WHEN the `review` skill is run THE SYSTEM SHALL instruct the agent to start a fresh read-only session that did not
  write the change, to review the diff against `REVIEW.md`, to give for every file `risk-files` prints one verdict, `sound` or
  `unsound` with a reason, and to count a missing or `unsound` verdict as a blocking finding
- AC-011 WHEN the `build-spec` skill meets a change the spec did not foresee THE SYSTEM SHALL instruct the agent to stop and ask
  the owner only for the cases the skill lists (a new service, data store or outside system; a breaking change to the public
  API; a change to who can see what; a change to what a person using the app sees happen), and for every other change to go
  on, change the spec or the plan in a commit of its own and record it
- AC-012 WHEN a build lands THE SYSTEM SHALL have, in the body of its pull request into the landing branch, each change made to
  the spec with its reason, each task not built with its reason, each file `risk-files` prints with its verdict, each review
  finding left open, and the security review's findings
- AC-013 WHEN the nightly and the weekly retro are due THE SYSTEM SHALL run them as scheduled tasks of the Claude app on the
  owner's computer, from the prompts `docs/automations/nightly.md` and `docs/automations/retro.md`, with no API key and no
  repository secret; the nightly runs the whole suite three times, the dependency audit and `doctor`, and opens one issue only
  when something failed or gave mixed results; the retro reads the week's merged pull requests and their bodies and opens one
  pull request into the landing branch with `docs/retros/YYYY-Www.md`
- AC-014 WHEN `npm run factory -- doctor` is run after this spec THE SYSTEM SHALL pass: both hooks are registered and present,
  every rule that remains has a negative test, and no file under `docs/`, `.claude/`, `CLAUDE.md` or `REVIEW.md` names a
  command, hook, workflow, skill or file that this spec removed, but for records of what was: `docs/decisions/`,
  `docs/retros/`, `docs/plans/`, the atlas's changelog and one-off scripts, `docs/runbooks/morning-summary.md`, and
  `docs/PLAN.md`, whose section 5 points to `docs/factory-design.md` instead

## Out of scope

- Any change to the product (`app/`, `packages/`, `harness/`, `e2e/`) or to a product spec.
- The release workflow, the job against the real reader and the relay, contract and harness jobs of CI: they test and ship this
  product and have no counterpart in the wiki. They stay, without their lines to the metrics store.
- `e2e/qa/` and the `qa:*` scripts: the demo and the integration tests use them. Only the agent QA lane goes.
- The deny rules in `.claude/settings.json`: they are the owner's permission settings. AC-014 does not count them.
- Promotion of the landing branch to `main`: a person does it.
- The specs being built when this lands: see `plan.md`, "Open builds".

## Notes for the planner

- The source is Sefaria/torah-wiki, its spec 100 (merged into its `dev`). Its `audit.md` says why each part went.
- Specs 100 and 101 are product specs here, so the wiki's specs 100 and 101 are 095 and 096 in this repository.
- The files the old factory read (`specs/approvals.json`, and `workorder.json`, `tasks.yaml` and `page.json` of each spec) are left
  in place, read by nothing; deleting them is a step for the owner in `docs/runbooks/setup-checklist.md`.
