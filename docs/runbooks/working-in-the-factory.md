# Working in the factory

How a change gets from an idea to `main`. The factory is skills, two hooks, one CI workflow of seven jobs feeding `result`,
seven commands (`npm run factory -- help`) and two scheduled tasks. Why: [factory-design.md](../factory-design.md).

## The pipeline

1. **Questions** (`/grill-architecture`): the owner is questioned on the stories in Planning, or on a document, and the answers
   are written into the stories.
2. **Approval:** the owner moves a story from Planning to Ready. A story in Ready is an approved spec; nothing else is asked.
3. **Spec and plan** (`/build-spec`, or `/build-spec sc-<number>` for one story): the story moves to Building, and
   `specs/NNN-slug/` (`spec.md`, `acceptance.feature`, `plan.md`) is written from it on the build branch `b/NNN-slug`.
4. **Build:** one task at a time. Each task is built by `/build-task NNN/T-xxx`: test first, `prove-red`, `/verify`, a pull
   request, `/review` by a fresh session. It merges into the build
   branch only on a passed `result` and a passed review of the same head commit.
5. **Landing:** `check NNN --built`, one security review of the whole build, then one pull request into `dev`. Its body lists
   each choice the story left open, each spec change with its reason, each task not built, each risk file with its verdict,
   each review finding left open and the security findings. It merges when `result` passes.
6. **Promotion:** a person runs `npm run factory -- promotion`, opens the pull request from `dev` to `main` and merges it. No
   agent does. This is the undo point.

With no story named, `/build-spec` then takes the next Ready story, until none is left.

Commits carry `Spec: NNN` (`git commit --trailer "Spec: NNN"`); `promotion` reads it.

## The Labs board

The team Labs in Shortcut, with its workflow Labs. Look the team and the states up by name.

| State    | Means                                          | Who moves a story there                         |
| -------- | ---------------------------------------------- | ----------------------------------------------- |
| Planning | Not agreed; the owner is questioned on it here | new stories start here                          |
| Ready    | An approved spec                               | the owner only: the move is the approval        |
| Building | A session is building it                       | `build-spec`, before anything else              |
| Done     | Its landing pull request is merged into `dev`  | the board's automation; an agent never moves it |
| Deployed | It is on `main`                                | not the factory                                 |

- The board also holds stories of other repositories. A story built here has the line `Repository: Sefaria/sefaria-social`; a
  Ready story without it is approved, but not built here, and `build-spec` names it in its report.
- The landing pull request's title ends in `[sc-<number>]`, so the automation can find the story. No task's branch, commit or
  pull request names the story: its merge would look like the landing.
- A build that stopped goes on without a new approval: `/build-spec sc-<number>` on its story in Building. The comment on the
  story names the spec and the build branch.
- To take an approval back, move the story out of Ready. Once it is in Building, tell the session; a build whose story has left
  Building does not land.
- The state is read from Shortcut each time. When Shortcut cannot be read, nothing is built.

## When the build stops, and when it goes on

The build stops to ask the owner only for a change the spec did not foresee that is a new service, data store or outside
system; a breaking change to the public API; a change to who can see what; or a change to what a person using the app sees.
For every other change it goes on:

- A check fails or the review blocks: it fixes it, at most six reviews and six red `result`s a task. It never weakens a test.
- The spec is wrong: a commit of `spec.md` and `acceptance.feature` alone with `--trailer "Spec: NNN" --trailer
"Spec-Change: NNN <why>"`, listed in the landing pull request.
- A task cannot be built: it stays a draft pull request, is named with its reason in the landing body, and the rest is built.
  To take such a task up again after the landing, tell a session which tasks remain.

To stop a build, tell its session. To undo a landed change, revert its commit on `dev`, or do not promote.

## Spec numbers

| Milestone                                     | Range   |
| --------------------------------------------- | ------- |
| F1 (the pipeline proof)                       | 000     |
| P1 contract, fake host, harness, routing      | 001–004 |
| P2 server and identity                        | 005–008 |
| P3 rooms                                      | 009–014 |
| P4 feed and cards                             | 015–018 |
| P5 release                                    | 019–021 |
| Factory specs                                 | 080–099 |
| Product specs shaped after the factory ranges | 100–    |

## Hooks (`.claude/settings.json`)

- `post-edit-check` (after Edit/Write): Prettier and ESLint on the one file; never blocks.
- `stop-verify` (on Stop): typecheck, ESLint on changed files and the related `unit` and `factory` tests; exit 2 keeps the
  agent working. Tests that need a database or a container are left to CI.

## Tests and the atlas

- Tag each acceptance test `// @ac NNN/AC-xxx`. `prove-red --base <ref>` runs new or changed `@ac` tests on the merge base and
  requires an assertion failure there; the builder runs it, CI does not.
- Tag each feature's tests `// @feature AREA-NNN <name exactly as in the atlas>`. `factory atlas` fails on an entry that
  does not match its schema, a repeated or unknown id, a name that is missing or does not match, a `built` feature with no
  tagged test, a `tests` list that differs from the tags, a criterion listed twice or missing from its spec, and a criterion
  of a shipped spec under no feature; with `--base` also on a new route, API endpoint or host-contract member without an atlas
  change, and on a newly built feature with no CHANGELOG line. `npm run atlas:build` renders the atlas to `dist/atlas/index.html`.

## Required checks

- `result` — the only required check; it aggregates `static`, `unit`, `integration`, `build`, `contract`, `container` and
  `e2e-harness`.

## Factory health

`npm run factory -- doctor` checks: hooks registered ⇔ present; every guard rule has a negative test tagged `@guard <id>` and
those tests pass; required checks exist as jobs; every CI job is aggregated by `result`; skill and agent frontmatter, and no
`$` followed by a digit in a `SKILL.md`; protected paths have a code owner; `CLAUDE.md` ≤ 150 lines; relative doc links
resolve; the pinned contract matches its recorded hash; workflows have time limits and pinned actions; CI runs on pushes to
both branches; and no document, skill or rule names a part spec 095 removed. CI runs it with `--skip-tests`; the nightly runs
it in full.
