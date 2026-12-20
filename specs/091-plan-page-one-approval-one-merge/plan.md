# Plan: spec 091, one plan page to approve, an automatic build, one merge to main

## Approach

Three features, built in the order the owner meets them: the page (OPS-100), the approval that covers the plan (OPS-101),
then the build that runs from that approval to one pull request (OPS-102). Every decision the build makes is a factory
command with tests; the two skills only call the commands in a fixed order, and doctor checks that the order is still there.

**Starts after spec 088 is on main.** `factory landable` reads 088's review state (`factory/review.mjs`), and tasks T-003 and
T-007 edit `factory/doctor.mjs` and its tests next to 088's checks. Building before that would mean building on an unmerged
stack. This spec is built with today's flow (one pull request per task, merged by the owner); it is the last one that is.

### The page (`factory/present.mjs`, new)

- `pageModel(root, id, inputs)` collects the facts: the spec's title, criteria and scenarios (`loadSpec`), the tasks
  (`loadTasks`), and two tables from `plan.md`, found by their headings `## Risks` and `## Test strategy`. Figures are one
  optional file, `specs/NNN-slug/figures.html`.
- `renderPage(model)` returns one HTML string with its styles inline: no script except the copy button's few lines, no
  request to another host. Every value from a file goes through one `esc()` before it joins the page.
- Refusals (AC-003), each naming what is missing, nothing written, exit 1: no `plan.md`; no `tasks.yaml`; `plan.md` without
  a Risks table; a task that names a criterion the spec does not have; a criterion no task names; a figures file that
  holds `<script`, an `on…=` attribute, `<iframe`, `<object`, `<embed`, `<link`, `<style` with `@import`, or any URL that is not a `#fragment`.
- The band at the top is chosen by the inputs, never by the page itself:
  - approval band (AC-002): `--evidence <file>` (the same JSON `approval check` reads) and `--pull-url <url>`. Not approved:
    a button that copies `approve spec NNN`, and the link. Approved: the approver, the commit, and no button.
  - result band (AC-005): `--result --report <file>`, where the file is `factory report NNN --json`. It lists each task's
    state, the differences, and the link to the pull request to main; an empty list reads "built as planned". A stop
    (AC-012) is rendered above everything else in the band.
- Output: `--out <file>`, default `.factory/pages/NNN/index.html` (ignored by git). Publishing is the agent's act.

### The planning skill ends with the page (AC-004)

`plan-spec` gains three closing steps: render with `factory present NNN`, publish the file with the artifact tools, write
`specs/NNN-slug/page.json` (`{ "url": …, "slug": … }`) and commit it. The template notes and the worked example (the 089
dry-run page) go in `references/`, so the skill body stays short. `doctor` gets `checkPlanPage`: the skill's Steps must
name `factory -- present`, a publish step, and `page.json`, in that order, after the compile step.

### The approval covers the plan (`factory/approval.mjs`)

- `planHashAt(root, ref, dir)`: sha256 over `plan.md` and `tasks.yaml` at a ref, `null` when either is missing.
- `recordSignal` adds `plan_hash` to a record when the pull request's head has both files; `formatRecord` writes it and
  `parseRecords` reads it (a malformed `plan_hash` drops the field, not the record). The marker stays `v: 1`: the gate on
  any base reads `hash` only, so old and new records are both valid to it.
- `approvalFromEvidence` returns the matching record's `commit` and `plan_hash` with `by` and `url`.
- `planDrift(root, record, dir)` (AC-007): compares `plan.md` and `tasks.yaml` now with `git show <commit>:<path>` and
  returns the changed files. `approval check` prints them as a notice and still exits 0; `factory report` lists them.
  Nothing in the gate changes: a changed plan never ends an approval, a changed spec still does.

### The build (`factory/build.mjs`, new; `factory/lib/gh.mjs`, new)

- Names: the build branch is `b/NNN-slug`; a task branch is `b/NNN-tXXX-short`, cut from the build branch, and its pull
  request targets the build branch. The last pull request is `b/NNN-slug` to main.
- **One change from the spec's note**: the build branch is cut from the approved commit (the `commit` of the approval
  record), not from main. The approved commit is main plus the spec and the plan, so the spec, the plan and the code reach
  main in one pull request, and GitHub marks the spec's pull request merged when that one merges. Cutting from main would
  need the spec's pull request merged first: a second merge. The gate already allows a new spec to arrive with its build.
- A task is **merged** when a commit on the build branch after the approved commit carries `Spec: NNN` and `Task: T-xxx`.
  That is read from git, so `next` and `report` need no state file of their own.
- `factory next NNN [--evidence <file>] [--branch <ref>]` (AC-008): refuses without an approval record that has a
  `plan_hash`; prints the stop if `stop.json` exists (AC-012); otherwise the first unmerged task in `tasks.yaml` order whose
  `depends_on` are all merged. It adds further ready tasks only when each has `parallel: true` and no two share a file
  glob. `done` when all are merged. `--json` for the skill.
- `factory stop NNN --reason <id> --task T-xxx --detail <text>` writes `specs/NNN-slug/stop.json`; the reasons are a fixed
  list: `review-limit`, `ci-red`, `file-outside-task`, `spec-change`. Clearing is deleting the file. It is a spec asset, so
  the gate does not ask a task to name it.
- `factory landable --pr <n> [--facts <file>] [--review-root <dir>]` (AC-009): the facts are the pull request's base and
  head and the `result` check of the head commit, from the file in tests and from `gh` otherwise; the review is 088's
  `checkLatest` for that head, read in the worktree the task was built in. Yes only when all three hold. A base that is the
  default branch is refused with "a human merges to main" before anything else is looked at.
