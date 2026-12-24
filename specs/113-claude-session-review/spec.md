---
id: "113"
title: The independent review before a pull request is done by a clean Claude session, with Codex still available by name
status: proposed
features: [OPS-111]
owner: "@Sefaria/sefaria-social-owners"
surfaces: []
risk: high
contract_impact: none
---

## Problem

Spec 088 made a Codex review the builder's last act before every pull request, and a build merges a task only when that review
ran on the head it is merging. On 2026-12-24 Codex reached its usage limit until 2026-12-27. Every review since reports "not
run", so no task can merge and three approved specs (108, 109, 110) cannot be built for three days. One outside tool being
unavailable stops the whole factory.

The owner decided on 2026-12-24 that the review is done by a clean Claude session instead: a new, headless Claude Code session
that shares nothing with the session that wrote the code. It reads the change between the base and the head and the review
rules from the base, cannot write, and answers in the format the review already parses. This reverses the 2026-12-15 choice of
Codex "because it is a different model from the builder". What is kept is that the builder never reviews its own work in its
own context. Codex stays available when asked for by name.

## Acceptance criteria

- AC-001 WHEN `factory review run` is called without naming a reviewer THE SYSTEM SHALL have a new headless Claude Code session
  review the change between the base and the head commit, with the prompt and the base's `REVIEW.md` given to it as today
- AC-002 WHILE the reviewing Claude session runs THE SYSTEM SHALL give it no conversation, memory or resumed session from any
  other session, keep no record of its own session afterwards, and deny it every tool that writes a file, changes git state or
  reaches the network
- AC-003 WHILE the reviewing Claude session runs THE SYSTEM SHALL NOT load settings, hooks, skills, instructions files or MCP
  servers from the working tree under review, so a change cannot instruct or reconfigure its own reviewer
- AC-004 WHEN a Claude review completes THE SYSTEM SHALL write the evidence block under a heading that names Claude as the
  reviewer, holding the Claude Code version, the model that reviewed, the base and head commit ids it read, the findings in
  the reviewer's own words, and one count per severity
- AC-005 WHEN Claude Code is not installed, is not signed in, is at a usage limit, exits with an error, runs past its time
  limit, or returns no severity counts THE SYSTEM SHALL report the review as not run, with the reason and the command that
  fixes it, and never as passed
- AC-006 WHEN `factory review run` is called with Codex named as the reviewer THE SYSTEM SHALL run the Codex review exactly as
  spec 088 defines it, and the evidence block SHALL name Codex
- AC-007 WHEN reviews of one task were made by different reviewers THE SYSTEM SHALL apply the blocking, stale and limit rules
  across all of them as one history, and record with each review which reviewer made it
- AC-008 WHEN a build checks whether a task may land THE SYSTEM SHALL accept a completed, current, non-blocking Claude review
  as it accepts a Codex one
- AC-009 WHEN the build-task skill does not name the clean Claude session as the default reviewer, or does not keep the rules
  that the review comes after `/verify` and before the pull request and that a blocking, stale or not-run review makes the
  pull request a draft THE SYSTEM SHALL fail `factory doctor`
- AC-010 WHEN the factory's tests run THE SYSTEM SHALL use a fake `claude` on `PATH` that records its arguments and input,
  and no test SHALL call the real one
- AC-011 THE SYSTEM SHALL record the change of reviewer as a decision record in `docs/decisions/`, naming who decided it and
  when, what is given up (a different model) and what is kept (a separate context that cannot write)

## Out of scope

- Removing Codex. It stays as a named choice (AC-006).
- Falling back from one reviewer to the other automatically. A review that cannot run is "not run"; a person or the builder
  chooses the other reviewer by name.
- The GitHub Actions agent lanes (`agent-review.yml`, `agent-qa.yml`, `security-review.yml`). They stay as they are.
- Making the review a required check or a `spec-gate` rule.
- A different review prompt or different review rules. `REVIEW.md` from the base still decides what is a finding.
- The weekly retro (spec 088's other half).

## Notes for the planner

- The code is `factory/review.mjs` (`runCodex`, `review`, the state under `.factory/`), `factory/prompts/codex-review.md`,
  `factory/test/review.test.mjs`, `factory/test/acceptance-088.test.mjs`, the `review` commands in `factory/cli.mjs`, the
  doctor check from 088 AC-008, and `.claude/skills/build-task/SKILL.md` (rule 6 and steps 6 and 7). Find what `landable`
  reads to decide a review is current (AC-008) before writing tasks.
- Claude Code 2.1.303 is on the owner's machine. `claude --help` lists `-p/--print`, `--bare`, `--setting-sources`, `--tools`,
  `--allowedTools`, `--disallowedTools`, `--permission-mode`, `--model`, `--no-session-persistence`, `--output-format` and
  `--system-prompt`. Check each flag you rely on against the real CLI before planning on it, and record the exact invocation
  in the code as 088 did for Codex. AC-002 and AC-003 are the security of this spec: prove them with the fake `claude`
  (arguments) and say in the plan what was checked by hand against the real one.
- The reviewer needs to read the diff. Codex ran in a read-only sandbox with shell access. For Claude, either allow only
  read-only tools plus a fixed list of read-only git commands, or put the diff and the changed files' contents in the prompt
  and allow no shell at all. The second is simpler to prove safe; a large change may not fit. Decide in the plan and say why.
- The builder's own session may itself be Claude Code. A headless `claude` started from inside it must not inherit that
  session (environment variables, session id, working memory). Test that the child's environment is cleaned.
- Model: the reviewing model is a setting with a default, stated in the evidence (AC-004). A reviewer of the same model family
  as the builder is accepted by this spec; do not add a rule about it.
- Usage limit (AC-005) is the case that started this: find how the CLI reports it (exit code, message) and classify it with
  its own reason, so the fix line can say "name the other reviewer".
- Rollout: build branches are cut from each spec's approved commit and do not carry this change. Say in the plan how a build
  already cut (108) and builds not yet cut (109, 110) get the new reviewer without tripping `landable`'s "file outside every
  task" refusal (the gap spec 093 describes). If that cannot be done cleanly, say so plainly; do not work around the gate.
- This spec's own build cannot be reviewed by Codex before 2026-12-27. Its task branches carry the new reviewer, so it can
  review itself; say in the plan whether that is acceptable evidence or whether the owner merges this one by hand.
- Changes touch `factory/**` and `.claude/**`, hence `risk: high`. Update `docs/runbooks/working-in-the-factory.md`,
  `factory/README.md` and spec 088's atlas entry (OPS-097) with a `changed` line.
