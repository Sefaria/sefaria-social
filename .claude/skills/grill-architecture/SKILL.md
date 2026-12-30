---
name: grill-architecture
description: Questions the owner on the stories in Planning on the Labs board in Shortcut, or on an architecture document, until nothing that would change the build is open, writes the answers into the stories, and builds each story once the owner has moved it to Ready. Use when the owner says to look at Planning, to pull in stories and grill them, or brings an architecture or design document (a file, a page or pasted text) and wants it built. Do not use to build a story already in Ready (build-spec).
argument-hint: "[sc-<story number> ... | the document: a path, a link or pasted text]"
---

# From Planning to Ready

The owner does the thinking here, once. After they move a story to Ready, nobody asks them anything until the final review, but
for the four cases of build-spec's stop rule, so a question you leave out now becomes a guess later. The board's rules are in
`docs/runbooks/working-in-the-factory.md`, "The Labs board".

**Critical rules — read first**

1. Never move a story to Ready, and never ask another agent to: the owner's move is the approval of the spec.
2. No story is rewritten before its questions are done. What it says is the owner's intent, not yet an agreement.
3. Ask only what would change what gets built, and what you cannot answer from the story or the code. Look first.
4. Every answer ends up in a story: as a criterion, under "Out of scope", or in "Notes" with its reason. What the owner said
   they want is never dropped; if it cannot be built, say so now, not in the build.
5. Change only stories in Planning. One in Ready is approved as it stands: to change it, the owner moves it back first.

## Steps

1. Read the stories in Planning of the Labs team from Shortcut: the ones named, or else those that name this repository or
   that the owner picks from the list. Read each with its comments, its epic and its links; for a document, read all of it.
   Then read the code and documents they touch (`docs/PLAN.md`, `docs/design/`, `docs/ARCHITECTURE.md`, `docs/decisions/`,
   the existing specs of the same features). List for yourself what they decide, what they leave open, what they contradict,
   and what the code makes hard.
2. Question the owner, the decision that others hang on first, one question at a time with the answer you would give and
   what it costs. Cover at least: who may do what; what happens when each part fails, is slow or is retried; data that
   exists already, and how to go back; what is deleted, and when; what the reader or another service must change; how the
   owner will tell that it works; and what this deliberately leaves out. Challenge an answer that conflicts with the
   story, the code or an earlier answer. Go on until a question would no longer change the build.
3. Say back, in a few lines, what will be built, what will not, and each decision made. Wait for the owner to agree or
   correct it; this is the end of the questions.
4. Write the answers into each story, keeping the links and facts it had: the line `Repository: Sefaria/sefaria-social` (or the
   repository it is built in), then Problem, Acceptance criteria (each `WHEN <trigger> THE SYSTEM SHALL <observable result>`),
   Out of scope and Notes. One story per part that can be built and used alone, at most about eight tasks each: split a larger
   one, and for a document create the stories, always in Planning. Link a story to the one that must land before it.
5. Give the owner the stories and ask them to move the ones they approve to Ready. Say that this move is the one approval, and
   that later corrections will be listed in the landing pull request instead of asked about.
6. When the owner says they have moved them, run the `build-spec` skill, without asking anything more. It builds what
   Shortcut says is in Ready.
