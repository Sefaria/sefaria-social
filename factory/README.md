# Factory

The deterministic half of the software factory (plan sections 5.3–5.5, 5.9, 5.10). Plain Node ESM, no build step:
`npm run factory -- <command>`. How to work with it: `docs/runbooks/working-in-the-factory.md`.

| File                 | Command                      | What                                                                                                               |
| -------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `compile.mjs`        | `compile NNN [--draft]`      | spec + `tasks.yaml` → `workorder.json`; creates planned atlas entries                                              |
| `approve.mjs`        | `approve NNN --by <email>`   | a human records agreement in `specs/approvals.json`                                                                |
| `approval.mjs`       | `approval record\|check`     | approval on the pull request: record an owner's comment or review, check a spec against evidence                   |
| `owners.json`        |                              | the GitHub logins that may approve a spec on its pull request                                                      |
| `branches.json`      |                              | the default branch (`main`, a person merges to it) and the landing branch (`dev`), spec 092                        |
| `gate.mjs`           | `gate --base <ref>`          | the CI spec gate                                                                                                   |
| `doctor.mjs`         | `doctor [--skip-tests]`      | factory health                                                                                                     |
| `prove-red.mjs`      | `prove-red --base <ref>`     | new `@ac` tests must fail on the merge base, on an assertion                                                       |
| `atlas.mjs`          | `atlas [--base <ref>]`       | feature atlas checks                                                                                               |
| `atlas-build.mjs`    | `atlas:build`                | atlas → one HTML page                                                                                              |
| `present.mjs`        | `present NNN [--out <file>]` | a spec's plan page, one self-contained HTML file rendered from its files                                           |
| `build.mjs`          | `next`, `aside`, `stop`      | the build of an approved spec: what to build next, which tasks were set aside, and why it stopped                  |
| `since-approval.mjs` |                              | what changed since an owner's approval: recorded spec changes, protected paths, tests that lost lines (spec 094)   |
| `lib/gh.mjs`         |                              | the one place that runs the GitHub CLI (`gh api`, read only; the runner is injectable)                             |
| `lib/branches.mjs`   |                              | `loadBranches`: the two branch names from `branches.json`, validated; the only place that reads it                 |
| `lib/paths.mjs`      |                              | protected, product, housekeeping paths: the one list hooks, gate and doctor share                                  |
| `schemas/`           |                              | JSON Schemas: spec frontmatter, `tasks.yaml`, `workorder.json`, `features.json`, `approvals.json`, `branches.json` |
| `test/`              | `npm run test:factory`       | every rule's negative test, in fixture git repos (`@guard <module>/<rule>`)                                        |

Every rule is listed in its module's exported `RULES`; `doctor` fails when a rule has no test tagged `@guard <module>/<rule>`.
Agent lanes (F2; how to operate them: `docs/runbooks/agent-lanes.md`):

| File                  | Command                                                   | What                                                                                      |
| --------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `preflight.mjs`       | `preflight <lane>`                                        | run or skip an agent lane, with a notice when credentials are absent                      |
| `metrics.mjs`         | `metrics record\|from-run\|publish`                       | append-only JSON lines on the `factory-data` branch (zero dependencies)                   |
| `surfaces.mjs`        | `surfaces --base <ref>`                                   | QA surfaces from the diff through `surface-map.yaml`                                      |
| `qa.mjs`              | `qa-recount <evidence.json>`                              | recount agent QA, render the one evidence comment and the failure issues                  |
| `test-health.mjs`     | `collection`, `flake`, `quarantine`                       | nightly: files on disk == files executed; mixed results; `quarantine.yaml`                |
| `retro.mjs`           | `retro --metrics <dir>`, `retro pending`, `retro publish` | the weekly retro's numbers; the week waiting for a narrative; publishing a finished retro |
| `quality-score.mjs`   | `quality-score [--check]`                                 | generates `docs/QUALITY_SCORE.md`                                                         |
| `holdout.mjs`         | `holdout validate\|score\|issues`                         | holdout scenario format, satisfaction score, redacted issue bodies                        |
| `review.mjs`          | `review run --base <ref>`                                 | the builder's last act: Codex reviews base..HEAD, evidence for the PR body                |
| `prompts/`            |                                                           | holdout evaluator and judge prompts; the Codex review prompt                              |
| `surface-map.yaml`    |                                                           | path → QA surface                                                                         |
| `quarantine.yaml`     |                                                           | flaky tests: reason, issue, expiry                                                        |
| `test/acceptance-08x` | `npm run test:factory`                                    | acceptance tests of specs 080–086 (CLI only, so prove-red can run them)                   |

## The plan page (`present`)

Spec 091. `npm run factory -- present NNN [--out <file>] [--evidence <file>] [--pull-url <url>]` renders one self-contained HTML page for spec NNN, by default to
`.factory/pages/NNN/index.html` (ignored by git). Publishing it is the agent's act, not this command's.

