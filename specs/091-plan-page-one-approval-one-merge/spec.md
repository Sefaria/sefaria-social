---
id: "091"
title: The owner approves one plan page, the build runs to the end, and one pull request merges to main
status: proposed
features: [OPS-100, OPS-101, OPS-102]
owner: "@Sefaria/sefaria-social-owners"
surfaces: []
risk: high
contract_impact: none
---

## Problem

The owner of this repository is the only human in the factory, and the factory asks for them too often. Spec 088 took one
approval comment, six requests to start work (the plan, then each of five tasks) and six merges in order, and to decide any of
it the owner read Markdown in pull requests. Almost all of the owner's judgement is used at the plan; after that they are
relaying "go on" and pressing merge.

The owner decided the direction in the session of 2026-12-16, after reading a proposal page and a dry run on spec 089:

1. The approval is made from a button on a plan page. For now the button copies the approval comment and opens the pull
   request; the comment on GitHub stays the record.
2. An agent may merge a task's pull request into the spec's build branch. A human approves every merge to main.
3. One approval covers the plan and the tasks as well as the spec.
4. One session orchestrates and starts one builder per task, one at a time unless the plan says otherwise.

Sign-off: the owner approves this spec, approves each plan page, and merges each build to main. Nothing else in the flow
waits for a person unless a stop condition below is met.

## Acceptance criteria

The plan page and the result page (OPS-100):

- AC-001 WHEN `factory present NNN` is run for a spec that has a plan and tasks THE SYSTEM SHALL write one self-contained
  HTML page that names every acceptance criterion, every task with its criteria and files, the risks from the plan, and the
  figures the planner supplied, taking every fact from the spec's files
- AC-002 WHEN the page is rendered for a spec that is not approved THE SYSTEM SHALL show an approval band with a button that
  copies `approve spec NNN` and a link to the spec's pull request; WHEN the spec is approved THE SYSTEM SHALL show who
  approved it and the commit instead of the button
- AC-003 WHEN `factory present NNN` is run for a spec with no plan, no tasks, or a task or criterion the page cannot place
  THE SYSTEM SHALL write nothing, name what is missing, and exit non-zero
- AC-004 WHEN the planning skill does not end with rendering the page, publishing it and recording its address in the
  spec's folder THE SYSTEM SHALL fail `factory doctor`
- AC-005 WHEN `factory present NNN --result` is run THE SYSTEM SHALL render the same page with a result band in place of
  the approval band: each task's state, the list from AC-010, and a link to the one pull request to main; with an empty list
  the band says the build went as planned

One approval that covers the plan (OPS-101):

- AC-006 WHEN an owner's approval of a spec is recorded on a pull request that holds the spec's plan and tasks THE SYSTEM
  SHALL record a hash of the plan and tasks next to the spec's content hash
- AC-007 WHEN the plan or the tasks change after that approval THE SYSTEM SHALL keep the spec approved, and report the
  changed files as a difference from the approved plan; a change to the spec or its scenarios still ends the approval, as
  today

The build, from approval to one pull request (OPS-102):

- AC-008 WHEN `factory next NNN` is run THE SYSTEM SHALL print the task to build next: the first task in the plan's order
  whose dependencies are merged into the build branch; more than one task only when each is marked parallel and no two share
  a file; `done` when every task is merged; and a refusal when the spec has no recorded approval that covers a plan
- AC-009 WHEN `factory landable` is asked about a task's pull request THE SYSTEM SHALL answer yes only if its base is the
  spec's build branch, CI's `result` passed on its head commit, and the independent review passed on that same commit; for a
  pull request whose base is the default branch it SHALL refuse and say that a human merges to main
- AC-010 WHEN `factory report NNN` is run THE SYSTEM SHALL print each task's state and the differences from the approved
  plan: tasks added, dropped or reordered, plan or task files changed since approval, files changed that no task names,
  criteria without a tagged test, and review findings left open; and exit zero with an empty list when there are none
- AC-011 WHEN the orchestrating skill does not name, in order, the next-task step, the build of one task, the landable check
  before a merge, the report and result page at the end, and the stop conditions THE SYSTEM SHALL fail `factory doctor`
