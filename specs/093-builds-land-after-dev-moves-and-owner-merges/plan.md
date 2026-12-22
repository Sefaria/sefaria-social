# Plan: spec 093, a build lands on its own after dev moved under it, and after the owner merged a task past the review limit

## Approach

`factory landable` refuses a finished build when `factory report` lists a blocking difference. Two of those differences
were wrong for the build of spec 100: files that came from `dev`, and a finding the owner had already accepted by merging
the task. Both are fixed inside `report`, so `landable` needs no rule of its own: it keeps refusing on what `report` lists,
and `report` stops listing these two. The skill gains two instructions, and doctor checks they are there.

Nothing here lets an agent merge more than before. Each new rule only removes a difference when a fact proves it, and a
fact that cannot be read leaves the difference in place.

### What came from the landing branch (`report`, in `factory/build.mjs`) (AC-001, AC-002, AC-003)

- `report` already walks `changedFiles(root, a.commit, branch)` and lists every file no task names. Before listing one, it
  now asks where the file's content came from.
- The landing commit is `git merge-base <build branch tip> origin/<landing>`, with `<landing>` from
  `factory/lib/branches.mjs`. It is used only when it exists and the approved commit is an ancestor of it and not the same
  commit: that is "the build branch contains a commit of the landing branch newer than the approved commit". Otherwise
  nothing is left out, as today.
- A file is left out when its blob at the tip of the build branch is the same as its blob at the landing commit
  (`git rev-parse <ref>:<path>`), or it is absent at both. A file the build changed after the merge has another blob and
  is listed as before. A renamed file is checked under its new path, and its old path as a deletion.
- The report gains `from_landing`: `null`, or `{ "count": 33, "commit": "<sha>" }`. The text output adds one line
  (`33 file(s) left out: unchanged from origin/dev at 8c8d750`). `reportProblems` in `factory/present.mjs` accepts the
  optional field and the result page prints the same sentence under the differences. A report without the field is still
  valid, so result pages of earlier builds render again unchanged.
- The files a task names are not touched by this rule: they were never differences.

### The conflict step (`.claude/skills/build-spec/SKILL.md`, `factory/doctor.mjs`) (AC-004)

- Step 8 of the skill (wait for `result`, then ask `landable`) gains the case of a pull request that cannot be merged
  because of conflicts: `git merge origin/<landing>` into the build branch, resolve only files a task of the spec names,
  commit with `Spec: NNN` and no `Task:` trailer, push, and go back to the start of step 8. A conflict in a file no task
  names is the stop `file-outside-task`.
- `checkBuildSpec` in doctor (rule `build-spec-steps`) fails when the landing steps do not say this: the merge of the
  landing branch, "only files a task names", and the stop.

### The owner's merge (`report`, `factory/lib/gh.mjs`) (AC-005, AC-006, AC-007)

`openFindings` decides per merged task. For a task whose latest review is blocking, or is a pass that is not of the merged
commit, `report` now checks three facts. All three must hold; then the task's findings go to a new list `accepted`
instead of `differences`.

1. A `review-limit` stop naming the task was recorded on the build branch. Read from git: the commits on the build branch
   since the approved commit that added `specs/NNN-slug/stop.json`, each read at that commit with `readStop`. A stop
   deleted since still counts; that is the usual case.
2. The task's pull request into the build branch was merged after that stop. The pull request is the merged one whose base
   is the build branch and whose merge commit, on the build branch, brings in the task (`mergedTasks` between the merge
   commit's parents). "After" is read from git, not from clocks: the commit that recorded the stop is an ancestor of the
   merge commit.
3. It was merged by an owner. `merged_by.login` of that pull request, read from GitHub (`GET /pulls/{n}`), is in
   `factory/owners.json` as `owners()` reads it from the default branch.

- `factory/lib/gh.mjs` stays read-only. `build.mjs` gains `taskMerges(gh, branch)`: the closed pull requests into the
  build branch with their number, merge commit and who merged them. It is asked only when a task has a finding and a
  recorded `review-limit` stop, so a build with clean reviews makes no new request.
- Tests pass these facts as a file, `--merges <file>`, on `report` and `landable`, as `--facts` and `--evidence` are
  passed today. The skill's rule 3 and doctor's check forbid a session all three.
- When any fact is missing (gh fails or is not signed in, the pull request is not found, `merged_by` is absent, the stop's
  commit is not in the repository), the findings stay in `differences` and the detail ends with which fact was missing.
  A missing fact is never a pass (guard `build/accepted-needs-facts`, with a negative test per fact).
- An accepted finding is `{ task, detail, by, pull }`. The report's JSON gains `accepted` (a list, empty when there is
  none); the text output prints them under their own heading. `landable` prints each as a `notice:` line and does not
  refuse for it.

### The result page and the stop message (`factory/present.mjs`, the skill, doctor) (AC-008, AC-009)

