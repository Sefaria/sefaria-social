---
id: "096"
title: A Labs story in Ready is an approved spec, and the factory builds it without asking again
status: proposed
features: [OPS-112]
owner: akiva10b
surfaces: []
risk: high
contract_impact: none
---

## Problem

Spec 095 leaves open what agrees to a spec. The owner plans on the Labs board in Shortcut, whose workflow is Planning, Ready,
Building, Done, Deployed, and wants one place to agree: the owner is questioned on the stories in Planning, moves a story to
Ready, and that move is the approval. Asking again on GitHub is a second approval of the same thing. Sefaria/torah-wiki works
this way (its spec 101, pull request 102), and the owner wants the same here.

## Acceptance criteria

- AC-001 WHEN the owner asks to be questioned on the stories in Planning THE SYSTEM SHALL instruct the agent, in the
  `grill-architecture` skill, to read them from the Labs board, to question the owner, to write the answers into each story with
  its acceptance criteria and the repository it is built in, and to leave the story in Planning for the owner to move
- AC-002 WHEN a story of the Labs team that names this repository is in Ready THE SYSTEM SHALL treat it as an approved spec:
  `build-spec` builds it with no further approval, and no skill, rule or document says that a merged pull request is the
  agreement to a spec
- AC-003 WHEN `build-spec` is about to build a story THE SYSTEM SHALL instruct the agent to read its state from Shortcut at that
  moment, to start it only when it is in Ready, to go on with
  a stopped build of a story in Building without a second approval and only when that story is named, and never to take a story as Ready when Shortcut cannot be read
- AC-004 WHEN `build-spec` starts on a Ready story THE SYSTEM SHALL instruct the agent to move it to Building before anything
  else, and to write the spec and the plan from it on the build branch, with no pull request of their own
- AC-005 WHEN an agent works with the board THE SYSTEM SHALL instruct it to make one move only, Ready to Building: never into
  Ready, which is the owner's approval, and never to Done, which the board's own automation does
- AC-006 WHEN a build lands THE SYSTEM SHALL have the story's `[sc-<number>]` in the landing pull request's title and in no
  task's branch or pull request, so that the automation sees the landing and not a task
- AC-007 WHEN `build-spec` is run with no story named THE SYSTEM SHALL instruct the agent to build the Ready stories that name
  this repository one after the other until none is left, and to leave a story that names another repository, or none, alone
- AC-008 WHEN a spec is written from a story THE SYSTEM SHALL accept the story's number as `story` in the spec's frontmatter

## Out of scope

- Filling Planning from the monday board or from meetings.
- Watching the board: a build starts when a session is told to build; no scheduled task looks for Ready stories.
- Moving stories to Deployed, and the automation that moves them to Done, which is set up in Shortcut.
- The four cases of `build-spec`'s stop rule: they are about a change the approved story did not foresee, and stay.
- Promotion of `dev` to `main`: still a person's.

## Notes for the planner

- Ported with spec 095, in one change.
- States are looked up by name in the Labs team's workflow, never by a number written into a file.
- The board also holds stories built in torah-wiki and Sefaria-Project, so a story carries a line
  `Repository: Sefaria/sefaria-social`.
- Skills are text, so the criteria are proven by tests that read them, as spec 095 does.
- Risk: anyone who can move a story of the Labs team to Ready can approve a spec.
