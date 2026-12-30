---
name: build-task
description: Builds one task of a spec's plan, test-first, in this session, ending with verify, a review in a fresh session and a pull request into the build branch. Use when a spec's plan.md lists the task and you are asked to build it, such as 012/T-003. Do not use for more than one task per session, to plan or change a spec, or to merge into the landing or default branch.
argument-hint: "NNN/T-xxx"
---

# Build one task

**Critical rules — read first**

1. Test first. Write the test for each acceptance criterion of the task, tag it `// @ac NNN/AC-xxx` (and
   `// @feature AREA-NNN <name exactly as in the atlas>`), run it, and see it fail on an assertion, not on a missing import.
   Then write the code.
2. Every commit carries the spec's trailer: `git commit -m "<type>(<scope>): <summary>" --trailer "Spec: NNN"`. No
   branch, commit or pull request of a task names the Shortcut story (`sc-…`): the board would take its merge for the landing.
3. If the task completes a feature: set its atlas entry (`docs/features/features.json`) to `built`, list the tagged test files
   in `tests`, and add a line to `docs/features/CHANGELOG.md`, in the same pull request.
4. You are not your own reviewer. The `review` skill has a fresh session review the change; you never skip it and never write
   its result yourself.
5. A failure is yours to fix, in the code. Never weaken a test to pass: do not delete, skip or loosen one to get green. A
   spec that is wrong is changed first, in a commit of `spec.md` and `acceptance.feature` alone, with
   `--trailer "Spec: NNN" --trailer "Spec-Change: NNN <why>"`. Never remove a criterion, never change `risk`. Say each of
   these in the pull request body.

## Steps

1. Read the task in `specs/NNN-slug/plan.md` (`## Tasks`), the criteria it proves in `spec.md` and `acceptance.feature`, and
   the rules for the paths you will touch. Cut a task branch `t/NNN-T-xxx` from the build branch (`origin/<build branch>`).
2. Red: write the tests for the task's criteria and see each fail on an assertion.
3. Commit the tests, then run `npm run factory -- prove-red --base origin/<build branch>` (it reads committed changes only);
   it must pass before any code.
4. Green: the smallest code that passes. Refactor with the tests green.
5. Run the task's verify commands from `plan.md`, then `npm run factory -- atlas` and `npm run factory -- check NNN`.
6. Run the `verify` skill. On FAIL, fix and verify again; nothing below happens on a FAIL.
7. Commit everything, push, and open a draft pull request into the build branch
   (`gh pr create --draft --base <build branch>`). Its body carries the `/verify` evidence block and each spec change with its
   reason.
8. Run the `review` skill on that pull request. For each blocking finding, fix it test-first, commit, push, run again the
   checks the fix touches, and review again; a finding that is wrong is answered in the pull request body with the reason.
   After six blocking reviews in a row, leave it a draft, stop and report it.
9. Add the last review's result and its open findings to the body, mark the pull request ready (`gh pr ready`), wait for CI's
   `result` on its head commit and fix what is red. Never merge it: build-spec merges on a passed `result` and review.
