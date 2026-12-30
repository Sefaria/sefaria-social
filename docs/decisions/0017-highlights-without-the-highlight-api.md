# 0017. Where the browser cannot mark words, the reader marks the whole segment

- Status: proposed (written by the build of spec 112; no person has confirmed the removal date)
- Date: 2026-12-30
- Deciders: none yet; proposed from spec 112's plan (task T-002) and the reader's merged SurfaceHost 1.4

## Context

Spec 112 shows the words one member selects to the others in the room. The reader draws them with the CSS Custom Highlight API, which
paints ranges without changing the page, so the text's layout, selection and copy stay as they are. That API is Baseline newly
available since June 2025
([MDN](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API)), not yet widely available. `CLAUDE.md` ("Browser
support") allows such a feature when the page works without it, and asks that each fallback be listed here with its removal date, at
most five in all. No earlier record lists one.

The reader's side is `reader-next/src/lib/surfaces/ranges.ts` in Sefaria-Project at `de7dee689a`: when `CSS.highlights`, `Highlight`
or `document.adoptedStyleSheets` is missing, it does not mark words.

## Decision

Use the feature with the reader's own fallback, and no polyfill: in a browser without the API every mark is drawn lightly on its whole
segment, in the member's tone, and the layer's `status()` says `segment`. It is the same drawing as for a reader showing another
language or version (112/AC-004), and it never marks other words.

| Fallback                                                                     | Where                     | Remove on  |
| ---------------------------------------------------------------------------- | ------------------------- | ---------- |
| CSS Custom Highlight API missing: the whole segment is marked, not the words | `ranges.ts` in the reader | 2027-12-31 |

The date is 30 months after June 2025, when the API becomes Baseline widely available. This is the first of the five.

## Consequences

- In such a browser a member sees which verse another member is pointing at, but not which words. What they select themselves is still
  shared: reporting a selection does not need the API.
- Social has no code for it: it neither detects the API nor draws anything in its place. Removing the fallback is a change in the
  reader, and changes no contract: `segment` stays, for another language or version.
