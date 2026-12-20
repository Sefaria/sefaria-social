# Plan: spec 092, a finished build is merged into dev, and a person promotes dev to main

## Approach

Spec 091 ends a build at a pull request and stops. This spec adds one more answer the factory can give ("this finished
build may merge into `dev`") and the three things that answer needs: a place that names the branches, a trailer that
tells specs apart when several reach main together, and a report of what a promotion would carry. As in 091, every
decision is a factory command with tests; the skills only call the commands in order, and doctor checks the order.

Built after 091 is on main, with `/build-spec`, as its first real run. Until T-005 lands, the build of this spec itself
ends as 091 says: one pull request to main that the owner merges.

### The branch names (`factory/branches.json`, new) (AC-001)

- `factory/branches.json` is `{ "default": "main", "landing": "dev" }`, with `factory/schemas/branches.schema.json`.
  `factory/lib/branches.mjs` exports `loadBranches(root)`: it validates the file and throws a `FactoryError` naming the file
  when it is missing or malformed. The two names must differ.
- `factory/build.mjs` stops holding `"main"`: `DEFAULT_BRANCH` and `DEFAULT_REF` become reads of `loadBranches`. The default
  `--base` of `gate` and `prove-red` (`origin/main`) is the same read.
- `ci.yml` gains the landing branch under `on.push.branches`. Pull requests into any base already run CI.
- Doctor gets `checkBranches` (rule `landing-branch`): the file loads, and `ci.yml`'s push branches hold both names.

### Landing (`factory landable`, extended) (AC-002, AC-003, AC-004)

`landable` gains a second kind of pull request. It is chosen by the base, in this order:

1. Base is the default branch: refused with "a person merges to main", before anything else is read, whatever the head
   is. This is 091's rule, unchanged; a test adds a head of `dev`.
2. Base is a build branch: a task's pull request, exactly as in 091.
3. Base is the landing branch and the head is a spec's build branch: the new answer. Yes only when all of these hold, and
   each one that does not is printed:
   - every task of the plan is merged into the build branch ("task not merged");
   - no stop is recorded, read as `next` reads it ("stopped");
   - CI's `result` is `success` on the head commit ("result did not pass");
   - `report` for the build lists none of: a changed file no task names, a criterion without a tagged test, an open
     CRITICAL or HIGH review finding, a dropped task. A changed plan file, an added task or a reordered task is printed as
     a notice and does not block: 091 already says a changed plan is reported, not refused;
   - the default branch needs a pull request (AC-003).
4. Any other base: no, naming the base.

- The facts gain one field, `default_protection`: `{ "pull_request": true|false }`, or `null` when it could not be read.
  From `--facts` in tests; otherwise `pullFacts` asks `gh api repos/{owner}/{repo}/rules/branches/<default>` (rulesets) and
  then `branches/<default>/protection`. Only a validated answer that shows a pull request rule counts; a 404, an error or
  an unknown shape is `false`, with the reason "main does not require a pull request: add a branch rule (setup
  checklist)". The output says once that who may merge to main is the owner's ruleset and is not checked here.
- The head must be the build branch's tip on origin, as in 091 (`buildRef`), and the answer carries `head_sha` so the
  skill pins the merge to it.

### One trailer that names the spec (AC-008, AC-009)

- `gate.mjs` already reads `Task: NNN/T-xxx`. What is missing is proof and the rest of the path: tests with two approved
  specs that both have T-001 (qualified passes, each file judged by its own spec's task; unqualified fails with "write it
  as Task: NNN/T-001"); the approval evidence for three specs in one pull request (`candidatePulls`, whose limit of 10 is
  raised if the test shows a spec's pull request cut off); and `prove-red` on such a pull request.
- `build.mjs` (`mergedTasks`, `taskOfPull`, `report`) must read the qualified form too, or the first build after the skill
  changes would see no merged task. A qualified trailer for another spec is not this spec's task.
- `build-task`'s rule 3 and its commit example write `--trailer "Task: NNN/T-xxx"`. Doctor's `checkBuildTrailer` (rule
  `qualified-trailer`), next to `checkBuildReview`, fails when the rule shows a task trailer without the spec number.

### The message and the promotion (AC-006, AC-007)

- `factory report NNN --notify` prints at most three lines of plain text: `spec NNN: <title>`; `landed on dev` or
  `stopped: <reason> at <task>`; the result page's address from `page.json` (or "no result page" when there is none).
  Landed means the build branch's tip is contained in origin's landing branch. It formats; it sends nothing.
- `factory promotion [--facts <file>] [--json]` (`factory/promotion.mjs`, new): the specs named by `Spec:` trailers in
  `origin/<default>..origin/<landing>`, each with its tasks; `result` on the landing branch's head (from `--facts` or
  `gh`); whether the landing branch contains the default branch's head. Exit 1 when `result` did not pass or main's head
  is not contained, each said in one line. It merges nothing and opens nothing.

### The skills and the documents (AC-005)

- `build-spec` after the report and the result page: open the pull request from the build branch into the landing branch;
  wait for `result`; `factory landable --pr <n>`; merge only on `landable: yes`, pinned with `--match-head-commit`; then
  `factory report NNN --notify` and send its lines to the owner (print them when the session has no notification tool).
  A stop does the same with the stop's message. A new first step merges the default branch into the landing branch when
  the landing branch does not contain it. A pull request into main is never opened by the skill.
- Doctor's `checkBuildSpec` gains: the landable step for the landing branch after the report and the result page, the
  merge only on a yes, and `report … --notify` both at a landing and in the stop rule, each with a negative test.