- `factory report NNN [--json]` (AC-010): each task's state, then the differences: tasks added, dropped or reordered and
  plan files changed (against the approved commit), changed files no task names (the gate's own coverage function, over
  approved commit to head), criteria without a tagged test (the atlas's tag scan), and open review findings (088's state).
- `lib/gh.mjs` is the one place that runs `gh`: `api(path)` and nothing else, with the runner passed in so tests never
  reach the network. It offers the same `get`/`getAll` as the token client, so `candidatePulls` and `fetchEvidence` are
  reused as they are.

### The orchestrating skill (`.claude/skills/build-spec`, new) (AC-011)

A numbered checklist: `factory next`; start one builder (a subagent on a cheaper model, in its own worktree, running
`build-task` unchanged); when it reports, run `factory landable` and merge into the build branch only on a yes; repeat;
at `done`, run `factory report`, render and publish the result page, open the pull request to main and stop. The stop
conditions are a rule at the top, each with its `factory stop` reason. The builder's final message is a claim to check, not
proof. `doctor` gets `checkBuildSpec`: the five steps in order and the four stop reasons by name.

## Tasks

Seven tasks, one at a time, in id order. See `tasks.yaml`.

| Task  | What it delivers                                                     | Criteria       | Finishes |
| ----- | -------------------------------------------------------------------- | -------------- | -------- |
| T-001 | The page from the spec's files, and its refusals                     | AC-001, AC-003 |          |
| T-002 | The approval band and the result band                                | AC-002, AC-005 |          |
| T-003 | The planning skill ends with the page; doctor checks it              | AC-004         | OPS-100  |
| T-004 | The approval records a plan hash; a changed plan is reported         | AC-006, AC-007 | OPS-101  |
| T-005 | `factory next` and recorded stops                                    | AC-008, AC-012 |          |
| T-006 | `factory landable` and `factory report`                              | AC-009, AC-010 |          |
| T-007 | The orchestrating skill, doctor's check of it, and the changed rules | AC-011         | OPS-102  |

## Test strategy

Every test builds a small repository in a temp directory with `factory/test/helpers.mjs`, as the other factory tests do.
Each fails today because the command or the field does not exist.

| Criterion | Test                                                                                                                                                                         |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | Render a fixture spec; the page holds every criterion id, every task id with its files, each risk row, the figure; a title with `<b>` in it appears escaped                  |
| AC-002    | No evidence: the copy button with `approve spec 091` and the link. Evidence with an owner's record: approver and short commit, no button                                     |
| AC-003    | One case per refusal; each exits 1, names the missing thing, and the output file does not exist                                                                              |
| AC-004    | Doctor passes on the real skill; fails with the present step removed, and with publish moved before present                                                                  |
| AC-005    | A report with two differences renders both and the pull request link; an empty report renders "built as planned"                                                             |
| AC-006    | Record a comment on a head with plan and tasks: the record has `plan_hash`; without `tasks.yaml`: no field, record still valid                                               |
| AC-007    | Change `tasks.yaml` after the record: `approval check` exits 0 and names the file; change `spec.md`: exits 1                                                                 |
| AC-008    | Nothing merged: T-001. T-001 merged: T-002. Two ready parallel tasks with separate files: both; sharing a file: one. All merged: `done`. Record without `plan_hash`: refused |
| AC-009    | Yes for base = build branch, green `result`, passed review on the head. No for each one broken in turn. Base = main: refused with the human-merges message                   |
| AC-010    | A build with a dropped task, an unnamed file and an open finding lists all three and exits 1; a clean build prints none and exits 0                                          |
| AC-011    | Doctor passes on the real skill; fails with the landable step removed, with report before the build step, and with a stop reason missing                                     |
| AC-012    | `factory stop` writes the file; `next` prints the stop and no task; the result page shows the stop first; delete the file and `next` prints the task                         |

Rule ids added to `RULES` lists (`page-complete`, `figures-safe`, `plan-hash`, `plan-covered`, `stop-first`,
`main-is-human`, `landable`, `plan-page-step`, `build-spec-steps`) each get a `// @guard` test in the task that adds them.

## Risks

| Risk                                                                        | What the plan does about it                                                                                                                                        |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An agent merges to main                                                     | `landable` refuses a main base first; the skill opens that pull request and stops; the setup checklist asks the owner to protect main, which is the real guarantee |
| The page says something the files do not                                    | The renderer takes facts from the files only; the planner supplies figures and nothing else                                                                        |
| A figure carries a script or calls another host                             | The renderer refuses the file; negative tests for each refused construct                                                                                           |
| A value from a spec file breaks the page                                    | One `esc()` for every value; a test with markup in a title                                                                                                         |
| The approval record changes shape and an older gate rejects it              | The field is optional, the version stays 1, and a test parses a new record with the parser as it is on main                                                        |
| `next` trusts a trailer that a builder wrote on the wrong commit            | `landable` is checked before every merge, and the gate on the task's pull request already checks its files against its task                                        |
| The review state is in the builder's worktree, not the orchestrator's       | `landable --review-root`; the skill passes the builder's worktree; a missing state is "not run", never a pass                                                      |
| A stopped build is restarted by a new session that does not know it stopped | The stop is a committed file on the build branch; `next` prints it before anything else                                                                            |
| Doctor's own tests are slow on a laptop (they copy the repository)          | Fixed by 088; one more reason to build after it                                                                                                                    |
| The skill's text drifts from the commands                                   | Doctor checks the steps and their order; both checks have negative tests                                                                                           |