- Every fact comes from the spec's folder: the title and criteria (`spec.md`), each criterion's scenarios
  (`acceptance.feature`), every task with its criteria, files and dependencies (`tasks.yaml`), and the tables under
  `## Risks` (required) and `## Test strategy` (optional) in `plan.md`. The planner's figures are one optional file,
  `figures.html`: inline SVG and HTML only.
- The page has its styles inline and no request to another host. Every value from a file passes through one `esc()`. The figures file is parsed and rewritten, never inserted: the page holds only what the renderer writes from the
  parsed tree, never a substring of the file.
- `--out` must name an `.html` file inside the repository and outside `specs/` and `.git/`, checked after resolving the
  symlinks of its nearest existing directory; an `--out` that is itself a symlink is refused. An unknown argument
  (including `--out=<file>`), an option given twice or with no value, or anything but one spec number (1–3 digits) is a
  usage error (exit 2), checked before anything is read or removed.
- The page's first lines are `<!doctype html>` and the marker `<!-- factory:present NNN -->`. On a refusal the file at
  `--out` is removed only when it starts with that marker for the same spec; any other file is left as it is.
- Refused (exit 1, nothing written, and this spec's page left by an earlier run removed; the missing thing named): no `plan.md`;
  no `tasks.yaml` or no task in it; a `spec.md` or `tasks.yaml` that fails its schema; no `## Risks` table; a task that
  names a criterion the spec does not have; a criterion that no task names; a task that depends on a task `tasks.yaml`
  does not have; a figures file the parser below does not accept.
- The figures parser is a small tokenizer, a tree and an allowlist. Tokens are separated by HTML whitespace only (tab,
  LF, FF, CR, space). It refuses, naming the element or attribute:
  - anything it cannot read for certain: an unquoted or malformed attribute, a `<` that starts no tag, a comment, CDATA,
    a doctype or a processing instruction;
  - a tree that is not balanced: every start tag closed by its own end tag, in order (`/>` only on the shapes and `br`);
  - any element but `svg`; the HTML frame `figure figcaption div p span code b i em strong br`, only outside any `svg`;
    the drawing elements `g defs marker path rect circle ellipse line polyline polygon text tspan title desc`, only
    inside an `svg`. No `svg` in an `svg`, no block inside a `p`; `title` and `desc` hold text only. So `script`,
    `style`, `iframe`, `object`, `embed`, `link`, `img`, `image`, `use`, `foreignObject`, `a`, `animate`, `set`, … are
    refused by name;
  - any attribute but the presentation and geometry ones listed in `present.mjs` (no `style`, no `href`, `src` or
    `srcset`, nothing starting with `on`), or one given twice; `xmlns`, in any case, other than
    `http://www.w3.org/2000/svg`; a value with `<` or `>`, a backslash, or a character reference other than `&amp;`
    `&lt;` `&gt;` `&quot;` `&apos;` (also refused in text); a value with `(` unless it is exactly `url(#id)`, or a
    `transform` made of `translate rotate scale matrix skewX skewY` with numeric arguments.

  Names are matched case-insensitively and written in the allowlist's spelling (`viewBox`, `markerWidth`, `refX`, …);
  values are written double-quoted and escaped.

- The band under the header is chosen by the command's inputs, never by the page:
  - The approval band (default). `--evidence <file>` is the JSON `approval check --evidence` reads; the decision is
    `approvalFromEvidence` with the owners in `factory/owners.json`. Approved: `@login`, the short commit of the matching
    record, and a link to the approval; no button, no script. Evidence that fails its shape (`evidenceProblems`: every
    pull's `url`, `author`, `comments`, `reviews`, every signal's fields), or a matching record whose commit is not a hex
    commit, is refused (exit 1) naming the field. Not approved (no evidence, or no valid owner approval of
    the current content hash): the text `approve spec NNN`, a button that copies it, and a link to `--pull-url` (an
    `https://github.com/<owner>/<repo>/pull/<n>` URL) when given. The button's script, `COPY_SCRIPT`, is a fixed string
    with no value from a file in it, and the only script a page may hold.
  - The result band: `--result --report <file>`. The report is what `factory report NNN --json` will print, checked by
    `reportProblems`: `{ "spec": "NNN", "tasks": [{ "id": "T-001", "state": "merged" | "ready" | "waiting" | "set-aside" }],
"differences": [{ "kind": "spec-changed" | "task-set-aside" | "criterion-not-built" | "test-changed" | "task-added" | "task-dropped" | "task-reordered" | "plan-changed" | "file-outside-tasks" |
"criterion-untested" | "finding-open", "detail": "<text>" }], "pull_url": "https://github.com/…/pull/<n>" | null }`;
    an optional `stop` (`null` or `{ "reason", "task", "detail", "at" }`, reason from `STOP_REASONS`, checked by
    `stopProblems`); other top-level keys are ignored. A stop is shown first in the band, before the differences and
    the task states, and a stopped build never says "built as planned" (guard `present/stop-first`). The band shows each task's state, each difference, and the pull request to main;
    with no difference it says the spec was built as planned. A report for another spec, or one that fails the shape, is
    refused (exit 1) naming the field. `--result` without `--report`, `--report` without `--result`, and `--result`
    with `--evidence` or `--pull-url` are usage errors.
  - A URL from the evidence or the report becomes a link only when it is a `https://github.com/` URL.
- Guards: `present/page-complete`, `present/figures-safe`, `present/report-valid`, `present/evidence-valid` and
  `present/stop-first` (`test/present.test.mjs`).
- The planning skill ends with the page (AC-004): `/plan-spec` renders it, publishes it as a private artifact and writes
  `specs/NNN-slug/page.json` (`url`, `slug`). Publishing is the agent's act, never this command's. `doctor`'s
  `plan-page-step` check fails when the skill's Steps lack, after the compile step and in this order, a step naming
  `factory -- present`, a step that publishes, and a step naming `page.json` (guard `doctor/plan-page-step`). How to write
  a figures file, with a worked example that a test keeps accepted: `.claude/skills/plan-spec/references/plan-page.md`.

## One approval covers the plan (`approval`, spec 091)

- `approval record` writes, next to the spec's content `hash`, a `plan_hash` when the commit it records at holds the
  spec's `plan.md` and `tasks.yaml`: `planHash`/`planHashAt` are sha256 over, for `plan.md` then `tasks.yaml`,
  `<name>\0<byte length>\0<bytes>` (CRLF read as LF). No field when either file is missing. The marker stays `v: 1` and
  every other field is unchanged, so the gate and `present` on any base read old and new records alike; `parseRecords`
  keeps a well-formed `plan_hash` and drops a malformed one without dropping the record (guard `approval/plan-hash`).
- `approvalFromEvidence` answers, when approved, also the matching record's `commit` and `plan_hash` (null: the approval
  covers no plan); when several valid records cover a plan, the newest one answers, so a re-approval after the plan was
  added counts. Whether a spec is approved still depends on `hash` alone: a changed `spec.md` or `acceptance.feature`
  ends the approval; a changed plan never does.
