# 0096. A Labs story in Ready is an approved spec

- Status: accepted
- Date: 2026-12-28
- Deciders: the owner, who decided it for Sefaria/torah-wiki (its spec 101) and asked for the same here

## Context

Under decision [0095](0095-factory-distilled.md) the owner agreed to a spec by merging its pull request into `dev`. The owner now
plans on the Labs board in Shortcut (Planning, Ready, Building, Done, Deployed) and does not want to approve the same thing again
on GitHub.

## Decision

The owner is questioned on the stories in Planning and approves one by moving it to Ready. That move is the only approval: the
agent moves the story to Building, writes `specs/NNN-slug/` from it on the build branch, and builds and lands it without asking
again. The agent makes no other move: Ready is the owner's, and Done is set by an automation in Shortcut.

Chosen in torah-wiki's build, not by the owner:

- A story names its repository (`Repository: Sefaria/sefaria-social`), because the board also holds the stories of torah-wiki and
  Sefaria-Project.
- Only the landing pull request carries `[sc-<number>]`, so that merging a task does not look like landing the story.
- The four cases in which `build-spec` stops for the owner stay: they are about what the approved story did not foresee.

## Consequences

- Replaces the sentence "A spec on the landing branch is agreed" of decision 0095. The rest of 0095 stands.
- Anyone who can move a story of the Labs team can approve a spec, and Shortcut's history cannot tell the owner from an agent
  that uses the owner's sign-in. That an agent never moves a story to Ready is held by the skills' rules alone.
- Nothing is built while Shortcut cannot be read.
- No task watches the board: a session is told to build what is in Ready.