- `shape-spec` and `plan-spec`: a spec's pull request targets the landing branch. `CLAUDE.md`, the two runbooks and
  `factory/README.md` say builds land on `dev` and a person promotes. The setup checklist gains: create `dev`; require
  `result` on it; protect main with a pull request rule; an identity for the agent that can write to `dev` and not main.

## Tasks

Five tasks, one at a time, in id order. See `tasks.yaml`.

| Task  | What it delivers                                                         | Criteria               | Finishes |
| ----- | ------------------------------------------------------------------------ | ---------------------- | -------- |
| T-001 | The branches file, its readers, CI on `dev`, doctor's check              | AC-001                 |          |
| T-002 | `factory landable` for a build's pull request into `dev`                 | AC-002, AC-003, AC-004 | OPS-103  |
| T-003 | The qualified task trailer: gate, build, the build skill, doctor's check | AC-008, AC-009         |          |
| T-004 | `factory report --notify` and `factory promotion`                        | AC-006, AC-007         | OPS-104  |
| T-005 | The orchestrating skill lands the build; doctor's check; the documents   | AC-005                 | OPS-102  |

## Test strategy

Every test builds a small repository in a temp directory with `factory/test/helpers.mjs` and runs the CLI, so `prove-red`
can run it on the base. Each fails today for the reason given.

| Criterion | Test, and why it fails today                                                                                                                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | With `landing: "trunk"` in the file, `landable` treats a pull request into `trunk` as a landing. Doctor fails with the file removed, with no `landing`, and with `ci.yml` pushing on main only. Today: no such file or check |
| AC-002    | A ready build: yes, with `head_sha`. Then one case per row of the scenario outline, each a no that prints its reason. Today: a base of `dev` is "not the build branch of a spec"                                             |
| AC-003    | The ready build with `default_protection` false, null and absent: no each time, naming the missing rule. Today: the field is not read                                                                                        |
| AC-004    | A pull request from `dev` into `main` with a green result: refused with the person-merges message, and the review state is not read. Passes today for other heads; the new case asserts the head `dev` in the message        |
| AC-005    | Doctor passes on the real skill; fails with the landing landable step removed, with the merge before it, and with `--notify` missing from the stop rule. Today: doctor does not look for them                                |
| AC-006    | A landed build of spec 123 with `page.json`: three lines or fewer, naming 123, "landed" and the address. A stopped one: the stop, `ci-red` and the address. Today: `--notify` is an unknown argument                         |
| AC-007    | `dev` holding specs 123 and 124 beyond `main`, green result: both printed, exit 0. `main` one commit ahead: said, exit 1. Red result: exit 1. Today: no such command                                                         |
| AC-008    | Two approved specs with T-001 each: `Task: 123/T-001` and `Task: 124/T-001` pass and a file of 124 under 123's task fails; `Task: T-001` fails with the qualified form in the fix. A third spec keeps its approval           |
| AC-009    | Doctor passes on the real skill and fails when rule 3 writes `Task: T-xxx`. `next` counts a task merged from a qualified trailer. Today: no such check, and the qualified trailer is not counted                             |

AC-004 and part of AC-008 describe behaviour that exists. Their new tests assert the new detail (the head named in the
refusal; the three-spec evidence) so that each is red on the base, and say so in a comment.

Rule ids added to `RULES` lists (`landing-branch`, `lands-when-finished`, `main-needs-pull-request`, `qualified-trailer`,
`promotion-ready`) each get a `// @guard` test in the task that adds them.

## Risks

| Risk                                                                              | What the plan does about it                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An agent merges to main                                                           | `landable` refuses a main base first, whatever the head; no landing while main has no pull request rule; `promotion` only prints. The real guarantee is the owner's ruleset and the agent's identity, both on the setup checklist |
| A build lands with work missing                                                   | Landing reads the same `report` the result page shows; anything unreadable is a no, never a yes; one test per blocking row                                                                                                        |
| The protection answer from GitHub is misread as "protected"                       | Only a validated answer that shows a pull request rule counts; a 404, an error or an unknown shape is "not protected"                                                                                                             |
| The merge lands a different commit from the one checked                           | The answer carries `head_sha`; the skill merges with `--match-head-commit`, as for task pull requests                                                                                                                             |
| Builders start writing `Task: NNN/T-xxx` and the build stops seeing merged tasks  | T-003 teaches `build.mjs` the qualified form in the same task that changes the skill, with a test through `next`                                                                                                                  |
| `dev` and main drift apart after a promotion                                      | `promotion` exits non-zero when main's head is not in `dev`; the skill's first step merges main into `dev`                                                                                                                        |
| Two builds land on `dev` close together and the second was checked on an old base | `result` runs on pushes to `dev`, so a bad combination is red there; `promotion` refuses while it is red. A merge queue for `dev` is the owner's setting, not in this spec                                                        |
| The branch names are wrong in one place                                           | One file with a schema; doctor fails when it is missing or malformed or when CI does not run on the landing branch                                                                                                                |
| The message to the owner is not sent                                              | `--notify` only formats; the skill prints it when it has no notification tool, and the stop is also a committed file that `next` shows first                                                                                      |
| The skill's text drifts from the commands                                         | Doctor checks the landing steps and their order, each with a negative test                                                                                                                                                        |
| This spec's own build runs before `dev` exists                                    | It ends as 091 says, one pull request to main; landing on `dev` starts with the next spec, after the owner creates the branch                                                                                                     |