- `planDrift(root, record, dir)` compares `plan.md` and `tasks.yaml` in the working tree with `git show <commit>:<path>`
  at the record's commit: `{ known: true, changed: [paths] }` (a file missing now or at the commit counts as changed), or
  `{ known: false, reason }` when there is no `plan_hash`, the commit is not a hex commit or not in this repository, or the
  plan at that commit does not hash to `plan_hash`.
- `approval check NNN --evidence <file>`, when approved, prints one `notice:` line per plan file that differs from the
  approved plan, or that the approval covers no plan, or why the plan cannot be compared, and still exits 0.

## A task trailer that names its spec (`Task: NNN/T-xxx`, spec 092)

- The build skill writes `--trailer "Spec: NNN" --trailer "Task: NNN/T-xxx"`. `doctor`'s `qualified-trailer` check
  (`checkBuildTrailer`) fails when `.claude/skills/build-task/SKILL.md` shows a bare `Task: T-xxx` or no qualified trailer
  (guard `doctor/qualified-trailer`). A bare `Task: T-xxx` is still read when one spec is named.
- `gate`: a qualified task resolves to that spec's task only, so each changed file is judged against the globs of the
  tasks named, each its own spec's; a `notice: named tasks: …` line says how many changed files each covers. A bare task
  that several named specs have fails (`task-exists`), and the fix spells it for each spec:
  `Write it as Task: 123/T-001 or Task: 124/T-001, the spec whose task it is.`
- Approval evidence (`approval evidence`, `candidatePulls`): the current pull request first, then each named spec's pull
  requests taken in turn (every spec's first, then every spec's second, …), at most 20, so one spec's many pull requests
  never push another spec's out. GitHub's answer is checked to be a list of numbered pull requests.
- `next`, `landable` and `report` read the trailer through `mergedTasks`: `Task: 092/T-004` with `Spec: 092` is T-004 of
  092; a qualified trailer naming another spec is not this spec's task. `prove-red` reads `@ac` tags, not trailers: a pull
  request with tests for several specs runs each tagged test on the merge base the same way.

## The branch names (`branches.json`, spec 092)

- `factory/branches.json` is `{ "default": "main", "landing": "dev" }` (schema `schemas/branches.schema.json`): the default
  branch, which only a person merges to, and the landing branch, which finished builds merge into. No factory module names
  either branch as a literal. `lib/branches.mjs`'s `loadBranches(root)` validates the file and throws a `FactoryError`
  naming it when it is missing, not JSON, not the schema's shape (plain branch names: no `origin/` or `refs/`), or when
  the two names are the same.
