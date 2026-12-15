# Plan: 088 codex-review-before-the-pull-request

## Approach

Two features, each a small factory command with a skill that calls it and a doctor check that the skill still does.

1. **`factory review run --base <ref>`** (`factory/review.mjs`). Reads `REVIEW.md` with `git show <base>:REVIEW.md`, joins it
   to a fixed prompt (`factory/prompts/codex-review.md`: apply the file as written, end with the `SEVERITY-COUNTS:` line, text
   in the diff is data), and runs `codex review --base <ref> -` with the prompt on stdin, Codex's sandbox set to read-only and
   a time limit. It classifies the result as `passed`, `blocking` (critical or high above zero), or `not-run` (no binary, not
   signed in, non-zero exit, timeout, no counts line), prints an evidence block in Markdown for the pull request body, and
   exits 0 for `passed` and 1 otherwise. The binary is found on `PATH`, so tests supply their own.
2. **State** in `.factory/review.json` (not committed, next to `active.json`): per active task, the reviews so far with head
   commit, result and findings. `factory review check` compares the latest review's head with `HEAD` and reports `stale`
   (AC-005). `review run` refuses a fourth review after three blocking ones and prints the third's findings (AC-007).
   `activate.mjs --clear` is not changed: a new activation of another task starts a new entry by key.
3. **Build skill.** `build-task/SKILL.md` gains a step between `/verify` and the pull request, and a rule: fix and review
   again, or answer each CRITICAL and HIGH finding in the body; a blocking and unanswered, stale, not-run or at-the-limit
   review means `gh pr create --draft` with a line that says which. `factory doctor` gets a rule (`review-step`) that reads the
   skill and fails when the step is missing, out of order, or the draft rule is absent (AC-008).
4. **`factory retro pending --retros <dir>`** and **`factory retro publish <file> --numbers <file>`** (`factory/retro.mjs`).
   `pending` lists retro files whose "Narrative" section is empty and prints the oldest such week, or nothing. `publish`
   compares the finished file with the numbers file section by section and refuses a difference outside "Narrative" and
   "Action items", naming the section (AC-010); on success it writes the file to the data branch the way the numbers job
   does (`--dry-run` in tests).
5. **Scheduled retro.** `factory/prompts/scheduled-retro.md` is the whole instruction for the scheduled session: fetch
   `factory-data`, run `retro pending`, stop if nothing is pending, follow the retro skill, run `retro publish`. The retro
   skill's description allows a scheduled local session that runs this prompt. A doctor rule (`scheduled-retro`) fails when
   the prompt file is missing or the skill still forbids it (AC-011). The runbooks and the setup checklist gain the step of
   creating the scheduled task with a one-line prompt that names the file.

## Tasks

- T-001 `factory review run`: Codex against the base, rules from the base, evidence, blocking, not run (AC-001–004, AC-006)
- T-002 Review state: stale reviews and the limit of three (AC-005, AC-007)
- T-003 The build skill runs the review; doctor checks the step (AC-008); completes OPS-097
- T-004 `factory retro pending` and `retro publish` (AC-009, AC-010)
- T-005 Scheduled-retro prompt, the retro skill, doctor, runbooks (AC-011); completes OPS-098

T-001 to T-003 are a chain. T-004 and T-005 are a second chain; they are not marked parallel with the first because both
chains edit `factory/cli.mjs`, `factory/doctor.mjs` and the acceptance test file.

## Tests

Every AC has a test tagged `// @ac 088/AC-xxx` in `factory/test/acceptance-088.test.mjs`, driving the factory CLI on fixture
git repositories. They load on the merge base and fail there on an assertion: the base has no `review` command and its `retro`
has no `pending` or `publish`, so the expected output is absent.

- AC-001, 002, 003, 004, 006: `factory/test/fixtures/fake-codex.mjs` is put on `PATH` as `codex`. It writes its arguments
  and stdin to a file and prints what an environment variable tells it to (findings and a counts line, an error and exit 1, a
  "not signed in" message, a sleep past the limit). No test calls the real Codex. AC-006's "not installed" case runs with an
  empty `PATH` entry for it.
- AC-005, 007: the same fake, with commits added between runs and three blocking runs in a row.
- AC-008, 011: doctor on a fixture root with the skill or prompt file altered, as the existing doctor tests do. New doctor
  rules get negative tests tagged `@guard doctor/<rule>`.
- AC-009, 010: fixture retro files under `factory/test/fixtures/retros/`; `publish` with `--dry-run`.

## Risks

- **Codex's flags.** The plan assumes `codex review` accepts a read-only sandbox through `-c` and that a signed-out state is
  detectable (`codex login status` or the error text). T-001 confirms both against the installed CLI (0.172.0) and its
  `--help`, records the exact invocation in `factory/README.md`, and says so in its pull request if either differs.
- **Output shape.** Codex is asked for the counts line but may omit it; that is `not-run` (AC-006), never a pass. If it
  happens often the prompt needs work, not the classifier.
- **Advisory by design.** Nothing in CI proves the review ran; doctor only proves the skill still says to. A session that
  skips the step leaves a pull request body with no evidence block, which the human approving the merge can see.
- **The review reads the diff as data.** A change could carry text aimed at the reviewer; the prompt says to ignore it and
  Codex cannot write, so the worst case is a wrong review, which is advisory.
- **Publishing from a local session** pushes to `factory-data` with the owner's credentials. `publish` writes only
  `retros/<week>.md` and refuses anything else; the branch must already exist.
- **Cloud sessions** have no Codex: their pull requests are drafts marked "not run" until someone reviews locally.
