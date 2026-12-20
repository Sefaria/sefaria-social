---
id: "092"
title: A finished build is merged into dev without a person, and a person promotes dev to main
status: proposed
features: [OPS-102, OPS-103, OPS-104]
owner: "@Sefaria/sefaria-social-owners"
surfaces: []
risk: high
contract_impact: none
---

## Problem

Spec 091 ends a build at one pull request and waits for the owner to merge it. The owner's goal, stated on 2026-12-20, is
one step further: after a spec is shaped and its plan approved, the work is built, checked and merged into a `dev` branch
with nobody pressing a button, and the owner is pulled in only when something needs a decision. Main stays a branch only
a person merges to.

Three things are missing. There is no `dev` branch and nothing in the factory knows one. `factory landable` (091) answers
only for a task's pull request into the build branch. And a pull request from `dev` to main would carry several specs, whose
`Task: T-001` trailers the gate cannot tell apart.

The owner decided on 2026-12-20: specs are still shaped in a session with the owner (intake does not change); the build's
pull request targets `dev` and the orchestrator merges it; a person promotes `dev` to main.

Sign-off: the owner approves this spec and each plan page, clears stops, and merges each promotion to main.

## Acceptance criteria

Where builds land (OPS-103):

- AC-001 WHEN the factory needs the name of the branch that builds land on or of the default branch THE SYSTEM SHALL read
  both from one file in the factory, and `factory doctor` SHALL fail when that file is missing or malformed, or when CI's
  workflow does not run on pushes to the landing branch
- AC-002 WHEN `factory landable` is asked about a pull request from a spec's build branch into the landing branch THE SYSTEM
  SHALL answer yes only if every task of the spec is merged into the build branch, no stop is recorded, CI's `result` passed
  on the head commit, and `factory report` lists none of: a changed file no task names, a criterion without a tagged test,
  an open review finding of CRITICAL or HIGH severity, a dropped task; each reason for a no is printed
- AC-003 WHEN the default branch is not protected so that a change needs a pull request THE SYSTEM SHALL answer no to
  `factory landable` for the landing branch and say which setting is missing
- AC-004 WHEN `factory landable` is asked about any pull request into the default branch THE SYSTEM SHALL refuse and say
  that a person merges to main, as in spec 091, whatever the head branch is

The build runs to the landing branch (OPS-102, changed):

- AC-005 WHEN the orchestrating skill does not name, after the report and result page, the landable check for the landing
  branch, the merge only on a yes, and the message to the owner at a landing and at a stop THE SYSTEM SHALL fail
  `factory doctor`
- AC-006 WHEN a build lands or stops THE SYSTEM SHALL print, from `factory report NNN --notify`, one message of at most
  three lines for the owner: the spec, what happened (landed, or the stop and its reason), and the address of the result page

Promotion to main (OPS-104):

- AC-007 WHEN `factory promotion` is run THE SYSTEM SHALL print the specs whose tasks are on the landing branch and not on
  the default branch, whether CI's `result` passed on the landing branch's head, and whether the landing branch contains the
  default branch's head; it SHALL exit non-zero when `result` did not pass or the default branch is not contained
- AC-008 WHEN a commit's trailer names a task with its spec (`Task: 091/T-001`) THE SYSTEM SHALL judge that task against
  that spec's work order in `factory gate`, so a pull request that names several specs passes when each task is qualified
  and each spec is approved; an unqualified task that several named specs have stays a failure, as today
- AC-009 WHEN the build skill does not tell the builder to write the task trailer with its spec number THE SYSTEM SHALL
  fail `factory doctor`

## Out of scope

- Any merge to the default branch by an agent. `factory promotion` reports; a person opens or merges the promotion.
- Creating the `dev` branch, protecting branches, and giving the agent its own GitHub identity. These are settings only the
  owner can change; this spec adds them to the setup checklist and checks one of them (AC-003).
- Deploying `dev` anywhere.
- Intake from a ticket system. Specs are shaped in a session with the owner until the owner decides otherwise.
- Sending the message of AC-006. The command prints it; the skill sends it with whatever notification tool the session
  has, and prints it to the session when it has none.
- Fixing or quarantining flaky product tests. A red `result` stops a build under spec 091's stop conditions.
- Changing who approves a spec or how (spec 087), the review (spec 088), or the plan page (spec 091).

## Notes for the planner

- Depends on spec 091 (`factory/build.mjs`: `next`, `landable`, `report`, `stop`; the `build-spec` skill). Build it on top
  of 091's build branch or after 091 is on main; AC-002 and AC-006 extend functions 091 creates.
- AC-001: `factory/branches.json`, `{ "default": "main", "landing": "dev" }`, with a schema. Everything that names `main`
  today as a literal in 091's new code reads it from here. `ci.yml` gains `dev` under `on.push.branches`; pull requests into
  any base already run CI. Doctor's existing workflow checks are the place for the new check.
- AC-002: the build branch is still cut from the approved commit, and the spec's pull request now targets the landing
  branch, so the approved commit descends from `dev`. Task pull requests into the build branch are unchanged.
- AC-003 and the `result` fact take their input as 091's `landable` does: a JSON file in tests (`--facts`), `gh api`
  otherwise (`repos/{owner}/{repo}/branches/<default>/protection`, or rulesets). "Needs a pull request" is the one setting
  checked; who may merge is the owner's ruleset and cannot be proved from here. Say so in the output.
- AC-006: `--notify` formats; it does not send. Plain text, no markup, the page address from `page.json`.
- AC-007: specs on the landing branch are read from `Spec:` trailers in `default..landing`. The promotion pull request is
  `dev` to `main`; after it merges with a merge commit, `dev` does not contain main's head until main is merged back, which
  the orchestrating skill does at the start of the next build (an agent may merge into `dev`).
- AC-008: `gate.mjs` already parses `NNN/T-xxx`; check that coverage, approval evidence (`candidatePulls` and its
  `MAX_PULLS`) and `prove-red` hold for a pull request with three specs, and raise the limit if it truncates. Tests build
  a repository with two specs that both have T-001.
- AC-009: one line in `build-task`'s rule 3 and its commit example; doctor's `checkBuildReview` neighbours it.
- Documents: `CLAUDE.md` ("How work flows": builds land on `dev`; "a human approves every merge to main" stays),
  `docs/runbooks/working-in-the-factory.md`, `docs/runbooks/setup-checklist.md` (create `dev`; require `result` on it;
  protect main; a machine account or GitHub App for the agent that can write to `dev` and not to main), `factory/README.md`,
  and the `shape-spec` and `plan-spec` skills (a spec's pull request targets the landing branch).
- `factory/**`, `.claude/**` and `.github/**` are protected paths, hence `risk: high`. New rule ids need `@guard` tests.
- Size: about five tasks.