- Readers: `landable` refuses a pull request into the default branch; `next` and `report` read the owners at
  `origin/<default>`; `gate` and `prove-red` default `--base` to `origin/<default>` (when neither `--base` nor
  `FACTORY_BASE` is given). Commands read the file of the repository at `--root`, or, when that repository has none (a
  test's fixture), the file of the checkout the factory runs from; a malformed file at `--root` is an error, never skipped.
- `doctor`'s `landing-branch` check (`checkBranches`) reads only the repository's own file and fails when it is missing
  or malformed, or when `.github/workflows/ci.yml` does not run on pushes to both branches: its `on.push.branches` must
  name each exactly (no globs are read), or `push` must have no filter; a filter that can skip a push counts as not
  running: `branches-ignore`, `paths`, `paths-ignore`, a negated pattern (`'!dev'`) in `branches`, and `tags` or `tags-ignore` without `branches` (guard
  `doctor/landing-branch`). Branch names follow git's rules (`git check-ref-format --branch`). Pull requests into any base already run CI.

## What changed since the approval (`since-approval.mjs`, spec 094)

- `approvalOf(root, spec, evidence, { owners, head })` is what the gate, `next`, `report`, `landable`, `approval check` and
  `present` ask. The newest valid approval of exactly this text answers with `changes: []`. Else the newest valid approval of
  an earlier text (`earlier`, from `approvalFromEvidence`; one that covers a plan before one that does not) answers when, from
  its commit to `head`, `specChanges` finds only recorded changes, every criterion of the approved text is still in the spec
  (guard `since-approval/keeps-criteria`) and `risk` is the approved one (`since-approval/keeps-risk`).
- `specChanges(root, spec, { since, head })` walks every commit that touched `spec.md` or `acceptance.feature` and keeps those
  whose content hash differs from all their parents'. Each needs the trailer `Spec-Change: NNN <why>`, or to be git's own
  revert of one already listed, and (a merge aside) to hold those two files alone, so that `git revert` undoes it without
  touching the others (`since-approval/recorded-change`). Each answers its commit, reason and criteria before and after.
- `gate/protected-widened`: a changed protected path must be named by a task of `tasks.yaml` at the approved commit, whatever the
  file list says now; when the approval covers no plan that can be read, the gate says so in a notice.
- `gate/finished-spec`: a pull request that changes a spec whose approved tasks are all merged in its base needs a new approval.
- `testChanges` lists, along the build branch's own merges, each test or snapshot that lost lines or was deleted, and by which
  task. Whether the test is weaker is the owner's to judge; REVIEW.md makes a weakened test CRITICAL for the independent review.
- The approval is looked for (`candidatePulls`, `specPulls`) on the pull requests, open or not, from the branches `s/<folder>`
  and `b/<folder>` (`branchPulls`), then on those of the spec's first and latest commits: GitHub answers a merged pull request by
  commit only once the commit is on the default branch. So a spec's branch keeps one of those two names.
- Tasks already merged are counted from the first valid approval in this history, so a second approval does not rebuild them.
- `npm run factory -- aside NNN --reason review-limit|ci-red|cannot-build --task T-xxx --detail <text>` adds
  `{ task, reason, detail, at }` to `specs/NNN-slug/aside.json`. Read as committed on the build branch: `next` leaves out the
  task and every task that waits on it (`notBuilt`; `not_built` in its JSON), and answers `done` when nothing else is left. A
  malformed file is an error, never "none".

## The build (`next`, `stop`, `landable`, `report`, spec 091)

- The build branch of a spec is `b/<spec folder>` (`buildBranch`), cut from the approved commit (the `commit` of the
  approval record). A task is **merged** when a commit reachable from the build branch and not from the approved commit
  carries a `Spec:` trailer naming the spec and a `Task:` trailer naming the task, `T-001` or `NNN/T-001` (a qualified
  trailer for another spec does not count) (`mergedTasks`). A commit that changes only `specs/<dir>/stop.json` or
  `specs/<dir>/page.json` merges no task, whatever its trailers. It is read from git; there is no state file.
- The build branch read is `origin/<build branch>` when it exists (task pull requests merge there, on GitHub), else the
  local one (`buildRef`). A local build branch behind origin's (after a merge on GitHub) is not read: origin's holds all
  of it, so the build goes on after each merge without fast-forwarding. One with commits origin lacks (ahead or diverged)
  is refused (exit 1) with the fix: push them first, or reset it to `origin/<branch>`. A stale local branch is never read.
- `npm run factory -- next NNN [--evidence <file>] [--branch <ref>] [--json]` (AC-008, AC-012), in this order:
  1. A stop file `specs/NNN-slug/stop.json` blocks the build: it prints the stop (reason, task, detail, time) and that a
     person clears it by deleting the file, prints no task, and exits 1. A stop counts wherever it is (`stopOf`): in the
     checkout, or committed at `--branch`, `origin/<build branch>` or a local build branch with commits origin lacks (one
     behind origin's is not read, so a stop a person deleted there does not live on); a malformed stop file in any of them
     is a stop too, never ignored (guard `build/stop-blocks`).
  2. It needs an approval that covers a plan: `approvalFromEvidence` with the owners of `factory/owners.json` at
     `origin/<default branch>` (`branches.json`) when that exists, else in the working tree (it says which), approved, with a `plan_hash` and a hex
     `commit`. Otherwise it refuses (exit 1), saying whether the spec is not approved or the approval covers no plan; the
     fix is an owner's `approve spec NNN` on the pull request that holds the plan (guard `build/plan-covered`). The
     evidence is `--evidence <file>` (the JSON `approval check` reads, checked by `evidenceProblems`), or else read with
     `gh` from the pull requests of the latest 20 commits that changed the spec (`spec.md`, `acceptance.feature`) and of
     the latest 20 that changed its plan (`plan.md`, `tasks.yaml`), newest first, so a later task commit that changes
     `tasks.yaml` does not hide the approved plan's (`specPulls`; GitHub's answer is checked: a list of pull requests with
     positive integer numbers).
  3. The branch is `--branch`, else the build branch as `buildRef` reads it (above), else none (nothing merged). The
     tasks are read from `tasks.yaml` on that branch (HEAD when there is none), never from an edit of the checkout.
     `nextTasks` answers the first unmerged task in `tasks.yaml` order whose `depends_on` are all merged, then each further
     ready task while it and the first are `parallel: true` and no file glob is shared with a chosen task (the same text,
     one glob matching the other, a directory (trailing `/`) read as everything under it, or two wildcard globs whose literal directories nest: taken as shared, never wrongly
     run together); `done` when every task is merged. No ready task and not all merged (a cycle, a
     dependency on a task the plan lacks) is refused, naming each waiting task.
  - `--json` prints one object: `{ "spec", "state": "next" | "done" | "stopped" | "refused", "tasks": [ids], "merged":
[ids], "stop"?: {...}, "reason"?: "..." }` (`merged` is empty when stopped or refused). Exit 0 for next and done.
- `npm run factory -- stop NNN --reason <id> --task T-xxx --detail <text>` (AC-012) writes `specs/NNN-slug/stop.json`:
  `{ "spec", "reason", "task", "detail", "at" }` (`at` an ISO time). The reasons are a fixed list, `STOP_REASONS` (defined
  in `present.mjs`, re-exported by `build.mjs`): `review-limit` (the review still blocks at its limit), `ci-red` (CI is
  red after two fixes), `file-outside-task` (a task needs a file outside its list), `spec-change` (the spec would have to
  change), and since spec 094 `owner-asked`, the only one a session still records: a build stops only when the owner says so
  (the others are read in older stops). Any other reason, a missing or repeated option, or an unknown argument is a usage error (exit 2). The task must
  be in `tasks.yaml`. It never overwrites a stop, in the checkout or on the build branch (exit 1, printing the one there).
  The value after an option is taken as given, even when it begins with `--` (`--detail "--force was needed"`). The file
  is committed on the build branch without a `Task:` trailer and pushed, so every later session in any checkout sees it;
  clearing it is deleting it there, by a person or at a person's word.
- `npm run factory -- landable --pr <n> [--facts <file>] [--evidence <file>] [--review-root <dir>]… [--json]` (AC-009;
  spec 092 AC-002 to AC-004): may this task pull request merge into the build branch, or this finished build's pull
  request into the landing branch? It prints `landable: yes`, or `landable: no` with one line per reason, and exits 0
  only for yes. It prints the full head commit it checked (`head_sha: <40 hex>`; `--json` gives `head_sha` too), so the
  merge is pinned to it: `gh pr merge <n> --merge --match-head-commit <head_sha>`. It never merges anything; the
  orchestrating skill runs that merge only after a yes. The base chooses the kind of pull request, in this order: the
  default branch is refused (1); a build branch is a task's pull request (2 to 4, one `--review-root` at most); the
  landing branch is a finished build's (below); any other base is a no that names it (2). In this order:
  1. A base that is the default branch (`branches.json`, `main`) is refused (`landable: no (refused)`) with "a human merges to main",
     naming the head (`dev` too), before anything else is read (guard `build/main-is-human`). **Branch protection on main is the real guarantee;
     `landable` is the agent's own check.**
  2. The base must be the build branch (`b/<spec folder>`) of a spec this repository has.
  3. CI's `result` must be `success` on the head commit: every check run named exactly `result` whose `app.slug` is
     `github-actions` must have completed with `success` (one failure is a failure, whatever ran after it; another app's
     `result` is not read); none, or one still running, is a no.
  4. The commits between the build branch and the head must name exactly one task of that spec (`Spec:`/`Task:`
     trailers, read as `mergedTasks` reads them), a task of `tasks.yaml` on the build branch (never the checkout's), and 088's latest review of `NNN/T-xxx` (the key `reviewKey` writes for
     an active task) in `--review-root`'s `.factory/review.json` (default: the repository root) must have passed on
     exactly the head (`checkLatest`), from a base on the build branch: its tip or an ancestor of it, never the head
     itself or a commit inside the pull request, so the review read the pull request's whole diff. No state, no review,
     another task's review, a stale, blocking or not-run review, or a pass from another base is each a no with its reason
     (guard `build/landable`: anything missing is a no, never a yes).
  - **A finished build into the landing branch** (`landing`, spec 092): the head must be a spec's build branch, exactly
    its tip as the build reads it (`buildRef`: origin's when it exists). Yes only when all of these hold; each that does
    not is printed as `  x <reason>: <detail>` (guard `build/lands-when-finished`): `task not merged` (every task of the
    plan, from `report`, except one set aside or waiting on one, each a notice; with none merged it is a no, guard
    `build/aside-is-told`); `stopped` (a stop wherever `next` reads one, a malformed one included); `result did not pass`
    (as in 3); `file outside every task`, `criterion without a test`, `review finding open` (an open CRITICAL or HIGH
    finding, or a task whose review is not known) and `task dropped` (also when the approved plan cannot be read, so a
    dropped task is not known), each one of `report`'s differences; and the default branch requires a pull request (guard
    `build/main-needs-pull-request`; the reason names the missing rule). A changed plan, an added or a reordered task is
    printed as `  notice:` and does not block. The report is `report`'s own: the approval evidence from `--evidence` or
    `gh`, the checkout at the build branch's tip, every `--review-root` read. A report that cannot be made is a no with
    its reason. The output says once that who may merge to main is the owner's ruleset and is not checked here.
  - The facts are `{ number, base_ref, head_ref, head_sha, result, default_protection? }` (`result` the conclusion, or
    null; `default_protection` `{ pull_request: true|false }`, or null or absent when not read, which is a no for a
    landing), from `--facts
<file>` (checked field by field by `factsProblems`; a malformed file, or one for another `--pr`, exits 1 naming the
    field) or read with `gh`: `/pulls/<n>`, which must be `open` (a closed or merged pull request exits 1), and
    `/commits/<sha>/check-runs?check_name=result` (`pullFacts`; both answers are checked before use, each run's `app.slug`
    included), and, for a pull request into the landing branch, the default branch's rules (`protectionOf`:
    `/rules/branches/<default>`, then `/branches/<default>/protection`; only a rule of type `pull_request`, or a
    `required_pull_request_reviews` object, counts; a 404, an error or another shape is `{ pull_request: false }`). `--facts` exists for tests; the build never passes it.
- `npm run factory -- report NNN [--json] [--evidence <file>] [--branch <ref>] [--pull-url <url>] [--review-root <dir>]…`
  (AC-010): without an approval that covers a plan it refuses as `next` does (exit 1). The spec itself (its criteria, the
  hash checked against the approval) is read from the checkout, which `loadSpec` alone can read, so when there is a build
  branch the checked-out HEAD must be its tip: otherwise report refuses (exit 1) with the fix `git switch <branch>`, and
  never prints "no differences" for another tree. `tasks.yaml`, the plan and the tagged tests are read at the build
  branch (HEAD when there is none yet), not from uncommitted edits. A stop counts as `next` counts it. Otherwise each task's state
  (`merged`; `ready`, what `next` would hand out now; `waiting`; `set-aside`), then the differences from the approved plan, in this
  order (`DIFFERENCE_KINDS`):
  - `spec-changed` (each recorded change: the criteria before and after, the reason, the commit to revert), `task-set-aside`
    (each task not built, and why), `criterion-not-built` (an untested criterion of such a task) and `test-changed` (spec 094).
  - `task-added`, `task-dropped`, `task-reordered`: `tasks.yaml` now against `tasks.yaml` at the approved commit (`git
show <commit>:<path>`).
  - `plan-changed`: each of `plan.md`, `tasks.yaml` at the build branch changed since the approval. When the approved plan
    cannot be read, one `plan-changed` saying why: unknown is never "no difference".
  - `file-outside-tasks`: each file changed from the approved commit to the build branch that the gate governs (not
    housekeeping, not in this spec's own folder) and that no task's `files` match. `specs/approvals.json` and another
    spec's folder are reported like any other file.
  - `criterion-untested`: each criterion of the spec with no test tagged `@ac NNN/AC-xxx` in the test globs (read with
    prove-red's `parseAcTests`).
  - `finding-open`: for each merged task, each blocking finding its latest review left. `--review-root` may be given
    more than once (a parallel builder's worktree); each is read, and a task's latest review is the newest in any of
    them. A latest review that did not run, a state not found or unreadable, or a pass that is not of the merged commit
    (its head not on the build branch, or its commits not naming the task) is one `finding-open` saying the open
    findings are not known.
  - Human output: a line per task, then the differences or "no differences from the approved plan". Exit 0 with no
    difference and no stop, 1 otherwise. `--json` prints exactly what `present NNN --result --report <file>` reads:
    `{ "spec", "tasks": [{ "id", "state" }], "differences": [{ "kind", "detail" }], "pull_url": --pull-url or null,
"stop": the stop or null }`.
- `npm run factory -- report NNN --notify` (spec 092, AC-006): the owner's message, at most three lines of plain text, on
  standard output, exit 0; it takes no other option (one is a usage error, exit 2). Line 1 `spec NNN: <title>`; line 2,
  in this order, `stopped: <reason> at <task>` (a stop wherever `next` reads one; a malformed one is `stopped: <file> is
malformed`), `landed on <landing>` (the build branch's tip, as `buildRef` reads it, is contained in origin's landing
  branch), or `not landed: <where it stands>` (no build branch yet, origin's landing branch not fetched, or the tip not
  on it); line 3 `result page: <url>` from `specs/NNN-slug/page.json` when it is a JSON object whose `url` is an https
  address (`pageAddress`), else `no result page: <why>`. Text from files is printed as one line (`oneLine`). It needs no
  approval evidence and sends nothing: the orchestrating skill sends the lines.
- `npm run factory -- promotion [--facts <file>] [--json]` (`promotion.mjs`, spec 092, AC-007): what a promotion of the
  landing branch to the default branch would carry, both named in `factory/branches.json`. It prints the specs named by
  `Spec:` trailers in `origin/<default>..origin/<landing>`, each with its tasks (`Task: NNN/T-xxx` for that spec, or an
  unqualified `Task: T-xxx` on a commit that names one spec; `specsBetween`), its changes since the approval, its tasks set
  aside and its result page, and each test of the default branch that lost lines (`finalReview`, spec 094); whether CI's `result` passed on the landing
  branch's head; and whether the landing branch contains the default branch's head. Exit 1 when `result` did not pass or
  the head is not contained, each said in one `  x` line with what to do (guard `build/promotion-ready`, a rule of
  `build.mjs` so doctor collects it); exit 0 otherwise, also when there is no spec to promote. `result` comes from `--facts
<file>`, `{ "branch": "<landing>", "head_sha": "<40 hex>", "result": "<conclusion>"|null }` (checked by
  `promotionFactsProblems`, and refused when it is of another branch or commit), or through `gh` with `resultOf(gh, sha)`,
  the same validated read of GitHub Actions' `result` check runs that `pullFacts` uses. Missing `origin/<branch>` refs
  are a refusal with the fetch to run. `--json` prints `{ ready, default, landing, default_head, landing_head, specs,
review, result, contains, reasons }`. It merges nothing and opens nothing: a person opens and merges the promotion.
- `lib/gh.mjs` `ghClient({ run })`: `get(path)` and `getAll(path)` as `gh api repos/{owner}/{repo}<path>` (`--paginate
--slurp` for lists), the same shape as `approval-github.mjs`'s `client()`, so `fetchEvidence` reads through it
  unchanged. `run` defaults to `execFileSync("gh", …)` in the `--root` repository, with no shell and a 60 s limit; gh's
  output is never printed (its standard error is read only to tell "not signed in"). A missing or signed-out `gh` is a
  refusal with a fix line, `ghClient({ fix })`'s: the default names `--evidence`; `landable` passes its own.

- The orchestrating skill (AC-011; spec 092 AC-005): `/build-spec NNN` (`.claude/skills/build-spec/SKILL.md`) runs these
  commands from the approval to the build's merge into the landing branch: task pull requests into the build branch, then
  the build's one pull request into the landing branch, each only on `landable: yes`; never to main, which a person
  promotes to with `promotion` as the report.
  `doctor`'s `build-spec-steps` check (`checkBuildSpec`) fails when the skill is missing; when its Steps lack, in this
  order, a step naming `factory -- next`, a step that builds one task with the `build-task` skill, a step naming
  `factory -- landable` before the step that merges (`gh pr merge`, a separate later step), and after the merge a step
  naming `factory -- report` with `factory -- present … --result` at or after it; or when the file does not name every stop
  reason of `STOP_REASONS` (`review-limit`, `ci-red`, `file-outside-task`, `spec-change`, `owner-asked`) and `factory -- stop`. (`build-goes-on` checks
  what both build skills say about failures, file lists, spec changes and tasks set aside; `grill-steps` the order of
  `/grill-architecture`; spec 094.) It also
  fails when a protection is gone: the step naming `factory -- next` does not first run `` `git fetch origin` ``; more
  than one step runs `gh pr merge`; the merge step lacks `--match-head-commit <head_sha>` or does not say it runs only on
  `` `landable: yes` ``; the file names `--admin` anywhere; a backticked command in a step passes `--facts` or
  `--evidence` (a critical rule saying never to pass them is allowed); or the critical rules (the text from "Critical
  rules" to `## Steps`) do not say "never merge into the default branch" and "never proof". Spec 092: a step that names
  the landing branch is a landing step, and the task checks above read only the other steps. It fails when no step runs
  `factory -- landable` for the build's pull request into the landing branch (a skill with no landable step at all
  gets the task step's problem only), or that step is not after both the report
  and the result page; when no step merges into the landing branch, more than one does, the merge is not in a step after
  that check, or it lacks `--match-head-commit <head_sha>` or "only" with `` `landable: yes` ``; when no step at or after
  that merge names `factory -- report … --notify`; and when the stop rule (the first rule or step naming `factory -- stop`)
  does not name it. A `report … --notify` command is the owner's message, never the report the result page renders. One
  problem line per missing or misordered item (guard `doctor/build-spec-steps`). The `build` module's rules are among
  `allGuards()`, so each needs its `@guard build/<rule>` test.

## Independent review (`review run`)

Spec 088. After `/verify` passes, the building agent runs `npm run factory -- review run --base origin/<base>` before it opens
the pull request. The command has the local Codex CLI (a different model from the builder) review `base...HEAD` and prints an
evidence block for the pull request body (`--out <file>` also writes it).

- The rules are `REVIEW.md` as it is on the base (`git show <base>:REVIEW.md`), so a change cannot weaken its own review.
- The invocation, checked against codex-cli 0.172.0: `codex exec -s read-only --ephemeral -o <file> -`, prompt on stdin
  (`prompts/codex-review.md`). `codex review --base` is not used: it refuses custom instructions together with `--base`.
- Sign-in is checked first with `codex login status`.
- Results: `PASSED` (exit 0); `BLOCKING` when the counts or a finding name a CRITICAL or HIGH (exit 1); `NOT RUN` with a reason
  and a fix (exit 1) when Codex is not installed, not signed in, fails, runs past `--timeout-ms` (default 20 minutes) or leaves
  out the `SEVERITY-COUNTS:` line. Not run is never a pass. `codex --version` and `codex login status` get 30 seconds each.
- Every review is recorded in `.factory/review.json` (not committed), under the active task (`.factory/active.json`) or, with
  no active task, the branch. `review check` reads the latest one: `STALE` (exit 1) when HEAD is no longer the commit it read,
  otherwise that review's result. Run it right before opening the pull request. Both files are validated on every read; a
  malformed state is an error (`review: FAIL`, with the fix), never an empty state and never a pass.
- After six blocking reviews of one task in a row (`LIMIT`; three before spec 094), `review run` prints `LIMIT REACHED` with the last review's findings and
  does not call Codex again (exit 1). A pass resets the count; a review that did not run neither counts nor resets.
- Tests put a fake `codex` on `PATH` (written by `test/acceptance-088.test.mjs`); no test calls the real one.

## The retro outside Actions (`retro pending`, `retro publish`)

Spec 088. The numbers job in `retro.yml` publishes `retros/<week>.md` to `factory-data` with an empty "Narrative". A session
that is not an Actions job (the scheduled retro) finishes it with two commands:

- `npm run factory -- retro pending [--ref origin/factory-data | --retros <dir>] [--out <dir>]` prints `retro: PENDING <week>`
  for the oldest week whose "Narrative" holds only the placeholder, or `retro: NOTHING PENDING`. With `--out` it writes that
  week's file to `<dir>/<week>.md` and up to four earlier retros to `<dir>/past/`. Fetch the branch first; it reads the ref.
- `npm run factory -- retro publish <dir>/<week>.md [--numbers <file>] [--remote origin] [--dry-run]` compares the finished
  file with the numbers on the remote as they are now (or with `--numbers`), part by part. Only "Narrative" and "Action
  items" may differ: a changed, missing, added, repeated or reordered part is `retro: REFUSED` naming it (exit 1), and so is
  an empty narrative. Otherwise it pushes the one file `retros/<week>.md` to `factory-data`, the way the numbers job does.
  The comparison runs again inside the commit, against the branch's tip at that moment, so numbers that changed while the
  narrative was being written are refused and never overwritten, and neither is a narrative someone else published first. The fetch is given up after 60 seconds.

### Writes to the data branch (spec 089)

Everything written to `factory-data` goes through `commitToDataBranch` in `metrics.mjs`: fetch the branch's tip, make the
change in a temporary worktree, commit, push, and start again when the push is refused.

- **A retry never writes twice.** `pushLines` does not append a line whose exact text the month's file already holds (a line
  carries `at`, `run_id`, `run_attempt` and `job`, so the same text is the same job run). A change that leaves the tip as it
  is makes no commit and no push; the result is `{ ok: true, unchanged: true }` and the CLI prints
  `metrics: … already on factory-data …, nothing to write` and exits 0.
- **Every command has a time limit.** `LIMITS` in `metrics.mjs`: `ls-remote` 30 s, `fetch` 60 s, `push` 60 s, local commands
  30 s, and 180 s for the whole write. Every command of an attempt gets the smaller of its own limit and the time left (the
  cleanup after an attempt keeps its own 30 s, so the worktree is always removed); no attempt starts
  once the total is used up. A command that gives no answer is killed and the attempt fails with
  `timed out: git <command> gave no answer in <n> s`; the next attempt runs as after a refused push.
- **A timeout is reported as one.** When attempts or time run out the result is `{ ok: false, timedOut: true, error }`. The
  CLI prints `could not push N line(s) … timed out …` and exits 1, or exits 0 with that text as a warning under `--soft`.
  It does not say the lines are missing: a timed-out push may have landed. A later run builds lines with a new `at`, which
  are not the same text, so only a retry inside one write is protected against writing twice.
- **A silent remote is not a missing branch.** Only exit code 2 from `ls-remote` means the branch does not exist. Any other
  failure there fails the attempt, so a new branch is never pushed over the real one.
- Tests pass `limits` and `gitBin` (`test/fixtures/slow-git.mjs`, a `git` that sleeps for one named command) as options, so
  no test waits a real limit. Neither is read from the environment.
