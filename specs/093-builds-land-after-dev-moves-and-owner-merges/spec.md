---
id: "093"
title: A build lands on its own after dev moved under it, and after the owner merged a task past the review limit
status: proposed
features: [OPS-105, OPS-106]
owner: "@Sefaria/sefaria-social-owners"
surfaces: []
risk: high
contract_impact: none
---

## Problem

Spec 092 lets a finished build merge into `dev` when `factory landable` says yes. The build of spec 100 finished with CI
green on 2026-12-22 and `landable` said no, so the owner merged its pull request by hand. Nothing was wrong with the build;
two things the factory cannot tell apart caused the refusal.

First, specs 079 and 101 landed on `dev` while 100 was building, and the build's pull request conflicted with them. The
session merged `dev` into the build branch to resolve it. `factory report` then listed 33 files as "file outside every
task": every file of 079 and 101, which the build never wrote. The report compares the build branch with the approved
commit and does not know which changes came from the landing branch. Any build that overlaps another build landing first
ends the same way, and `/build-spec` does not say what to do when its pull request conflicts.

Second, task T-003 reached the limit of three blocking reviews. The last finding was fixed, but no fourth review may run,
so the owner read the fix and merged the task's pull request himself. The factory has no record of that, so the finding
stayed "open" and `landable` refused the build for it.

The owner decided on 2026-12-22: when a code owner merges a task's pull request after a review-limit stop, that merge is
the owner's acceptance of the task's open findings.

Sign-off: the owner approves this spec and its plan page.

## Acceptance criteria

What came from the landing branch is not a difference (OPS-105):

- AC-001 WHEN `factory report` compares a build branch with its approval and a file changed since the approved commit is
  named by no task THE SYSTEM SHALL NOT list it as a difference if its content at the tip of the build branch is the same
  as its content at the newest commit of the landing branch that the build branch contains, a file absent in both counting
  as the same.
- AC-002 WHEN such a file's content at the tip of the build branch is not the same as at that commit, or the build branch
  contains no commit of the landing branch newer than the approved commit THE SYSTEM SHALL list it as "file outside every
  task", as it does today.
- AC-003 WHEN the report leaves files out under AC-001 THE SYSTEM SHALL say how many, and from which commit of the landing
  branch, in `factory report`'s text, in its JSON and on the result page.
- AC-004 WHEN the build's pull request into the landing branch cannot be merged because of conflicts THE SYSTEM SHALL have
  `/build-spec` tell the session to merge the landing branch into the build branch, resolve only files that a task of the
  spec names, push, and run the checks again; and to stop with `file-outside-task` when a conflict is in a file no task
  names. `factory doctor` SHALL fail when the skill lacks this step.

The owner's merge accepts a task's findings (OPS-106):

- AC-005 WHEN a merged task's latest review is blocking or is not of the merged commit, and a `review-limit` stop naming
  that task was recorded on the build branch, and the task's pull request into the build branch was merged after that stop
  by a login listed in `factory/owners.json` THE SYSTEM SHALL list the task's findings in the report as accepted by that
  login, with the pull request's number, and SHALL NOT count them as differences that block `landable`.
- AC-006 WHEN any part of AC-005 does not hold (no `review-limit` stop was recorded for the task, the pull request was
  merged before the stop, or it was merged by a login that is not an owner) THE SYSTEM SHALL list the findings as open and
  `landable` SHALL refuse, as it does today.
- AC-007 WHEN the facts AC-005 needs cannot be read from GitHub THE SYSTEM SHALL treat the findings as open and say which
  fact was missing; it SHALL NOT pass on a missing fact.
- AC-008 WHEN the result page shows a build with accepted findings THE SYSTEM SHALL show each finding's text, who accepted
  it and the pull request, apart from the differences that block.
- AC-009 WHEN `/build-spec` stops with `review-limit` THE SYSTEM SHALL have the skill's message to the owner say that
  merging the task's pull request themselves accepts its open findings, and that deleting the stop then lets the build
  continue. `factory doctor` SHALL fail when the skill lacks this.

## Out of scope

- Raising or resetting the limit of three reviews, or letting a fourth review run.
- Recording a person's review by a command or a comment; the merge is the record.
- Telling a session's merge from the owner's when both use the owner's GitHub account. The session merges a task only on
  `landable: yes`, which it never gets while a review blocks; this spec does not add a second check of that.
- Rebasing a build branch, or merging the landing branch into it before a conflict exists.
- Promotion of `dev` to main (`factory promotion`), which is unchanged.
- The other differences (`plan-changed`, `task-added`, `criterion-untested` and so on), which are unchanged.

## Notes for the planner

- `factory/build.mjs`: `report` builds `differences`; the file check is the `changedFiles(root, a.commit, branch)` loop
  (`file-outside-tasks`), and `openFindings` reads `.factory/review.json` from each review root. `landable` refuses on any
  difference of a blocking kind (`LABELS`); `factory/present.mjs` lists the kinds for the result page.
- The landing branch is `landing` in `factory/branches.json`, read through `factory/lib/branches.mjs`; use
  `origin/<landing>`. "The newest commit of the landing branch that the build branch contains" is the merge base of the
  build branch's tip and `origin/<landing>`.
- A stop is `specs/NNN-slug/stop.json` on the build branch; its history (the commit that added it with
  `"reason": "review-limit"` and the task, and the commit that deleted it) is in git. The pull request's `mergedAt` and
  `mergedBy` come from GitHub the way `landable` already reads facts (`factory/lib/gh.mjs`); tests pass them with `--facts`.
- Owners are read as `owners()` in `build.mjs` does, from the default branch.
- The build of spec 100 is the worked example: pull requests 123 (task, merged by the owner after the stop at b9c6d15) and
  129 (the build), and the merge of `dev` at 4aa430a.
- `.claude/skills/build-spec/SKILL.md` and `factory/**` are protected paths; `docs/runbooks/working-in-the-factory.md` and
  `factory/README.md` describe the report and need the two changes.
- Every new rule needs a negative test in `factory/test/` (`npm run test:factory`), in the style of
  `acceptance-091.test.mjs` and `acceptance-092.test.mjs`.
