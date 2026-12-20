---
name: build-spec
description: Builds every task of an approved spec, one builder per task, merging each task's pull request into the spec's build branch only when `factory landable` says yes, then the build's one pull request into the landing branch (`dev`) the same way, and tells the owner. Use when a spec's plan page is approved (`factory next NNN` no longer refuses) and you are asked to build the spec, or by name in any later session. Do not use to build a single task (build-task), to plan or change a spec, to approve anything, or to open or merge a pull request into the default branch.
argument-hint: "NNN"
---

# Build an approved spec and land it on the landing branch

The branch names are in `factory/branches.json`: `default` (`main`, only a person merges to it) and `landing` (`dev`).

**Critical rules — read first**

1. Every decision is a factory command's answer (`next`, `landable`, `report`), never your opinion.
2. A builder's final message is a report to check against the repository and `factory report`, never proof.
3. You never merge into the default branch and never open a pull request into it, never approve a spec, never edit
   `spec.md`, `acceptance.feature` or `specs/approvals.json`. You merge a task's pull request into the build branch, and
   the build's pull request into the landing branch, only after `factory landable` says yes, pinned to the commit it
   checked. Never bypass branch protection (gh's admin override).
   You never pass `--facts` or `--evidence`: they exist for tests; the build reads the facts and the approval from GitHub.
4. Stop when one of these holds, with its reason id exactly as `factory stop` takes it: `review-limit` (the independent
   review still blocks at its limit of three), `ci-red` (CI's `result` is red after two fixes), `file-outside-task` (a task
   needs a file outside its list), `spec-change` (the spec would have to change). On a stop: run
   `npm run factory -- stop NNN --reason <id> --task T-xxx --detail "<what happened>"`, commit `stop.json` on the build
   branch with no `Task:` trailer and push it, so a later session in any checkout sees it; render and publish the result
   page (step 7, without the pull request), send the owner the lines of `npm run factory -- report NNN --notify` with the
   session's notification tool (print them when it has none), and end. A person clears a stop by deleting the file from
   the build branch.
5. If the independent reviewer cannot run at all (not installed, not signed in, usage limit), that is not a pass and not one
   of the four stops: pause, tell the owner why and when it can resume, and merge nothing unreviewed.
6. Builders work one at a time in this checkout, so their review state (`.factory/review.json`) is here. When `next` hands
   out several tasks, each extra builder works in its own git worktree with dependencies installed; pass that worktree as
   `--review-root <dir>` to both `landable` and `report`.

## Steps

1. Run `git fetch origin`, then `npm run factory -- next NNN --json`; it reads `origin/<build branch>`, so a local build
   branch left behind by a merge on GitHub needs no fast-forward here; one with commits origin lacks is refused until
   they are pushed. `refused`: tell the owner what is missing and end. `stopped`: show the stop and end. `done`: go to
   step 7. On the first task, create the build branch `b/<spec folder name>` from the approved commit and push it. Build
   from `origin/<build branch>`. Before the first builder of a session, when `origin/<landing>` exists and does not contain
   `origin/<default>` (`git merge-base --is-ancestor origin/<default> origin/<landing>` fails, as after a promotion),
   merge the default branch into the landing branch (an agent may merge into it, never into the default branch):
   `git switch -C <landing> origin/<landing>`, `git merge --no-edit origin/<default>`, `git push origin <landing>`. If
   the merge conflicts or the push is refused, tell the owner and end.
2. Build ONE task: start one builder (a subagent on a cheaper model) that runs the `build-task` skill unchanged for
   `NNN/T-xxx`, on a task branch cut from `origin/<build branch>`, with its pull request against the build branch.
3. When the builder reports, check its claims: the commits (each with `Spec: NNN` and `Task: NNN/T-xxx` trailers) and
   changed files on its branch, and wait for CI's `result` on
   the pull request's head commit.
4. Run `npm run factory -- landable --pr <n>` (with `--review-root <dir>` for a builder in another worktree). It prints
   `landable: yes` or no, and the `head_sha` it checked. On no, send the builder back with the reasons; a red `result` at
   most twice, then stop with `ci-red`.
5. Only when step 4 printed `landable: yes`: `gh pr merge <n> --merge --match-head-commit <head_sha>`, with the `head_sha`
   step 4 printed, into the build branch. If GitHub refuses because the head moved, run step 4 again.
6. Go back to step 1.
7. At `done`: fetch, check out the build branch fast-forwarded to `origin/<build branch>`. If `origin/<landing>` does not
   exist, push the build branch, tell the owner the landing branch must be created (`docs/runbooks/setup-checklist.md`),
   and end: no pull request. Otherwise open ONE pull request from the build branch into the landing branch (number `<pr>` below), then run
   `npm run factory -- report NNN --json --pull-url <its url>` (with each `--review-root` step 4 used) into
   `.factory/report.json` and `npm run factory -- present NNN --result --report .factory/report.json`. Publish the page as
   the plan page was published, update `specs/NNN-slug/page.json`, and edit the pull request's body to link the result
   page and list the differences.
8. Wait for CI's `result` on that pull request's head commit, then run `npm run factory -- landable --pr <pr>` (with each
   `--review-root` step 4 used) for the build's pull request into the landing branch. On no, merge nothing: send the owner
   the reasons it printed and end.
9. Only when step 8 printed `landable: yes`: `gh pr merge <pr> --merge --match-head-commit <head_sha>`, with the `head_sha`
   step 8 printed, into the landing branch. If GitHub refuses because the head moved, run step 8 again.
10. Run `git fetch origin`, then send the owner the lines of `npm run factory -- report NNN --notify` with the session's
    notification tool, or print them when it has none. End. A person promotes the landing branch to the default branch.

## Start signal

After publishing the plan page, the planning session may run `npm run factory -- next NNN` at intervals for at most 24 hours
and start this skill when it stops refusing. Any later session starts it by name: `/build-spec NNN`.
