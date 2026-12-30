# spec.md template

```markdown
---
id: "NNN"
title: <one line, what a user can now do>
status: proposed
features: [AREA-NNN]
owner: <github handle of the human owner>
story: <number of the Labs story in Shortcut, digits only>
surfaces: []
risk: normal
contract_impact: none
---

## Problem

Who is stuck, on what, and why it matters. Two to five sentences.

## Acceptance criteria

- AC-001 WHEN <trigger> THE SYSTEM SHALL <observable result>
- AC-002 WHEN … THE SYSTEM SHALL …

## Out of scope

- What this spec deliberately does not do.

## Notes for the planner

- Existing code, constraints, routing rules (R1–R18) or contract members that apply.
```

`id` may be written with or without quotes; the factory reads frontmatter as strings. The approval is the
story in Ready, not this file.
