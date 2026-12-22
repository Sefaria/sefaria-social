# Working in the factory

How a change gets from an idea to a merge in this repo (plan sections 5.1–5.10). Every product change after F1 goes this way.
The commands are `npm run factory -- <command>`; `npm run factory -- help` lists them.

## The pipeline

1. **Spec** (`/shape-spec`): `specs/NNN-slug/spec.md` + `acceptance.feature`. Anyone may write it, an agent included.
2. **Agreement**: a human code owner reviews the spec PR (CODEOWNERS covers `specs/**`) and, after approving, runs in their own
   terminal `npm run factory -- approve NNN --by <their email>`. This writes `specs/approvals.json` with the content hash of
   `spec.md` + `acceptance.feature`. The command refuses bot/agent emails and refuses to run inside an agent session or CI.
3. **Plan** (`/plan-spec NNN`): `plan.md` + `tasks.yaml`, compiled (step 4). The planning session ends with the plan
   page the owner approves from: `npm run factory -- present NNN` renders it from the spec's files (the planner adds only
   an optional `figures.html` drawing), the session publishes it as a private artifact and records its address in
   `specs/NNN-slug/page.json`. `factory doctor` fails if the plan-spec skill loses these steps (`plan-page-step`).
4. **Compile**: `npm run factory -- compile NNN` writes `workorder.json` (and creates `planned` atlas entries). Before approval,
   `compile NNN --draft` writes a work order marked `"approved": false`: agents may build from it locally, but CI's
   `spec-gate` refuses it.
