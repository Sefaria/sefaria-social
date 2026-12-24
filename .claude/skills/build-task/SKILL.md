---
name: build-task
description: Builds one task of a compiled work order, test-first, in this session, ending with verify, an independent Codex review and a PR. Use when a work order exists (specs/NNN-slug/workorder.json) and you are asked to build a task such as 012/T-003. Do not use without a compiled work order, for more than one task per session, or to approve a spec.
argument-hint: "NNN/T-xxx"
---

# Build one task

**Critical rules — read first**

1. Activate the task first: `node .claude/skills/build-task/scripts/activate.mjs NNN T-xxx`. The guard hook blocks product
   edits outside the active task's file globs; do not work around it (no shell redirects into product files).
2. Test first. Write the AC's test, tag it `// @ac NNN/AC-xxx` (and `// @feature AREA-NNN <name exactly as in the atlas>`),
   run it, and see it fail on an assertion. Then write the code.
3. Every commit carries trailers, the task with its spec number, so a pull request that names several specs is judged task
   by task: `git commit -m "<type>(<scope>): <summary>" --trailer "Spec: NNN" --trailer "Task: NNN/T-xxx"` (for 012/T-003:
   `--trailer "Spec: 012" --trailer "Task: 012/T-003"`).
4. If the task completes a feature: set its atlas entry to `built`, list the tagged test files in `tests`, and add a line to
   `docs/features/CHANGELOG.md`, in the same PR.
5. Finish with the `verify` skill. No PR on FAIL. Never flip a work-order AC to `passes: true` without CI evidence.
6. You are not your own reviewer. Codex, a different model, reviews every task before its PR (step 6); you never skip it and
   never write its result yourself. If the latest review is blocking and unanswered, stale, not run, or at the limit of
   six, the pull request is a draft (`gh pr create --draft`) whose body says which, first thing. A review that did not run
   is never described as passed.
7. A failure is yours to fix, in the code. Never weaken a test to pass: do not delete, skip or loosen one to get green.
   A file the task needs that is not in its list: add it to the task's `files` in `tasks.yaml` and run
   `npm run factory -- compile NNN --draft`. A spec that is wrong: change it first, in a commit of `spec.md` and
   `acceptance.feature` alone, with `--trailer "Spec: NNN" --trailer "Spec-Change: NNN <why, in one line>"` and no task trailer; then recompile, commit that, and build to it.
   Never remove a criterion, never change `risk`. Say each of these in the PR body.

## Steps

1. Read `specs/NNN-slug/workorder.json` (the task's files, ACs, verify commands) and `plan.md`.
2. Activate (rule 1). Run the task's verify commands once to record the baseline.
3. Red: tests for the task's ACs. Green: the smallest code that passes. Refactor with tests green.
4. Run the task's verify commands, then `npm run factory -- atlas` and `npm run factory -- gate --base origin/<base>`.
5. Run `/verify`. On FAIL, fix and verify again; nothing below happens on a FAIL.
6. Your last act before the PR, the independent review. Commit everything, then run
   `npm run factory -- review run --base origin/<base> --out .factory/review-evidence.md` with nothing else heavy running
   (allow 20 minutes). It prints one result:
   - `PASSED`: go on. Fix MEDIUM and LOW findings that are right; say in the PR body which you left and why.
   - `BLOCKING`: for each CRITICAL or HIGH finding, either fix it test-first, commit, re-run the checks the fix touches and
     run the review again, or, if the finding is wrong, answer it in the PR body with the reason.
   - `NOT RUN`: do the `fix:` it prints and run it again. If it cannot be fixed here (Codex not installed or not signed
     in), go on to a draft PR.
   - `LIMIT REACHED`: six reviews in a row were blocking. Stop fixing; go on to a draft PR that lists those findings.
7. Run `npm run factory -- review check` (it must name the commit you are about to push; `STALE` means review again), then
   open the PR against the milestone branch. Its body carries the `/verify` evidence block, the whole of
   `.factory/review-evidence.md`, and one line per earlier review round (commit, result, what changed). Rule 6 decides
   whether it is a draft.
8. Deactivate: `node .claude/skills/build-task/scripts/activate.mjs --clear`.
