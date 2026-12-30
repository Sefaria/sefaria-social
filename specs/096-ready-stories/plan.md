# Plan: a Labs story in Ready is an approved spec

Ported with spec 095 as one change: see [its plan](../095-factory-distilled/plan.md). The agreement lives in the text of the
skills, the rules and the documents, with one optional field in the spec's schema. No command calls Shortcut: the agent reads it
through its session's connector.

## Risks

| Risk                                                      | What holds it                                                                           |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| An agent approves its own spec by moving a story to Ready | A critical rule in both skills, held by a test of the text; nothing in code can hold it |
| A task's merge moves the story to Done early              | Only the landing pull request names the story                                           |
| A story of another repository is built here               | A story names its repository; one that does not is reported, not built                  |
| Two sessions build one story                              | The move to Building comes first                                                        |

## Test strategy

`factory/test/labs-board.test.mjs` reads the skills, rules and documents (AC-001 to AC-007) and the schema (AC-008).

## Tasks

- T-001 of spec 095.
