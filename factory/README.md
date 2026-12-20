# Factory

The deterministic half of the software factory (plan sections 5.3–5.5, 5.9, 5.10). Plain Node ESM, no build step:
`npm run factory -- <command>`. How to work with it: `docs/runbooks/working-in-the-factory.md`.

| File              | Command                      | What                                                                                              |
| ----------------- | ---------------------------- | ------------------------------------------------------------------------------------------------- |
| `compile.mjs`     | `compile NNN [--draft]`      | spec + `tasks.yaml` → `workorder.json`; creates planned atlas entries                             |
| `approve.mjs`     | `approve NNN --by <email>`   | a human records agreement in `specs/approvals.json`                                               |
| `approval.mjs`    | `approval record\|check`     | approval on the pull request: record an owner's comment or review, check a spec against evidence  |
| `owners.json`     |                              | the GitHub logins that may approve a spec on its pull request                                     |
| `gate.mjs`        | `gate --base <ref>`          | the CI spec gate                                                                                  |
| `doctor.mjs`      | `doctor [--skip-tests]`      | factory health                                                                                    |
| `prove-red.mjs`   | `prove-red --base <ref>`     | new `@ac` tests must fail on the merge base, on an assertion                                      |
| `atlas.mjs`       | `atlas [--base <ref>]`       | feature atlas checks                                                                              |
| `atlas-build.mjs` | `atlas:build`                | atlas → one HTML page                                                                             |
| `present.mjs`     | `present NNN [--out <file>]` | a spec's plan page, one self-contained HTML file rendered from its files                          |
| `build.mjs`       | `next NNN`, `stop NNN`       | the build of an approved spec: what to build next on its build branch, and why it stopped         |
| `lib/gh.mjs`      |                              | the one place that runs the GitHub CLI (`gh api`, read only; the runner is injectable)            |
| `lib/paths.mjs`   |                              | protected, product, housekeeping paths: the one list hooks, gate and doctor share                 |
| `schemas/`        |                              | JSON Schemas: spec frontmatter, `tasks.yaml`, `workorder.json`, `features.json`, `approvals.json` |
| `test/`           | `npm run test:factory`       | every rule's negative test, in fixture git repos (`@guard <module>/<rule>`)                       |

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
    `reportProblems`: `{ "spec": "NNN", "tasks": [{ "id": "T-001", "state": "merged" | "ready" | "waiting" }],
"differences": [{ "kind": "task-added" | "task-dropped" | "task-reordered" | "plan-changed" | "file-outside-tasks" |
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

## The build (`next`, `stop`, spec 091)

- The build branch of a spec is `b/<spec folder>` (`buildBranch`), cut from the approved commit (the `commit` of the
  approval record). A task is **merged** when a commit reachable from the build branch and not from the approved commit
  carries a `Spec:` trailer naming the spec and a `Task:` trailer naming the task, `T-001` or `NNN/T-001` (a qualified
  trailer for another spec does not count) (`mergedTasks`). It is read from git; there is no state file.
- `npm run factory -- next NNN [--evidence <file>] [--branch <ref>] [--json]` (AC-008, AC-012), in this order:
  1. A stop file `specs/NNN-slug/stop.json` blocks the build: it prints the stop (reason, task, detail, time) and that a
     person clears it by deleting the file, prints no task, and exits 1. A malformed stop file is a stop too, never
     ignored (guard `build/stop-blocks`).
  2. It needs an approval that covers a plan: `approvalFromEvidence` with the owners of `factory/owners.json` at
     `origin/main` when that exists, else in the working tree (it says which), approved, with a `plan_hash` and a hex
     `commit`. Otherwise it refuses (exit 1), saying whether the spec is not approved or the approval covers no plan; the
     fix is an owner's `approve spec NNN` on the pull request that holds the plan (guard `build/plan-covered`). The
     evidence is `--evidence <file>` (the JSON `approval check` reads, checked by `evidenceProblems`), or else read with
     `gh` from the pull requests of the commits that last changed the spec (`spec.md`, `acceptance.feature`) and its plan
     (`plan.md`, `tasks.yaml`) (`specPulls`; GitHub's answer is checked: a list of pull requests with positive integer numbers).
  3. The branch is `--branch`, else the local build branch, else `origin/<build branch>`, else none (nothing merged).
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
  change). Any other reason, a missing or repeated option, or an unknown argument is a usage error (exit 2). The task must
  be in `tasks.yaml`. It never overwrites a stop (exit 1, printing the one there). The file is committed on the build
  branch, so it survives the session; clearing it is deleting it, by a person or at a person's word.
- `lib/gh.mjs` `ghClient({ run })`: `get(path)` and `getAll(path)` as `gh api repos/{owner}/{repo}<path>` (`--paginate
--slurp` for lists), the same shape as `approval-github.mjs`'s `client()`, so `fetchEvidence` reads through it
  unchanged. `run` defaults to `execFileSync("gh", …)` in the `--root` repository, with no shell and a 60 s limit; gh's output is never printed. A
  missing or signed-out `gh` is a refusal with a fix line.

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
- After three blocking reviews of one task in a row, `review run` prints `LIMIT REACHED` with the third review's findings and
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
