---
id: "065"
title: Open a Claude asset beside the text it covers, from the profile and shiur pages
status: approved
features: [SHIUR-013]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [profile, shiur]
risk: normal
contract_impact: none
---

## Problem

The owner asked for a way to reach a saved asset from the platform the way `save_asset` offers it: open in the reader beside
its first passage, linked both ways. Spec 063 lists assets on profile and shiur pages with Open, which shows the file alone in a
new tab, and left opening an asset as a reader panel out of scope until the reader had one. Reader-next now opens an asset as
panel 2 linked to the text in panel 1 from its address (`/<ref>?a2=<assetId>@<versionId>&link=2-1`, the link the MCP's
`save_asset` returns), so the only route to that view today is the MCP's answer.

## Acceptance criteria

- AC-001 WHEN a profile page lists a person's public assets THE SYSTEM SHALL show, beside Open, an "Open beside the text" link
  to the reader at the asset's first ref with the published version as panel 2 linked to the text
  (`/<first ref in the reader's URL form>?a2=<assetId>@<versionId>&link=2-1`, for example
  `/Genesis.1.1-5?a2=…&link=2-1`), in the same tab
- AC-002 WHEN the viewer's own profile lists their assets THE SYSTEM SHALL show the same link for the current version, with
  the first ref of that version's manifest; an asset with no current version or no ref shows no such link
- AC-003 WHEN a shiur page lists its pinned assets THE SYSTEM SHALL show the same link for each asset's pinned version
- AC-004 WHEN the link is shown THE SYSTEM SHALL give it an accessible name naming the asset ("Open The Seven Days beside the
  text"), in Hebrew when the interface is Hebrew

## Out of scope

- A post card's asset embed (it has no ref in its answer), the reader's sidebar, opening the asset beside a ref other than the
  first, choosing the reader for people not opted in to reader-next (the link goes to the reader the browser gets).
- Any API change: every list already answers the asset id, the version id and the refs.

## Notes for the planner

- One helper builds the link: the ref's title with spaces as `_`, a `.`, then the address with `:` as `.`
  (`Genesis 1:30-2:2` → `Genesis.1.30-2.2`), the same form as the MCP's `reader_link` (ai-chatbot `findings/refs.py`
  `to_url`). A relative link: Social pages are served under `/social` on the reader's own origin.
- The host contract's `reader.commands.href` cannot express an asset panel (asset panels are not part of contract 1.x), so the
  link is built as a string and is a plain anchor.
