# Plan: spec 065

## Approach

- `features/profile/beside-text.ts`: `readerUrlRef(ref)` (the reader's URL form) and `besideTextHref(firstRef, assetId,
  versionId)` (null without a ref or a version).
- `AssetItemData` gains `besideHref`; `AssetItem` renders "Open beside the text" after Open when it is set. `publicItem` uses
  the published `versionId`; the own-assets list uses the current version and the first ref of the asset's manifest; the shiur
  page uses the pinned version and `firstRef`.
- Strings: `assetOpenBeside` and `assetOpenBesideLabel(title)`, English and Hebrew.

## Tests

`beside-text.test.tsx` (jsdom): the helper's URL form, then the three lists (AC-001..003) and the accessible name in both
languages (AC-004). Modules load through `import.meta.glob`, so on the base the first assertion fails.