- AC-012 WHEN a build stops (the review still blocks at its limit, CI is red after two fixes, a task needs a file outside its
  list, or the spec would have to change) THE SYSTEM SHALL record the stop with its reason, show it on the result page as
  the first thing, and `factory next NNN` SHALL print the stop instead of a task until a person clears it

## Out of scope

- A button that posts the approval itself. It needs a GitHub connector the owner's Claude can call, or a GitHub App; neither
  exists. The approval comment stays the only way to approve on GitHub. A later spec.
- Any automatic merge to the default branch, by any actor, under any condition.
- Who may approve and how an approval is checked (spec 087). This spec adds one recorded field and changes no rule.
- The independent review itself (spec 088) and its limit of three.
- Running builds in the cloud. The review runs on the owner's machine, so the build does.
- Parallel builders as the default. Tasks run one at a time unless the plan marks them.
- Retrying a stopped build automatically. A person clears a stop.
- Changing specs that are already built or in flight (088, 089). They finish under the old flow.

## Notes for the planner

- Depends on spec 088 being merged: `factory review check` is what AC-009 reads for "the review passed on that commit".
- The page: a deterministic renderer in the factory (`factory/present.mjs`, zero dependencies, like `atlas-build.mjs`). Facts
  come from `spec.md`, `acceptance.feature`, `plan.md` (its Risks and Test strategy tables) and `tasks.yaml`. The planner's
  figures are one optional file in the spec's folder (inline SVG only, no script; the renderer refuses a script or an
  external URL). The dry-run page for spec 089 is the worked example to copy, in the skill's `references/`. The skill stays
  short and puts its first action at the top; the template and example live in referenced files.
- Publishing is the agent's act (the artifact tools), not the factory's, so no test publishes. The address is recorded in
  `specs/NNN-slug/page.json` (`url`, `slug`), which is outside the content hash. Doctor checks the skill has the step
  (AC-004), as it checks the build skill's review step.
- The page is static and takes no input. Escape every value taken from a file before it joins the HTML.
- AC-006: `approval.mjs` records `{spec, hash, by, commit, …}` in its reply marker. Add `plan_hash` (sha256 over `plan.md`
  and `tasks.yaml` at the pull request's head, absent when either is missing). `spec-gate` keeps checking `hash` only. The
  marker has a version field; a record without `plan_hash` stays valid for the gate and means "no approved plan" to AC-008.
- AC-007 and AC-010 read the approved plan with `git show <commit>:<path>`, from the commit in the approval record.
- The build branch is `b/NNN-slug`, cut from the default branch. Task branches are cut from it and their pull requests
  target it. The last pull request is `b/NNN-slug` to the default branch. The gate must treat a task pull request into the
  build branch as it treats one into a milestone branch today; check `factory gate` and `ci.yml`'s triggers for base
  branches before planning.
- AC-009 takes its facts as input the tests can supply (a JSON of the pull request and its checks, as `metrics from-run`
  takes `--jobs-file`), and reads them with `gh` otherwise. The command decides; the skill runs `gh pr merge` only after a
  yes. A setup-checklist entry asks the owner to protect the default branch so that only a person can merge to it; that is
  the real guarantee, and this command is the agent's own check.
- AC-012: the stop is a file in the spec's folder on the build branch (committed, so it survives the session), with a
  reason from a fixed list. Clearing it is deleting the file, by a person or at a person's word.
- The orchestrating skill (`build-spec`): a checklist it works through to the end, treating a builder's final message as a
  report to check against `factory report`, never as proof. Builders are subagents on a cheaper model, each in its own
  worktree, each running the existing `build-task` skill unchanged. Start signal: after publishing the plan page the
  planning session checks `factory approval check NNN` at intervals for at most 24 hours; any later session starts with the
  skill by name.
- Documents to change in the tasks that complete each feature: `CLAUDE.md` ("How work flows" and the sentence "A human
  agrees to every spec and approves every merge", which becomes "every merge to main"), `docs/runbooks/working-in-the-factory.md`,
  `factory/README.md`, `docs/runbooks/setup-checklist.md`.
- `factory/**`, `.claude/**` and `.github/**` are protected paths, hence `risk: high`. New rule ids need `@guard` tests.
- Size: about seven tasks. If the plan needs more than eight, split at the feature line: OPS-100 and OPS-101 first, OPS-102
  as a second spec.
