# Factory

The deterministic half of the software factory. Plain Node ESM, no build step: `npm run factory -- <command>`. The other
half is the skills in `.claude/skills/`, the two hooks and CI. A Labs story in Ready is an approved spec (spec 096).

| File              | Command                   | What                                                                                                           |
| ----------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `check.mjs`       | `check NNN [--built]`     | every criterion has a scenario; `--built`: also a tagged test, and every listed feature built                  |
| `risk-files.mjs`  | `risk-files --base <ref>` | the files a reviewer must rule on, one per line: auth, webhooks, migrations, existing tests that lost a line   |
| `prove-red.mjs`   | `prove-red --base <ref>`  | new `@ac` tests must fail on the merge base, on an assertion                                                   |
| `atlas.mjs`       | `atlas [--base <ref>]`    | feature atlas checks                                                                                           |
| `atlas-build.mjs` | `atlas:build`             | atlas → one HTML page                                                                                          |
| `promotion.mjs`   | `promotion`               | what a promotion of the landing branch to the default branch would carry, and whether it is ready              |
| `doctor.mjs`      | `doctor [--skip-tests]`   | factory health; also fails when a document, skill or rule names a part spec 095 removed                        |
| `branches.json`   |                           | the default branch (`main`, a person merges to it) and the landing branch (`dev`)                              |
| `lib/`            |                           | git and files (`repo`), specs (`spec`), globs, path classes (`paths`), branch names, read-only `gh api` (`gh`) |
| `schemas/`        |                           | JSON Schemas: spec frontmatter, `features.json`, `branches.json`                                               |
| `test/`           | `npm run test:factory`    | every rule's negative test, in fixture git repos (`@guard <module>/<rule>`)                                    |

Every rule is listed in its module's exported `RULES`; `doctor` fails when a rule has no test tagged `@guard <module>/<rule>`.

## The branch names (`branches.json`)

`factory/branches.json` is `{ "default": "main", "landing": "dev" }` (schema `schemas/branches.schema.json`). No factory
module names either branch as a literal. `lib/branches.mjs`'s `loadBranches(root)` validates the file and throws naming it
when it is missing, not JSON, not the schema's shape, or names one branch twice. Commands read the file of the repository at
`--root`, or, when that repository has none (a test's fixture), the file of the checkout the factory runs from. `doctor`'s
`landing-branch` check reads the repository's own file and also fails when `.github/workflows/ci.yml` does not run on pushes
to both branches.

## `promotion [--facts <file>] [--json]`

It prints the specs named by `Spec:` trailers in `origin/<default>..origin/<landing>`, each with the tasks its commits name
and its `Spec-Change: NNN <why>` trailers; each test of the default branch that lost lines or was renamed out of the tests; whether CI's `result` passed on
the landing branch's head; and whether the landing branch contains the default branch's head. Exit 1 when `result` did not
pass or the head is not contained, each said in one `  x` line with what to do (guard `promotion/ready`). `result` is read
through `gh`, or from `--facts <file>` (`{ "branch", "head_sha", "result" }`, for tests). It merges nothing and opens
nothing: a person opens and merges the promotion.
