---
id: "103"
title: The Social page is headed Sefaria Rooms, with no developer line under it
status: proposed
features: [HOST-012]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [feed]
risk: normal
contract_impact: none
---

## Problem

The page at `/social` is headed "Sefaria Social", and under the heading every learner reads "Surface: social, SurfaceHost
contract v1.0". The product is called Sefaria Rooms now (the name the design work in spec 090 uses), and the contract line is a
diagnostic left from the first pipeline proof (spec 000): it means nothing to a learner and makes the page look unfinished.
Zohar and Akiva asked for both changes on 2026-12-22.

## Acceptance criteria

- AC-001 WHEN a learner opens `/social` THE SYSTEM SHALL show the page heading "Sefaria Rooms" in the English interface and
  "ספריא רומס" in the Hebrew one, as the page's only `h1`
- AC-002 WHEN a learner opens `/social` THE SYSTEM SHALL show no text naming the surface id, the SurfaceHost contract or its
  version anywhere on the page
- AC-003 WHEN a developer inspects the `/social` page THE SYSTEM SHALL still expose the contract version the surface was built
  for, as a `data-contract-version` attribute (for example `"1.0"`) on the page's `main` element, read from the same constant
  as before

## Out of scope

- The surface's id (`social`), its URLs (`/social/*`), the repository's name and anything in the SurfaceHost contract.
- The rest of the Rooms look (spec 090: navigation branding, Night and Parchment), and any other place the words "Sefaria
  Social" appear (emails, page titles, the reader's menu); a later spec can sweep those once the brand is agreed.

## Notes for the planner

- `app/src/features/feed/FeedPage.tsx` renders the heading from `SURFACE.name` and the line from `SURFACE.id` and
  `CONTRACT_VERSION` (`app/src/lib/surface-info.ts`). `SURFACE.name` is used nowhere else today; `SURFACE.id` is used by
  `app/src/surface/entry.ts` and must not change.
- The Hebrew string is a placeholder until a person confirms it; put both strings in the shell's strings with the other
  interface text, not in `surface-info.ts`.
- `app/src/features/feed/FeedPage.test.tsx` asserts the old markup and is tagged `@feature HOST-000` and `@ac 000/AC-001`.
  This spec supersedes 000 AC-001: the test moves to `@feature HOST-012` and `@ac 103/AC-00x`, and HOST-000's atlas entry
  gets a `changed` line for spec 103 (its description says the page no longer shows the line), as 071 did for FEED-064.
- Spec 090 (open, on `z/rooms-design-spec-090`) brands the navigation "Sefaria Rooms"; whichever lands second keeps both.
