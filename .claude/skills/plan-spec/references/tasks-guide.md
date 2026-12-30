# Tasks in plan.md

```markdown
## Tasks

### T-001 ctx codec with validation

- Criteria: AC-001, AC-003
- Depends on: none
- Verify: `npm test -- ctx`, `npm run typecheck`
- Completes: SESS-004

What the task changes, in a few lines.
```

- One task = one session = one pull request. Keep tasks small enough to review in one sitting.
- A task lists no files: the builder finds them, and the review judges what changed.
- `Depends on` must not form a cycle; a task that does not depend on another may be built first.
- The test for a criterion is written first and must fail on the build branch for an assertion reason (`prove-red` checks
  it), so plan tests against modules that already exist, or create the seam in an earlier task.