- `reportProblems` accepts the optional `accepted` list and refuses a malformed entry by name. The result band shows
  "Accepted by an owner" as its own list after the differences: the finding's text, `@login`, and the pull request's
  number. A build whose only findings are accepted says so; it does not say "built as planned".
- Rule 4 of the skill (what to do on a stop) says, for `review-limit`: the message to the owner states that merging the
  task's pull request themselves accepts its open findings, and that deleting the stop then lets the build continue.
  Doctor fails when the stop rule lacks that sentence.
- `docs/runbooks/working-in-the-factory.md` and `factory/README.md` describe both changes where they describe the report
  and the stops.

## Tasks

Four tasks, one after another: they share `build.mjs`, `present.mjs`, the skill and one acceptance test file.

1. T-001 `report` leaves out what came from the landing branch and says so (text, JSON, result page).
2. T-002 the skill's conflict step, and doctor's check of it. Completes OPS-105.
3. T-003 `report` lists an owner's accepted findings apart, and `landable` does not refuse for them.
4. T-004 the result page shows accepted findings, the stop message says what the owner's merge means, doctor checks it.
   Completes OPS-106.

Every task lists `docs/features/features.json`, because the atlas check requires each tagged test to be listed there.

## Test strategy

All acceptance tests are in `factory/test/acceptance-093.test.mjs`, run through the CLI on fixture repositories as
`acceptance-092.test.mjs` does, so they load on the merge base and fail there on an assertion.

| Criterion | Test, and why it fails today                                                                                                                                                                                                                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | A fixture build branch merges a landing branch that added, changed and deleted files no task names; `report` exits 0 with no `file-outside-tasks`. Today it lists each of them.                                                                                                                                              |
| AC-002    | The same fixture with one of those files changed again on the build branch, and a second fixture with no merge of the landing branch: `report` lists the file. A second assertion in each test (the `from_landing` field is present) fails today.                                                                            |
| AC-003    | `report` prints the "left out" line, its JSON has `from_landing` with the count and the commit, and `present --result` shows the sentence. Today none of the three exists.                                                                                                                                                   |
| AC-004    | Doctor passes the real skill and the skill contains the conflict step; doctor fails, naming the step, when the step is replaced. Today the skill lacks the step and doctor does not look for it.                                                                                                                             |
| AC-005    | Fixture: a blocking review of T-001, a `review-limit` stop committed then deleted, a merge of the task after it, `--merges` naming an owner. `report` lists the finding under `accepted` and `landable` says yes. A second fixture does the same for a pass that is not of the merged commit. Today both are `finding-open`. |
| AC-006    | Three fixtures, one per missing part (no stop, merged before the stop, merged by a login that is not an owner): the finding is open and `landable` says no. Each also asserts the JSON has an `accepted` list that is empty, which fails today.                                                                              |
| AC-007    | `--merges` without `merged_by`, and a fake `gh` that fails: the finding is open and its detail names the missing fact. Today the detail has no such text.                                                                                                                                                                    |
| AC-008    | `present --result` on a report with `accepted` shows the heading, the finding, the login and the pull request number, outside the list of differences. Today `present` ignores the field.                                                                                                                                    |
| AC-009    | Doctor passes the real skill, whose stop rule has the sentence; doctor fails, naming it, when the sentence is replaced. Today neither holds.                                                                                                                                                                                 |

## Risks

| Risk                                                                                                             | What the plan does about it                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A build session edits a file no task names while resolving a conflict, and the rule hides it.                    | Only a file whose content is exactly the landing branch's is left out. Any edit gives the file another blob, so it is listed. Tested in AC-002.                                                                                        |
| The merge base is not the commit the files came from (two merges of the landing branch, or a criss-cross merge). | `git merge-base` gives the newest landing commit the build contains; files from an older merge that the landing branch changed since differ and are listed, which errs towards refusing.                                               |
| A session's merge is counted as the owner's, because sessions use the owner's GitHub login.                      | Out of scope in the spec. A session merges a task only on `landable: yes`, which a blocking review never gives; acceptance also needs the recorded `review-limit` stop, which ends the session. The plan page says this limit plainly. |
| A fact from GitHub is missing or wrong and a finding is dropped.                                                 | Three facts, all required; each missing fact keeps the finding open and is named (AC-007, guard with negative tests). The login is compared with `factory/owners.json` read from the default branch, not from the build branch.        |
| `--merges` becomes a way for a session to claim an owner's merge.                                                | Same rule as `--facts` and `--evidence`: the skill forbids it and doctor fails a skill that passes it.                                                                                                                                 |
| Older result pages stop rendering because the report's shape changed.                                            | Both new fields are optional in `reportProblems`; a test renders a report without them.                                                                                                                                                |
| The change to the skill breaks doctor's existing step-order checks.                                              | The conflict case is added inside step 8 and the stop sentence inside rule 4; no step is added or renumbered. Doctor runs in every task's verify.                                                                                      |
