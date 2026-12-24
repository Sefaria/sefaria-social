---
name: grill-architecture
description: Questions the owner on their architecture document until nothing that would change the build is open, then writes the specs and plans itself, asks for one approval and starts the build. Use when the owner brings an architecture or design document (a file, a page or pasted text) and wants it built, or asks to be grilled on one. Do not use for one small change with clear criteria (shape-spec), to build an approved spec (build-spec), or to approve anything.
argument-hint: "<the document: a path, a link or pasted text>"
---

# From an architecture document to one approval

The owner does the thinking here, once. After they approve, nobody asks them anything until the final review, so a question
you leave out now becomes a guess later.

**Critical rules — read first**

1. You never approve a spec: the approval is the owner's own comment. You never write it, post it or ask another agent to.
2. No spec is written before the questions are done. The document is the owner's intent, not yet an agreement.
3. Ask only what would change what gets built, and what you cannot answer from the document or the code. Look first.
4. Every answer ends up in a spec: as a criterion, under "Out of scope", or in "Notes for the planner" with its reason. What
   the owner said they want is never dropped; if it cannot be built, say so now, not in the build.

## Steps

1. Read the whole document, then the code and documents it touches (`docs/PLAN.md`, `docs/ARCHITECTURE.md`,
   `docs/decisions/`, the existing specs of the same features). List for yourself what it decides, what it leaves open, what
   it contradicts, and what the code makes hard.
2. Question the owner, the decision that others hang on first, one question at a time with the answer you would give and
   what it costs. Cover at least: who may do what; what happens when each part fails, is slow or is retried; data that
   exists already, and how to go back; what is deleted, and when; what the reader or another service must change; how the
   owner will tell that it works; and what this deliberately leaves out. Challenge an answer that conflicts with the
   document, the code or an earlier answer. Go on until a question would no longer change the build.
3. Say back, in a few lines, what will be built, what will not, and each decision made. Wait for the owner to agree or
   correct it; this is the end of the questions.
4. Write each spec with the `shape-spec` skill, from the document and the answers, without interviewing again. One spec per
   part that can be built and used alone, at most about eight tasks each; say which must land before which.
5. Plan each spec with the `plan-spec` skill, up to its published page. Put all of them on one branch and in one pull request
   into the landing branch, so one comment can approve them together.
6. Give the owner the pages and the exact comment to post on that pull request: `approve spec NNN`, or for several
   `approve spec NNN MMM`. Say that this is the one approval, and that later corrections to the specs will be listed for the
   final review instead of asked about.
7. When `npm run factory -- next NNN` stops refusing, run the `build-spec` skill for each spec, in the order of step 4,
   without asking anything more.
