---
id: "089"
title: Writing to the data branch gives up on a remote that does not answer, instead of waiting forever
status: proposed
features: [OPS-099]
owner: "@Sefaria/sefaria-social-owners"
surfaces: []
risk: high
contract_impact: none
---

## Problem

Everything the factory writes to the `factory-data` branch goes through one helper, `commitToDataBranch` in
`factory/metrics.mjs`: the metrics line of every CI job, the nightly's reports, the retro's numbers, and (after spec 088) the
retro a scheduled session publishes from the owner's machine. The helper runs `git ls-remote`, `git fetch` and `git push` with
no time limit. When the remote accepts a connection and then stops answering, the caller waits until something outside kills
it: in Actions, the job's whole timeout, reported as a timed-out job although the work it measured had passed; on the owner's
machine, a scheduled session that never ends. The independent review of spec 088 found this (MEDIUM, twice) and it was left
open there because the helper is shared.

A time limit brings a second question with it. A push that is cut off may already have reached the remote. Metrics files are
append-only, so a retry that appends again would record the same job run twice and the retro's numbers would count it twice.

## Acceptance criteria

Time limits (OPS-099):

- AC-001 WHEN a git command that talks to the remote during a write to the data branch gives no answer within its time limit
  THE SYSTEM SHALL stop that command and treat the attempt as failed, with a reason that says which command timed out and
  after how many seconds
- AC-002 WHEN an attempt fails because a command timed out THE SYSTEM SHALL try again within the existing limit on attempts,
  and succeed if a later attempt is answered
- AC-003 WHEN every attempt times out THE SYSTEM SHALL end the write within a stated total time, report that it timed out and
  what was not written, and exit non-zero, or exit zero with that report as a notice when the caller asked for a soft failure
- AC-004 WHEN the remote answers every command within its limit THE SYSTEM SHALL write exactly what it writes today, in one
  attempt

No double writes (OPS-099):

- AC-005 WHEN an attempt to append metrics lines is retried and the data branch already holds those lines THE SYSTEM SHALL
  not append them a second time, and report the write as done
- AC-006 WHEN a write of a whole file is retried and the data branch already holds that file with the same content THE SYSTEM
  SHALL make no new commit, and report the write as done

## Out of scope

- What is written, where, and by whom: the metrics line's fields, the file layout on `factory-data`, the append-only rule and
  the refusal to write under `metrics/` with `publish`.
- The number of attempts and the wait between them, except that a timed-out attempt counts as one.
- The workflows. No job's `timeout-minutes` changes and no step is added.
- Git commands that do not talk to the remote (`worktree add`, `add`, `commit`). They get a generous limit so a stuck local
  command cannot hang a write either, but no acceptance criterion describes them.
- Other network calls in the factory (the jobs API already has a limit; Codex has one from spec 088).
- Changing `retro publish`'s own checks. It keeps the fetch limit it has and gains this helper's limits.

## Notes for the planner

- One place: the `g` wrapper and `commitToDataBranch` in `factory/metrics.mjs`. Callers: `pushLines` (`metrics record`,
  `metrics from-run`), `publishFile` (`metrics publish`) and, once spec 088 is merged, `retro publish` in
  `factory/retro.mjs`, which passes its own change function. All three get the behaviour by changing the helper.
- `execFileSync` takes `timeout` and `killSignal`; a timed-out call throws with `code: "ETIMEDOUT"` or `signal` set. Kill
  with SIGKILL: git's transport helpers can ignore SIGTERM while blocked. Spec 088's `review.mjs` and `retro.mjs` detect a
  timeout the same way; use one wording.
- Suggested limits, to be settled in the plan and written in `factory/README.md`: 30 seconds for `ls-remote`, 60 for
  `fetch` and `push`, and a total that fits inside the shortest job timeout that records metrics (the `metrics` job in
  `ci.yml`). Six attempts at 60 seconds each plus waits is more than five minutes, so the total needs its own bound: stop
  starting attempts once it is passed.
- The helper today retries on any error except a rule violation (`append-only`, `refused`). A timeout is a third kind and
  the result should say so (for example `{ ok: false, timedOut: true, error }`), because `--soft` callers print the error
  as a notice and a person reading "could not publish" should see that the remote did not answer.
- AC-005: every attempt already starts from a fresh fetch of the branch's tip, so the check belongs in `pushLines`'s change
  function: a line whose exact text is already in the month's file is not appended again. When nothing is left to append,
  the attempt makes no commit and the write is done. A metrics line carries `at`, `run_id`, `run_attempt` and `job`, so an
  identical line is the same job run, never a second one.
- AC-006: in the helper, an attempt whose change leaves the worktree clean (`git status --porcelain` empty) is done without
  a commit. Today `git commit` fails there and the helper retries for nothing.
- Tests use a local bare remote (`factory/test/metrics.test.mjs`, `cloneWithRemote`). A remote that never answers can be
  faked without a network: a `git` wrapper on `PATH` that sleeps for `ls-remote`, `fetch` or `push` a set number of times
  and then passes through to the real git, as spec 088's fake `codex` does. Limits must be settable from the test (an
  option, not an environment variable read in production code paths without validation) so no test waits a real minute.
- AC-005's test: push the lines, then call the write again with the same lines against the same remote and assert one copy
  in the file and no second commit. The "push landed but the client timed out" case is the same state as seen by the retry.
- `factory/**` is a protected path, hence `risk: high`. New rule ids need `@guard metrics/<id>` tests (doctor).
- Update `factory/README.md` (metrics store) and `docs/runbooks/agent-lanes.md` (metrics: what a timed-out write prints).
