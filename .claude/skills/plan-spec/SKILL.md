---
name: plan-spec
description: Reads a spec, explores the code, writes plan.md and tasks.yaml, compiles the work order, and ends by rendering and publishing the plan page the owner approves from (its address recorded in page.json). Use when a spec exists (approved, or proposed and you are building ahead with --draft) and needs tasks before building. Do not use to write or change the spec itself (shape-spec), to build code (build-task), or to approve anything.
argument-hint: "NNN"
---

# Plan a spec into tasks

**Critical rules — read first**

1. Do not change `spec.md` or `acceptance.feature`. If the spec is wrong before it is approved, fix it
   with shape-spec first; after the approval, only the build changes it, as a recorded change (build-spec, rule 4).
2. Every task names at least one AC, at least one file glob, at least one verify command; every AC is covered by a task.
3. Globs name the files a task touches (`app/src/lib/ctx.ts`, `app/src/lib/ctx.test.ts`), never `**` or a whole package.
   A glob on a protected path needs `risk: high` in the spec.
4. Verify commands start with `npm`, `npx` or `node`, and `npm run X` must be a real script.
5. Add `completes: [AREA-NNN]` to the task that finishes a feature; that task's PR updates the atlas entry.
6. The page's facts come from the spec's files. You supply only the optional `specs/NNN-slug/figures.html` (drawings: no
   script, no link to another host; `present` refuses those), and you never edit the rendered page by hand. How to write
   `plan.md` so it renders, what a figure may hold, and `page.json`: `references/plan-page.md`.

## Steps

1. Read the spec, `docs/ARCHITECTURE.md` and the rules for the paths you will touch. Find the existing seams.
2. Write `specs/NNN-slug/plan.md`: approach, files, a `## Risks` table, a `## Test strategy` table (which test proves which
   AC, and why it fails today). Add `figures.html` when one drawing would explain the mechanism.
3. Write `specs/NNN-slug/tasks.yaml` (schema: `factory/schemas/tasks.schema.json`; guide: `references/tasks-guide.md`).
4. Compile: `npm run factory -- compile NNN` if the spec is approved, else `npm run factory -- compile NNN --draft`.
   Fix every problem it prints. A draft work order lets you build locally; CI's spec-gate refuses it until a human approves.
5. Commit `plan.md`, `tasks.yaml`, `figures.html` if any, `workorder.json` and the atlas change `compile` made.
6. Render the page: `npm run factory -- present NNN`, with `--pull-url <url>` when the spec's pull request exists (it
   targets the landing branch, `landing` in `factory/branches.json`, today `dev`; never main). If it
   refuses, fix what it names in `plan.md`, `tasks.yaml` or `figures.html`, never by editing the spec, and commit the fix.
7. Publish the rendered file `.factory/pages/NNN/index.html` as a private artifact with the session's artifact publishing
   tool. If the session has none, say so, skip step 8, and tell the owner the page was not published.
8. Write `specs/NNN-slug/page.json` as `{ "url": "…", "slug": "…" }` from the publish result, commit it, and give the owner
   the address: they approve from that page.
