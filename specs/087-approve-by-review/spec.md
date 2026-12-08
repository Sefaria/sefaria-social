---
id: "087"
title: A code owner approves a spec with a review on its pull request
status: proposed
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
CI runs on pull requests since 22 November. The agreement itself is already a review in GitHub; the factory should read it there.

## Acceptance criteria

- AC-001 WHEN a code owner submits an approving review on a pull request that contains spec NNN THE SYSTEM SHALL treat spec NNN
  as approved at the content hash of `spec.md` + `acceptance.feature` in the reviewed commit, with no command run and no file
  committed by the owner
- AC-002 WHEN `spec.md` or `acceptance.feature` of spec NNN changes after the approving review THE SYSTEM SHALL treat spec NNN as
  not approved until a code owner approves the new content
- AC-003 WHEN the only approving reviews of a spec are by an account that is not a listed code owner, by a bot or app account, or
  dismissed THE SYSTEM SHALL treat the spec as not approved and name the reason
- AC-004 WHEN `spec-gate` evaluates a full-lane pull request whose spec is approved by review at its current content THE SYSTEM
  SHALL pass the approval check without an entry in `specs/approvals.json` and without a recompiled work order
- AC-005 WHEN a code owner approves a spec after CI has run on that pull request THE SYSTEM SHALL re-evaluate `spec-gate` for the
  pull request without a new commit
- AC-006 WHEN `spec-gate` fails because a spec is not approved THE SYSTEM SHALL print the URL of the pull request where a code
  owner can review that spec
- AC-007 WHEN `spec-gate` passes on an approval by review THE SYSTEM SHALL print a notice naming the approver's login and the
  review's URL
- AC-008 WHEN the gate runs where it cannot ask GitHub (a local run, a session without network or token) THE SYSTEM SHALL report
  the approval as not checked, as a notice and not a failure
- AC-009 WHEN a spec has an entry in `specs/approvals.json` that matches its current content THE SYSTEM SHALL keep treating it as
  approved
- AC-010 WHEN the repository's Claude Code settings do not deny agent sessions submitting pull request reviews THE SYSTEM SHALL
  fail `factory doctor`

## Out of scope

- Removing `factory approve` and `specs/approvals.json`: they stay as the fallback for an owner at a terminal.
- Notifying the owner that a spec is waiting (a push notification, a voice prompt): that is the session's job, not the gate's.
- Changing who may merge, or the review rules for code that is not a spec.
- The trivial and housekeeping lanes.

## Notes for the planner

- Open question for the owner, to settle before approval of this spec: GitHub refuses an approving review from a pull request's
  own author, and every pull request so far is opened under the one owner's account. Either spec pull requests are opened under
  a separate bot identity so the owner can review them, or a second owner is named, or this spec gains an owner-only signal that
  an author can give on their own pull request (a label or a comment), which an agent holding the owner's token could also give.
- "Listed code owner" needs a real list: `.github/CODEOWNERS` names a placeholder team (setup checklist). The gate must resolve
  owners to logins without a token that can read org teams, or the checklist gains a step.
- The work order's `approved` flag and `compile --draft` exist only because approval was a commit; with AC-004 the gate decides
  approval itself. Keep reading old work orders.
- AC-005 needs CI to run on `pull_request_review`; the required check is still `result`.
- The agreed content is the hash in `factory/lib/spec.mjs`; a review's `commit_id` gives the commit to hash.
- Today's guard against agents approving is the `approve` command's environment check plus deny rules in
  `.claude/settings.json`; AC-010 is the same kind of guard for reviews. Changes touch `factory/**`, `.github/**` and
  `.claude/**`, hence `risk: high`.
- Update `docs/runbooks/working-in-the-factory.md`, `.claude/rules/specs.md`, the shape-spec and plan-spec skills and `CLAUDE.md`
  where they tell the owner to run `approve`.
