---
name: build-spec
description: Builds every task of an approved spec, one builder per task, merging each task's pull request into the spec's build branch only when `factory landable` says yes, and ends with the result page and one pull request to the default branch for a person to merge. Use when a spec's plan page is approved (`factory next NNN` no longer refuses) and you are asked to build the spec, or by name in any later session. Do not use to build a single task (build-task), to plan or change a spec, to approve anything, or to merge into the default branch.
argument-hint: "NNN"
---

# Build an approved spec to one pull request

**Critical rules — read first**

1. Every decision is a factory command's answer (`next`, `landable`, `report`), never your opinion.
2. A builder's final message is a report to check against the repository and `factory report`, never proof.
3. You never merge into the default branch, never approve a spec, never edit `spec.md`, `acceptance.feature` or
   `specs/approvals.json`. You merge a task's pull request into the build branch only after `factory landable` says yes.
4. Stop when one of these holds, with its reason id exactly as `factory stop` takes it: `review-limit` (the independent
   review still blocks at its limit of three), `ci-red` (CI's `result` is red after two fixes), `file-outside-task` (a task
   needs a file outside its list), `spec-change` (the spec would have to change). On a stop: run
   `npm run factory -- stop NNN --reason <id> --task T-xxx --detail "<what happened>"`, commit and push `stop.json` on the
   build branch, render and publish the result page (step 7, without the pull request), tell the owner, and end. A person
   clears a stop by deleting the file.
5. If the independent reviewer cannot run at all (not installed, not signed in, usage limit), that is not a pass and not one
   of the four stops: pause, tell the owner why and when it can resume, and merge nothing unreviewed.

## Steps

1. Run `npm run factory -- next NNN --json`. `refused`: tell the owner what is missing and end. `stopped`: show the stop and
   end. `done`: go to step 7. On the first task, create the build branch `b/<spec folder name>` from the approved commit and
   push it.
2. Build ONE task: start one builder (a subagent on a cheaper model) that runs the `build-task` skill unchanged for
   `NNN/T-xxx`, on a task branch cut from the build branch, with its pull request against the build branch. One builder at
   a time in this checkout; when `next` handed out several tasks, each extra builder gets its own git worktree with
   dependencies installed.
3. When the builder reports, check its claims: the commits and changed files on its branch, and wait for CI's `result` on
   the pull request's head commit.
4. Run `npm run factory -- landable --pr <n>` (add `--review-root <dir>` when the builder worked in another worktree). On
   no, send the builder back with the reasons; a red `result` at most twice, then stop with `ci-red`.
5. Only when step 4 printed yes: `gh pr merge <n> --merge`, into the build branch.
6. Go back to step 1.
7. At `done`: open ONE pull request from the build branch to the default branch, then run
   `npm run factory -- report NNN --json --pull-url <its url>` into `.factory/report.json` and
   `npm run factory -- present NNN --result --report .factory/report.json`. Publish the page as the plan page was published,
   update `specs/NNN-slug/page.json`, and edit the pull request's body to link the result page and list the differences.
   Tell the owner and end. A person merges it.

## Start signal

After publishing the plan page, the planning session may run `npm run factory -- next NNN` at intervals for at most 24 hours
and start this skill when it stops refusing. Any later session starts it by name: `/build-spec NNN`.
