# Factory

The deterministic half of the software factory (plan sections 5.3–5.5, 5.9, 5.10). Plain Node ESM, no build step:
`npm run factory -- <command>`. How to work with it: `docs/runbooks/working-in-the-factory.md`.

| File              | Command                    | What                                                                                              |
| ----------------- | -------------------------- | ------------------------------------------------------------------------------------------------- |
| `compile.mjs`     | `compile NNN [--draft]`    | spec + `tasks.yaml` → `workorder.json`; creates planned atlas entries                             |
| `approve.mjs`     | `approve NNN --by <email>` | a human records agreement in `specs/approvals.json`                                               |
| `approval.mjs`    | `approval record\|check`   | approval on the pull request: record an owner's comment or review, check a spec against evidence  |
| `owners.json`     |                            | the GitHub logins that may approve a spec on its pull request                                     |
| `gate.mjs`        | `gate --base <ref>`        | the CI spec gate                                                                                  |
| `doctor.mjs`      | `doctor [--skip-tests]`    | factory health                                                                                    |
| `prove-red.mjs`   | `prove-red --base <ref>`   | new `@ac` tests must fail on the merge base, on an assertion                                      |
| `atlas.mjs`       | `atlas [--base <ref>]`     | feature atlas checks                                                                              |
| `atlas-build.mjs` | `atlas:build`              | atlas → one HTML page                                                                             |
| `lib/paths.mjs`   |                            | protected, product, housekeeping paths: the one list hooks, gate and doctor share                 |
| `schemas/`        |                            | JSON Schemas: spec frontmatter, `tasks.yaml`, `workorder.json`, `features.json`, `approvals.json` |
| `test/`           | `npm run test:factory`     | every rule's negative test, in fixture git repos (`@guard <module>/<rule>`)                       |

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
