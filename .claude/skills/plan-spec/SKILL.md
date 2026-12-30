---
name: plan-spec
description: Reads a spec, explores the code, and writes plan.md with its task list, so that build-spec can build the spec task by task. Use when a spec exists and needs tasks before building. Do not use to write or change the spec itself (shape-spec), to build code (build-task or build-spec), or to ask anyone for an approval.
argument-hint: "NNN"
---

# Plan a spec into tasks

**Critical rules — read first**

1. Do not change `spec.md` or `acceptance.feature`. A spec that is wrong is changed only by the build, as a recorded
   change (build-spec, stop rule).
2. Every task names at least one criterion, and every criterion is covered by a task.
3. Aim for at most about eight tasks. A story is split only while it is in Planning, so a larger spec keeps all its tasks.
4. Verify commands start with `npm`, `npx` or `node`, and `npm run X` must be a real script.
5. The task that finishes a feature says so: its pull request updates the feature's atlas entry.

## Steps

1. Read the spec, `docs/ARCHITECTURE.md` and the rules for the paths you will touch. Find the existing seams.
2. Write `specs/NNN-slug/plan.md`: the approach, a `## Risks` table, a `## Test strategy` table (which test proves which
   criterion, and why it fails today) and a `## Tasks` section. How to write the tasks: `references/tasks-guide.md`.
3. Run `npm run factory -- check NNN`: every criterion must have a scenario. Fix what it names in the plan, never in the spec.
4. Commit `plan.md` with `--trailer "Spec: NNN"`. It goes on the build branch, with no pull request
   of its own and nothing to wait for: the story in Ready was the approval.
