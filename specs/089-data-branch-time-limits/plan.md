# Plan: 089 data-branch-time-limits

## Approach

One file changes behaviour: `factory/metrics.mjs`. Its helper `commitToDataBranch` is the only writer of `factory-data`, so
every caller (`metrics record`, `metrics from-run`, `metrics publish`, and `retro publish` once spec 088 is merged) gets the
change without being edited.

The order is the point of the plan. A time limit creates a new case: a push is cut off after it reached the remote, and the
retry writes again. So retries are made safe first, and only then are they made possible.

1. **T-001, a retry never writes twice** (AC-005, AC-006).
   - In `pushLines`'s change function, a line whose exact text is already in the month's file is not appended. A line carries
     `at`, `run_id`, `run_attempt` and `job`, so identical text is the same job run.
   - In the helper, after `change()` and `git add -A`, an empty `git status --porcelain` means the branch already holds the
     content: return `{ ok: true, attempt, unchanged: true, files }` with no commit and no push. Today `git commit` fails
     there and the helper retries six times for nothing.
   - The CLI prints the unchanged case as done (`metrics: already on factory-data, nothing to write`), exit 0.
2. **T-002, every command has a time limit and the write has a total** (AC-001 to AC-004).
   - `g` takes a limit and kills with SIGKILL. A timed-out call is recognised by `code === "ETIMEDOUT"` or a set `signal`
     and becomes an error whose message is `timed out: git <command> gave no answer in <n> s`.
   - Limits, in one exported constant and settable by option so tests wait milliseconds: `ls-remote` 30 s, `fetch` 60 s,
     `push` 60 s, local commands 30 s, total 180 s. Each command's limit is the smaller of its own and the time left before
     the total, and no attempt starts after the total. So one write ends within 180 s plus cleanup, inside the `metrics`
     job's 5 minutes.
   - `ls-remote` today treats every failure as "the branch does not exist" and goes on to create it. A timed-out `ls-remote`
     must fail the attempt instead, or a slow remote would look like a missing branch. Exit code 2 alone means "no such
     branch".
   - A timeout is retried like a race. When attempts or the total run out, the result is
     `{ ok: false, timedOut: true, error }` and the error names the last command that timed out and what was not written.
     The CLI prints it through the existing paths: exit 1, or exit 0 as a notice under `--soft`.
   - New rule ids in `RULES`: `time-limit`, `no-double-write`, each with an `@guard metrics/<id>` test.

## Files

| File                                   | Task         | Change                                                   |
| -------------------------------------- | ------------ | -------------------------------------------------------- |
| `factory/metrics.mjs`                  | T-001, T-002 | the helper, `pushLines`, the CLI's messages              |
| `factory/test/metrics.test.mjs`        | T-001, T-002 | unit tests and guards                                    |
| `factory/test/acceptance-089.test.mjs` | T-001, T-002 | one test per AC, tagged                                  |
| `factory/test/fixtures/slow-git.mjs`   | T-002        | a `git` stand-in that sleeps for a named command N times |
| `factory/README.md`                    | T-001, T-002 | metrics store: the limits, what a timed-out write prints |
| `docs/runbooks/agent-lanes.md`         | T-002        | metrics: reading a timed-out write                       |

The atlas entry OPS-099 and `docs/features/CHANGELOG.md` are updated by T-002, which completes the feature.

## Risks

- **A slow remote taken for a missing branch** would push an orphan branch over nothing and be refused, or worse, succeed on
  an empty remote. Covered by the `ls-remote` change and a test that times out `ls-remote` and asserts no branch is created.
- **A killed git leaves a lock or a half worktree.** The `finally` block already removes the worktree and prunes; its own
  commands get the local limit and stay best-effort.
- **Deduplication hides a real second line.** Only byte-identical lines are skipped, and a re-run of a job has a different
  `run_attempt`. A test appends two lines that differ only in `run_attempt` and asserts both land.
- **Tests that wait.** Limits are options; the slow `git` sleeps a few hundred milliseconds against limits of about 100 ms.
  No test waits a real limit.
- **`retro publish` on 088's branch** passes its own change function and keeps its own fetch limit. It needs no edit; after
  both are merged, a test in 088's suite already covers its refusal paths. Nothing here depends on 088.

## Test strategy

Every test uses a real local bare remote (`cloneWithRemote` in `metrics.test.mjs`), no mocks of git.

| AC     | Test                                                                                                                   | Why it fails today                                  |
| ------ | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| AC-005 | push lines, push the same lines again: one copy in the file, one commit, `unchanged: true`                             | the second call appends a second copy               |
| AC-006 | publish a file, publish it again unchanged: one commit, `ok: true`, `unchanged: true`                                  | `git commit` fails, six retries, `ok: false`        |
| AC-001 | slow `git` sleeps on `fetch`: the result's error names `fetch` and the limit in seconds                                | no limit: the call waits for the sleep and succeeds |
| AC-002 | slow `git` sleeps on `push` once: `ok: true`, `attempt: 2`, the line is on the remote                                  | waits, then `attempt: 1`                            |
| AC-003 | slow `git` always sleeps: `ok: false`, `timedOut: true`, elapsed under the total; CLI exit 1, and exit 0 with `--soft` | no `timedOut`, no bound                             |
| AC-004 | normal remote: `attempt: 1`, `timedOut: false`, same file content as before                                            | the result has no `timedOut` field                  |

Guards: `metrics/no-double-write` (a duplicate line is not appended; lines that differ are), `metrics/time-limit` (a timed-out
`ls-remote` does not create the branch).
