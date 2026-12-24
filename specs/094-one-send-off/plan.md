# Plan: spec 094, one "send it" after a grilling on the architecture document, and one review at the end

## Approach

The approval already names the commit it was given at. So git can answer what changed since, and the factory can ask "is
everything that changed on record?" instead of "is this the same text?". That one question replaces the re-approvals. The rest
follows: a build that may correct its own spec has no reason to stop, and a build that does not stop has to say, at the end and
in one place, everything it did differently.

### One approval lasts for the whole build (`factory/since-approval.mjs`, AC-001 to AC-005, AC-014)

- `approvalFromEvidence` keeps deciding on the exact text. When that fails it also answers the newest valid approval of another
  text. `approvalOf` takes it from there: it walks the commits since the approved one and accepts only recorded changes.
- A recorded change holds `spec.md` and `acceptance.feature` and nothing else. The work order is recompiled in the next commit:
  it holds the spec's hash, so a change that carried it could never be reverted alone.
- The bounds are checked by code, not asked of the agent: an approved criterion that is gone, another `risk`, a protected path
  the approved plan does not name, or a spec already built on the base each end the approval's reach.
- The approval is looked for on the pull requests from the spec's own branches (`s/<folder>`, `b/<folder>`), open or merged, and
  on those of the spec's first and latest commits. By commit alone GitHub answers only open ones until `dev` reaches main:
  the approvals of 100, 101, 103, 104 and 105 were not found that way on 2026-12-22, and are with this change.

### A build goes on (`factory/build.mjs`, `review.mjs`, the skills, AC-006 to AC-009)

- `aside.json` lists the tasks given up on. `next` leaves them and what waits on them out; `landable` lets the rest land and
  says what is missing. Six blocking reviews, or six fixes of a red `result`, is the limit, so no loop is endless.
- `stop.json` and its four reasons still block a build, for stops recorded before this. A session records one only when the
  owner says so (`owner-asked`).
- The skills say what to do in place of each stop, and doctor (`build-goes-on`) fails when they stop saying it. REVIEW.md
  makes a test weakened to pass a CRITICAL finding, so the independent review looks for it.

### The questions come first (`.claude/skills/grill-architecture`, `approval.mjs`, AC-010 and AC-011)

- A new skill holds the order: questions, a summary to agree on, specs, plans, one approval, build. It uses `shape-spec`,
  `plan-spec` and `build-spec` as they are. Doctor (`grill-steps`) checks the order.
- `approve spec 111 112` records one approval per spec, so a document that became several specs still takes one comment.

### One review at the end (`report`, `present`, `promotion.mjs`, AC-012 and AC-013)

- `report` lists the new differences first, and `present --result` shows them. `promotion` lists them for every spec that `dev`
  would carry to main, with each spec's result page.

## Tasks

1. T-001 the approval and the gate. Completes OPS-107.
2. T-002 tasks set aside, `next`, `landable`, the review limit, the build skills. Completes OPS-108.
3. T-003 the grilling skill and one comment for several specs. Completes OPS-109.
4. T-004 the report, the result page and the promotion. Completes OPS-110.

They are built together, in one pull request with this spec, because the owner approves the change under today's rules once.

## Test strategy

Acceptance tests are in `factory/test/acceptance-094.test.mjs`, run through the CLI on fixture repositories, so they load on the
merge base and fail there on an assertion. Cases below the commands are in `since-approval.test.mjs`.

| Criterion | Test, and why it fails today                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | A recorded change with product code in the same pull request passes the gate, `next` and `approval check`. Today: "not approved". |
| AC-002    | No trailer, code in the same commit: refused by name. A plain `git revert`: accepted. Today neither message exists.               |
| AC-003    | A removed criterion and a raised risk are refused with their reason. Today the reason is only "content changed".                  |
| AC-004    | A widened list that reaches `REVIEW.md` is refused. Today the gate passes it.                                                     |
| AC-005    | A finished spec changed again asks for a new approval. Today it says "not approved" and "together".                               |
| AC-006    | `aside`, then `next` hands out the other task, then `done`. Today there is no such command.                                       |
| AC-007    | A build with one task set aside lands and says what is missing; with nothing merged it does not.                                  |
| AC-008    | The seventh review does not call Codex, the fourth does (the test of 088/AC-007, changed).                                        |
| AC-009    | Each instruction removed from a skill fails doctor by name. Today doctor does not look.                                           |
| AC-010    | The skill with its steps out of order fails doctor. Today there is no skill.                                                      |
| AC-011    | Two specs in one comment give two records; one missing gives none. Today the phrase is refused.                                   |
| AC-012    | `report` answers exactly the four new differences, and the result page shows them.                                                |
| AC-013    | `promotion` prints them for the spec, and the test of main that lost a line.                                                      |
| AC-014    | `next` with a `gh` that answers as GitHub does after the merge hands out T-001. Today it is refused as not approved.              |

## Risks

| Risk                                                                              | What the plan does about it                                                                                                                                                           |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A build changes the spec until it describes whatever was built.                   | No approved criterion can go, each change carries its reason and the text before and after, and the owner reads them all in one list before main. The owner chose this over stopping. |
| A build gets green by weakening a test.                                           | The skills forbid it, the independent review treats it as CRITICAL, and the report lists every test that lost lines, by task. Whether it is weaker stays a person's judgement.        |
| A build widens its files until it can change its own rules.                       | Protected paths stay as the approved plan named them, at the gate, and `risk` cannot change.                                                                                          |
| A half-built feature reaches `dev`.                                               | Each merged task passed CI and review alone, tasks that wait on the missing one are not built, and `dev` is not main: the promotion names what is missing.                            |
| The gate that judges this pull request is the one it changes.                     | It was also run with `dev`'s own gate, which asks for the owner's approval as today.                                                                                                  |
| Spec 093 changes the same files.                                                  | It is approved and not built. Build it after this one; its `review-limit` stop becomes a task set aside, recorded as a spec change.                                                   |
| The recorder on main does not know `approve spec 111 112` until this is promoted. | One comment per spec works meanwhile. The approval of this spec needs only today's phrase.                                                                                            |
