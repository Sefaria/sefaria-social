# The factory's design

Why the factory is as it is (spec 095). The factory's code, hooks and rules cite these sections by number ("plan 5.5" means
section 5.5 below). How to work in it: [working-in-the-factory.md](runbooks/working-in-the-factory.md). What it was before and
why it shrank: [decisions/0095-factory-distilled.md](decisions/0095-factory-distilled.md). It replaces section 5 of
[PLAN.md](PLAN.md), which describes the factory as first planned and is kept as it was written.

## 2. Principles

1. **The owner reads no code.** They answer questions on the stories, approve them, review architecture and merge the
   promotion to `main`. A step that exists to show them something or to wait for them is not built.
2. **The spec is the shared asset.** Acceptance criteria and executable scenarios. The owner
   approves it once, as a story: a story in Ready on the Labs board is an approved spec.
3. **Rules that must hold are written down where the builder reads them** (`.claude/rules/`, `REVIEW.md`, the spec's
   criteria) and checked by a test or a command where one can be.
4. **The writer never grades its own work.** A fresh read-only session reviews each change.
5. **Evidence, not assertion.** A claim of "verified" is a command and its output.
6. **A green check must prove something.** Every guard has a negative test that injects the fault and expects red.
7. **Start small.** A part that stops earning its cost is removed.

## 5. The factory, concretely

### 5.1 The pipeline

```
story in Planning → questions → the owner moves it to Ready → spec + plan → build (task by task) → dev → a person promotes to main
```

`/grill-architecture`, then `/build-spec`, which runs `/shape-spec` and `/plan-spec` on the Ready story, `/build-task` for
each task, `/review` on its pull request and the built-in security review once before landing.

### 5.2 The spec

`specs/NNN-slug/spec.md` (frontmatter validated by `factory/schemas/spec.schema.json`) and `acceptance.feature`, where every
criterion `AC-001` has a scenario tagged `@AC-001`. A story that needs more than about eight tasks is split while it is in
Planning. It is written from the Ready story, whose number is its `story`. Once written it changes only in a commit of its
own that says why; no criterion is removed and `risk` does not change.

### 5.3 The plan

`specs/NNN-slug/plan.md` holds the approach and the task list (`## Tasks`): each task's criteria, what it depends on, its verify
commands and the features it completes. `npm run factory -- check NNN` says which criterion has no scenario; with `--built`,
which has no tagged test and which listed feature is not built.

### 5.4 Hooks

Two, registered in `.claude/settings.json`. `post-edit-check` formats and lints the file just edited. `stop-verify` runs
typecheck, lint and the related tests that need no database, and sends the agent back on a failure. Neither blocks an edit.
A hook is for a cheap check that must run every time; judgement belongs in a skill.

### 5.5 Tests

The rules are in `.claude/rules/tests.md`. In short: every criterion has a tagged test (`// @ac NNN/AC-xxx`); it fails on the
base on an assertion before the code exists (`npm run factory -- prove-red --base <ref>`); integration tests use real
Postgres; end-to-end tests run against the harness and the built server.

### 5.6 Owned paths

`factory/lib/paths.mjs` lists the paths CODEOWNERS names a human owner for: `.github/**`, `.claude/**`, `factory/**`,
`CLAUDE.md`, `REVIEW.md`, under `app/src/server` `auth/**`, `webhooks/**` and `db/migrations/**`, the pinned contract
(`packages/host-contract/pinned/**`) and `packages/relay/wrangler.toml`. A change under the last five, and any existing test that lost or changed a line, is listed by `npm run factory -- risk-files --base <ref>`; the
review gives each a verdict.

### 5.7 Review

The `review` skill starts a fresh read-only `reviewer` agent with the diff, the risk files and `REVIEW.md` as it is on the
base branch. A CRITICAL or HIGH finding, or a risk file without a `sound` verdict, blocks. A review that did not run is
`NOT RUN`, never a pass.

### 5.8 CI

One workflow, `.github/workflows/ci.yml`: the jobs `static`, `unit`, `integration`, `build`, `contract`, `container` and
`e2e-harness`, counted by `result`, the only required check. No job of it holds a secret. Two other workflows belong to the
product: `release.yml`, and the disabled journeys against the real reader.

### 5.9 Factory health, the nightly and the retro

`npm run factory -- doctor` checks the factory itself. The nightly (every vitest project three times, the dependency audit, `doctor`, the pinned contract against the reader's; end-to-end runs only in CI) and the weekly retro are scheduled tasks on the owner's
computer ([automations.md](runbooks/automations.md)).

### 5.10 The feature atlas

`docs/features/features.json`: one entry per feature a user or another system can observe, with its status (`planned`,
`built`, `verified`, `retired`), criteria and tagged tests. Ids are never reused or renumbered. The pull request that completes
a feature sets `built`, lists its tests and adds a line to `docs/features/CHANGELOG.md`. `npm run factory -- atlas` fails on an
entry that does not match its schema, a repeated id, an unknown id or a wrong or missing name in a `// @feature ID Name` tag, a
built feature with no tagged test, a `tests` list that differs from the tags, a criterion listed twice or missing from its
spec, and a criterion of a shipped spec under no feature. With `--base` it also fails on a new route, API endpoint or
host-contract member without an atlas change, and on a newly built feature with no CHANGELOG line. `npm run atlas:build`
renders it to one HTML page.
