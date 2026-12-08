# Plan: 087 approve-on-the-pull-request

## Approach

An owner's comment `approve spec NNN` (or, from a different account, an approving review) is turned into a record that the gate
can trust and find again, then the gate reads the record.

1. **Record.** A new workflow, `spec-approval.yml`, runs on `issue_comment` (pull requests only) and `pull_request_review`. It
   runs the factory from the default branch, never code from the pull request. `factory approval record` checks the comment
   (author is a listed owner, a user account, not posted through an app, body is exactly the phrase), reads `spec.md` and
   `acceptance.feature` at the pull request's head with `git show` (data, not executed), computes the content hash, and posts
   one reply as `github-actions[bot]` carrying a marker: spec id, hash, approver login, the id of the owner's comment. A comment
   that does not count gets a reply naming why. The reply is the record: its author is attested by GitHub, and it is bound to a
   content hash, so no commit id, timeline or commit status is needed and a squash merge does not lose it. The workflow then
   re-runs the failed jobs of the latest `ci` run for that head, so `result` is re-evaluated with no new commit (AC-005).
2. **Read.** `factory/approval.mjs` is a pure function over an "evidence" document (owners, comments and reviews of the candidate
   pull requests): a spec is approved at hash H when a record by `github-actions[bot]` names H and the owner's comment it points
   to still exists, is unedited, and still passes the checks above. `factory/approval-github.mjs` builds the evidence from the
   REST API: the current pull request, plus the pull requests associated with the commit that last changed the spec's two files
   (for a spec that is already on the base). The gate takes the evidence from `--approval-evidence <file>` (tests), or fetches
   it when `GITHUB_TOKEN` and `GITHUB_REPOSITORY` are set, or reports "not checked" in a notice (AC-008).
3. **Gate.** `approved` passes on a matching `specs/approvals.json` entry (AC-009) or an approval in the evidence (AC-004); in
   the second case a draft work order is accepted, so nothing is recompiled. The failure prints the pull request's URL and the
   exact comment (AC-006); the pass prints the approver and the comment URL (AC-007).
4. **Owners.** `factory/owners.json` lists the logins that may approve; the workflow and the gate read it from the base, so a
   pull request cannot add its own author. `factory doctor` fails when it is empty or missing. First content: `akiva10b`, to be
   confirmed by the owner in review.
5. **Guard.** `approval.mjs` exports the deny patterns for agent sessions (the approval phrase in a shell command, the reviews
   endpoint); `factory doctor` fails when `.claude/settings.json` lacks one (AC-010). Docs, the specs rule, the two skills and
   `CLAUDE.md` stop telling the owner to run `approve` as the only way.

## Tasks

- T-001 Approval from evidence: owners, the phrase, what counts and why not (AC-001, AC-002, AC-003, AC-011)
- T-002 The gate reads approvals from evidence and says where to approve (AC-004, AC-006, AC-007, AC-008, AC-009)
- T-003 Recording workflow, the GitHub fetcher and the re-run (AC-001, AC-005, AC-011)
- T-004 Agent guard in doctor, docs, rule and skills (AC-010); completes OPS-096

## Tests

Every AC has a test tagged `// @ac 087/AC-xxx` in `factory/test/acceptance-087.test.mjs`, driving the factory CLI only on
fixture git repositories and evidence files, so it loads on the merge base and fails there on an assertion: the base has no
`approval` command and its gate ignores evidence, so the expected "approved" output is absent. AC-005 is tested at the seam the
workflow calls (`approval record --dry-run` prints the record and the re-run it would request) plus a doctor check that
`spec-approval.yml` triggers on both events. New guard rules get negative tests tagged `@guard approval/<rule>`.

## Risks

- A session that holds the owner's token can post the phrase (accepted in the spec). The through-app check covers sessions that
  reach GitHub through an app; T-003 must confirm on a real pull request that such comments carry `performed_via_github_app`,
  and say so in its PR if they do not.
- `issue_comment` workflows hold a write token. The job needs `pull-requests: write` and `actions: write` only, checks out the
  default branch, and treats pull request content as data.
- A workflow changed inside a pull request could post a fake record as `github-actions[bot]`. `.github/**` is protected and
  owner-reviewed; the gate also re-checks the owner's comment the record points to.
- The record is found through the pull request associated with the spec's last content commit. If that lookup returns nothing
  (history rewritten), the spec reads as not approved and the fallback is `factory approve`.
- `doctor`'s `workflows` rule applies to the new workflow: top-level `permissions`, `timeout-minutes`, pinned actions.