5. **Build** (`/build-task NNN/T-xxx`): one task, one session, one PR, test first. The skill writes `.factory/active.json`;
   the `guard-paths` hook then allows edits only inside that task's file globs. Commits carry trailers:
   `--trailer "Spec: NNN" --trailer "Task: NNN/T-xxx"` (the task with its spec number, so a pull request that names
   several specs is judged task by task; doctor's `qualified-trailer` checks the build skill says so).
6. **Verify** (`/verify`): commands and real output in the PR body, ending in `VERDICT: PASS`.
7. **Independent review** (`npm run factory -- review run --base origin/<base>`): the builder's last act before the PR. The
   local Codex CLI, a different model from the builder, reads the diff under the base's `REVIEW.md` with writes denied; its
   evidence block goes in the PR body. A CRITICAL or HIGH finding is blocking: the builder fixes it and reviews again (at
   most three blocking reviews in a row) or answers it in the PR body. `review check` right before the PR catches a review
   of an older commit. A blocking and unanswered, stale or not-run review means the PR is opened as a draft that says so.
   `factory doctor` fails if the build-task skill loses this step (`build-review-step`). Details: `factory/README.md`.
8. **CI**, then the merge. A task's PR targets the spec's build branch `b/NNN-slug` and is merged there by the orchestrating
   session (step 9) only when `factory landable` says yes. A spec PR and a finished build's PR target `dev`. Only a person
   merges to main.
9. **The whole build** (`/build-spec NNN`): after the one approval, one session works the spec to the end. It asks
   `npm run factory -- next NNN` for the task to build after `git fetch origin` (it reads `origin/b/NNN-slug`, and refuses
   a stale local build branch), starts one builder per task (step 5, unchanged, on a branch cut from the build branch),
   checks the builder's report against the repository, waits for CI's `result`, asks `npm run factory -- landable --pr
<n>` and, only on `landable: yes`, merges into the build branch with `gh pr merge <n> --merge --match-head-commit
<head_sha>` (the head landable printed), and repeats. A stop is committed and pushed on the build branch, so every
   later session sees it. At `done` it opens one PR from the build branch into the landing branch (`dev`, named in
   `factory/branches.json`), runs `npm run factory -- report NNN --json` and renders the result page with
   `npm run factory -- present NNN --result --report <file>` and publishes it. Then it waits for `result`, asks
   `npm run factory -- landable --pr <n>` again (for a landing: every task merged, no stop, `result` green, nothing blocking
   in the report, main requires a pull request) and, only on `landable: yes`, merges into `dev` pinned to the head it
   checked. It ends by sending the owner the lines of `npm run factory -- report NNN --notify` (printing them when the
   session has no notification tool); a stop does the same. Before its first builder it merges main into `dev` when `dev`
   does not contain main's head (after a promotion). If `dev` does not exist, it pushes the build branch, tells the owner
   and opens no PR. `factory doctor` fails if the skill loses a step, a stop or a protection: the fetch, the pinned
   merges, the landing check after the result page, the message to the owner at a landing and at a stop, a "never merge
   into the default branch" rule (`build-spec-steps`).
10. **Promotion**: a person promotes `dev` to main. `npm run factory -- promotion` is the report: the specs and tasks on
    `dev` that main lacks, whether `result` passed on `dev`'s head, and whether `dev` contains main's head (exit 1 when
    either does not hold). The person opens the PR from `dev` to main and merges it; no agent does.

### End to end, and where a person acts

Shape the spec (`/shape-spec`), plan it and publish its page (`/plan-spec`), and the owner approves once, with
`approve spec NNN` on the page's pull request; that approval covers the spec, the plan and the tasks. Then `/build-spec NNN`
runs without anyone until the build is merged into `dev` and the owner is told, or until it stops. It stops, and records why with
`npm run factory -- stop NNN --reason <id> --task T-xxx --detail <text>`, for four reasons only: `review-limit` (the review
still blocks after three rounds), `ci-red` (CI's `result` is red after two fixes), `file-outside-task` (a task needs a file
outside its list) and `spec-change` (the spec would have to change). The stop is `specs/NNN-slug/stop.json` on the build
branch; `next` prints it instead of a task and the result page shows it first. A person clears it by deleting the file (or
by telling a session to), after fixing the cause. A reviewer that cannot run at all is not a pass and not a stop: the
session pauses and says why. Later a person promotes `dev` to main (step 10). The planning session may poll `npm run factory -- next NNN` for up to 24 hours after
publishing the page and start the build when it stops refusing; any later session starts it by name.

A change to an agreed spec is its own PR: edit, human review, re-approve, recompile. Because approval is by hash, any edit to
`spec.md` or `acceptance.feature` makes the approval and the work order stop matching.

One approval covers the plan too: an owner's `approve spec NNN` on a pull request that holds `plan.md` and `tasks.yaml`
is recorded with a `plan_hash` of both, next to the spec's hash. A later change to the plan or the tasks is reported, not
refused: `approval check NNN --evidence <file>` names each plan file that differs from the approved one (read at the
record's commit) and still exits 0. A record without `plan_hash` (approved before the plan existed) says so.

## What the gate says, and what to do

`spec-gate` (`factory/gate.mjs`) reads the PR's changed files (merge base…head) and commit trailers from git. Lanes:

| Lane         | When                                                                                                  | Result                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| housekeeping | only `docs/**`, Markdown (not `CLAUDE.md`, `REVIEW.md`, `.claude/**`, specs), snapshots, ignore files | pass                                                                             |
| spec         | only `specs/**` (+ housekeeping)                                                                      | pass after validating the spec; a code owner approves it in review               |
| trivial      | ≤ 30 changed lines, no new file, no protected path, no dependency change, no spec file                | pass with a notice                                                               |
| full         | anything else                                                                                         | needs a spec, an approved work order, and every changed file inside a named task |

Failures and their fixes (the gate prints the same text):

| Gate says                                                                  | Fix                                                                                                                                            |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `no 'Spec:' trailer on any commit in this PR`                              | build from a work order (`/build-task`), or `git commit --amend --trailer 'Spec: NNN' --trailer 'Task: NNN/T-001'`; no spec yet: `/shape-spec` |
| `no 'Task:' trailer`                                                       | add `Task: NNN/T-xxx` (a bare `Task: T-xxx` is still read when one spec is named)                                                              |
| `Task: T-xxx is ambiguous (several named specs have it)`                   | write it with its spec, as the fix names: `Task: 123/T-001`                                                                                    |
| `spec NNN does not exist`                                                  | shape it                                                                                                                                       |
| `spec NNN has no work order` / `workorder.json is stale`                   | `npm run factory -- compile NNN` (after a spec, feature or tasks change)                                                                       |
| `spec NNN not approved`                                                    | a human code owner reviews and runs `approve NNN --by <email>`, then `compile NNN`; commit both files                                          |
| `spec NNN is approved but … is still a draft`                              | `npm run factory -- compile NNN` (without `--draft`)                                                                                           |
| `N changed file(s) are outside the named task(s)`                          | move them to their own PR, or add them to the task's `files` (a planning change) and recompile                                                 |
| `this PR changes the agreed spec NNN … and product code together`          | split: spec change first, in its own PR                                                                                                        |
| `task(s) complete AREA-NNN but docs/features/features.json is not updated` | set the entry `built`, list its tagged tests, add a `docs/features/CHANGELOG.md` line                                                          |

A new spec may arrive in the same PR as its first build (the owner reviews spec and code together); the gate then needs
the approval recorded in that PR. Changing a spec that was already agreed on the base is what must be split.

The PR that introduced the factory (F1) is the one bootstrap case: when the base has no `factory/gate.mjs`, non-product
files are exempt from task coverage and the gate prints a `bootstrap` notice. Product files are never exempt.

## Spec numbers

| Milestone                                      | Range   |
| ---------------------------------------------- | ------- |
| F1 (the pipeline proof)                        | 000     |
| P1 contract, fake host, harness, routing       | 001–004 |
| P2 server and identity                         | 005–008 |
| P3 rooms                                       | 009–014 |
| P4 feed and cards                              | 015–018 |
| P5 release                                     | 019–021 |
| F2 factory specs (agent lanes, metrics, retro) | 080–089 |
| F3 factory flow (plan page, automatic build)   | 091–099 |
| Product specs shaped after the factory ranges  | 100–    |

Factory specs touch protected paths (`factory/**`, `.github/**`, `.claude/**`), so they are `risk: high`.

## Local guards (Claude Code hooks, `.claude/settings.json`)

- `guard-paths` (before Edit/Write): blocks protected paths (`factory/lib/paths.mjs`) outside a `risk: high` work order, blocks
  `specs/approvals.json` always, and blocks product code (`app/`, `packages/`, `harness/`, `e2e/`) unless
  `.factory/active.json` names a task whose globs match. Specs are open to agents.
- `post-edit-check` (after Edit/Write): Prettier + ESLint on the one file; never blocks.
- `stop-verify` (on Stop): typecheck, ESLint and related unit tests on changed files; exit 2 keeps the agent working.

The hooks guard the file tools, not shell commands; CI's `spec-gate` is the backstop. Details: `docs/decisions/0002-claude-code-hooks.md`.

## Tests and the atlas

- Tag each acceptance test `// @ac NNN/AC-xxx`. `prove-red` runs new or changed `@ac` tests on the merge base and requires an
  assertion failure there.
- Tag each feature's tests `// @feature AREA-NNN <name exactly as in the atlas>`. `factory atlas` fails on an unknown id, a
  name that does not match, a `built` feature with no tagged test, and (in CI, with `--base`) a new route, API endpoint or
  host-contract member without an atlas change. `npm run atlas:build` renders the atlas to `dist/atlas/index.html`.
- Atlas corrections go through idempotent scripts in `docs/features/tools/`.

## Required checks

- `result` — the only required check; it aggregates `changes`, `static`, `unit`, `build`, `spec-gate` and `prove-red`.

## Factory health

`npm run factory -- doctor` checks: hooks registered ⇔ present; every guard rule has a negative test tagged `@guard <id>` and
those tests pass; required checks exist as jobs; every CI job is aggregated by `result`; skill and agent frontmatter, and no
`$` followed by a digit in a `SKILL.md`; protected paths have a code owner; `CLAUDE.md` ≤ 150 lines; relative doc links
resolve; the pinned contract matches its recorded hash (from P1); the build-task skill keeps its review step and the
plan-spec skill its closing steps (render, publish, `page.json`). CI runs it with `--skip-tests` right after the factory tests.
