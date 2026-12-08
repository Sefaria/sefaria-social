---
id: "087"
title: A code owner approves a spec with a comment on its pull request
status: approved
features: [OPS-096]
owner: "@Sefaria/sefaria-social-owners"
surfaces: []
risk: high
contract_impact: none
---

## Problem

Agreeing to a spec today takes a terminal: the owner reviews the spec PR, then runs `npm run factory -- approve NNN --by <email>`
and `compile NNN` on their own machine and commits `specs/approvals.json` and the work order. An owner who is away from a
terminal, working by voice from a phone, cannot agree to anything. Because the approval is a commit, it also tends to land after
the build has started on a draft work order, so `spec-gate` is red for most of a PR's life: it accounts for 120 of the 171 failed
CI runs on pull requests since 22 November. The owner already reads the spec on its pull request in GitHub; the agreement should be given there, in one comment, and the
factory should read it from there. An approving review is not enough on its own: GitHub refuses one from a pull request's own
author, and this project has one owner who opens every pull request.

## Acceptance criteria

- AC-001 WHEN a code owner comments `approve spec NNN` on a pull request that contains spec NNN, their own pull request
  included, THE SYSTEM SHALL treat spec NNN as approved at the content hash of `spec.md` + `acceptance.feature` in the pull
  request's head commit at the time of the comment, with no command run and no file committed by the owner
- AC-002 WHEN `spec.md` or `acceptance.feature` of spec NNN changes after the approval comment THE SYSTEM SHALL treat spec NNN as
  not approved until a code owner approves the new content
- AC-003 WHEN the only approval comments for a spec are by an account that is not a listed code owner, by a bot account, posted
  through an app or integration, edited after posting, or deleted THE SYSTEM SHALL treat the spec as not approved and name the
  reason
- AC-004 WHEN `spec-gate` evaluates a full-lane pull request whose spec is approved by comment at its current content THE SYSTEM
  SHALL pass the approval check without an entry in `specs/approvals.json` and without a recompiled work order
- AC-005 WHEN a code owner approves a spec after CI has run on that pull request THE SYSTEM SHALL re-evaluate `spec-gate` for the
  pull request without a new commit
- AC-006 WHEN `spec-gate` fails because a spec is not approved THE SYSTEM SHALL print the URL of the pull request where a code
  owner can approve that spec and the exact comment to post
- AC-007 WHEN `spec-gate` passes on an approval by comment THE SYSTEM SHALL print a notice naming the approver's login and the
  comment's URL
- AC-008 WHEN the gate runs where it cannot ask GitHub (a local run, a session without network or token) THE SYSTEM SHALL report
  the approval as not checked, as a notice and not a failure
- AC-009 WHEN a spec has an entry in `specs/approvals.json` that matches its current content THE SYSTEM SHALL keep treating it as
  approved
- AC-010 WHEN the repository's Claude Code settings do not deny agent sessions posting an approval comment THE SYSTEM SHALL fail
  `factory doctor`
- AC-011 WHEN a code owner who is not the pull request's author submits an approving review on a pull request that contains spec
  NNN THE SYSTEM SHALL treat it as an approval comment for spec NNN at the reviewed commit

## Out of scope

- Removing `factory approve` and `specs/approvals.json`: they stay as the fallback for an owner at a terminal.
- Notifying the owner that a spec is waiting (a push notification, a voice prompt): that is the session's job, not the gate's.
- Changing who may merge, or the review rules for code that is not a spec.
- The trivial and housekeeping lanes.

## Notes for the planner

- Decided by the owner (8 December): a comment on one's own pull request is the signal, because there is one developer. The cost,
  accepted: a session that holds the owner's GitHub token can post the same comment, so for such sessions the guard is a rule
  (AC-010, the skills, `.claude/rules/specs.md`), as it is today for the `approve` command, whose environment check a shell can
  also get round. AC-003's "through an app" check stops sessions that reach GitHub through an app: the comment API marks those
  (`performed_via_github_app`). Verify that cloud sessions' comments carry the mark; the `gh` CLI's do not.
- A plain comment carries no commit id. Bind it to the head commit at comment time: a workflow on `issue_comment` (which runs
  from the default branch) can record the approval against the head SHA, or the gate can rebuild the head from the timeline.
  A review comment does carry `commit_id`, and an author may submit a review of type "comment" on their own pull request.
- "Listed code owner" needs a real list: `.github/CODEOWNERS` names a placeholder team (setup checklist). The gate must resolve
  owners to logins without a token that can read org teams, or the checklist gains a step.
- The work order's `approved` flag and `compile --draft` exist only because approval was a commit; with AC-004 the gate decides
  approval itself. Keep reading old work orders.
- AC-005 needs CI to run on `issue_comment` and `pull_request_review`; the required check is still `result`.
- The agreed content is the hash in `factory/lib/spec.mjs`.
- Changes touch `factory/**`, `.github/**` and `.claude/**`, hence `risk: high`.
- Update `docs/runbooks/working-in-the-factory.md`, `.claude/rules/specs.md`, the shape-spec and plan-spec skills and `CLAUDE.md`
  where they tell the owner to run `approve`.
