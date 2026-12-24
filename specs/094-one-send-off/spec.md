---
id: "094"
title: One "send it" after a grilling on the architecture document, and one review at the end
status: proposed
features: [OPS-107, OPS-108, OPS-109, OPS-110]
owner: "@Sefaria/sefaria-social-owners"
surfaces: []
risk: high
contract_impact: none
---

## Problem

The owner wants to do the thinking while planning and then send the work off: write an architecture document, be questioned
on it, approve once, and review at the end. Today the factory asks again and again. An approval is tied to the exact text of
`spec.md` and `acceptance.feature`, so any edit cancels it, and the owner approves again without reading ("at this point it's
not even meaningful"). A build also stops and waits for a person when a review blocks three times, when CI is red after two
fixes, when a task needs a file outside its list, and when the spec turns out wrong.

An approval also gets lost by itself: GitHub names a commit's merged pull request only when the commit is on the default
branch, so once a spec's pull request is merged into `dev` the factory no longer finds the approval on it and asks again, for
the build and for the promotion of `dev` to main.

The owner decided on 2026-12-22: questions come first, from Claude, on the owner's document; one approval at the end of them;
Claude acts on failing tests and on review findings itself; when the spec is wrong Claude changes it, goes on, and says what
it changed ("I would rather that Claude executes and I revert than Claude stopping and waiting on me"); one review at the end.
What stays: the deterministic checks, the automatic merge into `dev`, and that only a person promotes `dev` to main.

Sign-off: the owner approves this spec under the rules it replaces, with one comment on its pull request.

## Acceptance criteria

One approval lasts for the whole build (OPS-107):

- AC-001 WHEN `spec.md` or `acceptance.feature` is no longer the text an owner approved on a pull request, and every commit
  that changed either since the approved commit is a recorded change THE SYSTEM SHALL treat the spec as approved in the gate,
  `next`, `report`, `landable`, `approval check` and the plan page, also when product code changes in the same pull request
- AC-002 WHEN a commit since the approval changes either file and is not a recorded change (a commit of those two files
  alone that says why in a `Spec-Change: NNN <why>` trailer, or a `git revert` of one) THE SYSTEM SHALL refuse, name the commit and say how to record it
- AC-003 WHEN the changed spec lacks a criterion the owner approved, or has another `risk` THE SYSTEM SHALL refuse: a
  criterion that cannot be built is kept and reported, never removed, and only an owner opens the protected paths
- AC-004 WHEN a pull request changes a protected path that no task of the approved plan names THE SYSTEM SHALL refuse it at
  the gate and ask for the owner's approval, though a task's file list was widened to cover it
- AC-005 WHEN a pull request changes a spec whose every approved task is already in its base THE SYSTEM SHALL ask for a new
  approval: a finished spec's approval does not cover new work

- AC-014 WHEN the pull request an owner approved a spec on was merged into the landing branch THE SYSTEM SHALL still find the
  approval there

A build goes on instead of stopping (OPS-108):

- AC-006 WHEN a session gives up on one task with `factory aside NNN --reason <id> --task T-xxx --detail <text>` THE SYSTEM
  SHALL record it in the spec's folder, and `next` SHALL hand out the tasks that do not wait on it, and say `done` when none
  is left
- AC-007 WHEN every task of a build is merged, set aside, or waits on one set aside, and at least one is merged THE SYSTEM
  SHALL let `landable` say yes, naming each task and criterion that was not built; with none merged it SHALL say no
- AC-008 WHEN the independent review of a task blocks THE SYSTEM SHALL run it again after each fix until six reviews in a row
  have blocked
- AC-009 WHEN the build skills lack an instruction that keeps a build going or honest (fix failures yourself, set a task
  aside at the limit, widen the file list, record a spec change, never weaken a test to pass) THE SYSTEM SHALL fail
  `factory doctor`, naming it

The questions come first (OPS-109):

- AC-010 WHEN the owner brings an architecture document THE SYSTEM SHALL have a skill that questions them on it before any
  spec is written, writes the specs and plans from the answers, asks for one approval and then starts the build; `factory
doctor` SHALL fail when the skill lacks or misorders one of these
- AC-011 WHEN an owner comments `approve spec 111 112` on a pull request that holds both specs THE SYSTEM SHALL record an
  approval of each, and of none when one is missing there

One review at the end (OPS-110):

- AC-012 WHEN `factory report` compares a build with its approval THE SYSTEM SHALL list each change to the spec with its
  commit, its reason and each criterion's text before and after; each task set aside; each criterion not built; and each
  test that lost lines or was deleted, with the task that did it. The result page SHALL show the same list
- AC-013 WHEN a person asks `factory promotion` what `dev` would carry to main THE SYSTEM SHALL list, for each spec, its
  changes since the approval, its tasks set aside and its result page, and every test of main that lost lines on `dev`

## Out of scope

- Who approves and how: the approval is still an owner's own comment, recorded by the workflow. No agent gives it.
- Promotion of `dev` to main by anyone but a person.
- Undoing a spec change's code. Reverting its commit restores the words; the code that followed it is then brought back by a
  task or a fix, and the report names the commit to start from.
- Judging whether a changed test is weaker. Every test that lost lines is shown; the owner judges.
- Approvals in `specs/approvals.json` (made with the `approve` command): they name no commit, so they still cover only the
  exact text.
- Files that came from `dev` and findings an owner accepted (spec 093).
- What to do when the independent reviewer cannot run at all: the session still pauses and says so.

## Notes for the planner

- `approvalFromEvidence` (`factory/approval.mjs`) decides on the content hash alone; `gate.mjs`, `build.mjs`
  (`coveringApproval`) and `present.mjs` call it. The record names the approved commit, so git can answer what changed since.
- The recording workflow runs the default branch's code, so AC-011 works on GitHub only after this reaches main. Nothing else
  here depends on it.
- CI finds the approval through the pull requests of the commit that last changed the spec (`candidatePulls`). With recorded
  changes that is no longer the approved one: the commit that first brought the spec in must be asked too.
- Spec 093 is approved and not built. Its AC-005 to AC-009 read a `review-limit` stop; under this spec that is a task set
  aside for `review-limit`. Build 093 after this one and record that wording as a spec change.
- `STOP_REASONS` stay readable, so a stop recorded earlier still blocks its build. `stop` becomes the owner's brake.
- Every new rule needs a negative test tagged `@guard` in `factory/test/`.
