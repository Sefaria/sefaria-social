# Plan: spec 103, the Social page is headed Sefaria Rooms

## Approach

One small task. `FeedPage.tsx` stops reading `SURFACE.name` and `SURFACE.id` for display:

- The heading comes from the shell's strings (`app/src/features/shell/strings.ts`): a new `pageTitle` key, "Sefaria Rooms"
  in `english` and "ספריא חדרים" in `hebrew`, read with `useStrings()` as every other page does. It stays the page's only
  `h1` (AC-001).
- The `<p>` with "Surface: social, SurfaceHost contract v1.0" is removed (AC-002).
- `main` gets `data-contract-version={CONTRACT_VERSION}`, the same constant from `app/src/lib/surface-info.ts` (AC-003).
- `SURFACE.name` is then unused and is removed from `surface-info.ts`; `SURFACE.id` and `CONTRACT_VERSION` stay, since
  `app/src/surface/entry.ts` reads the id.

Tests that assert the old heading move with it: `FeedPage.test.tsx` (rewritten for spec 103, tagged `@feature HOST-012`),
the `/social` row of `app/src/surface/mount.contract.test.tsx`, `e2e/harness.spec.ts` and `e2e/release.spec.ts`. The
page's `<title>` in `app/src/routes/__root.tsx` and the BrandMark comment are out of scope (the spec's later sweep).

The atlas: HOST-012 becomes `built` with `FeedPage.test.tsx` as its test; HOST-000 gets a `changed` line for spec 103 and
its description says the page no longer shows the line, and loses that test (it moves to HOST-012), as 071 did for
FEED-064. One `docs/features/CHANGELOG.md` line. `HomePage.tsx`'s header comment, which describes the diagnostic line, is
corrected.

## Risks

| Risk                                                                            | What the plan does                                                                                                                                                             |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A test elsewhere still expects "Sefaria Social" as the page's `h1` and goes red | the task lists the contract test and both e2e specs that assert it; a grep for the old text is part of the build                                                               |
| HOST-000 is left `built` with no tagged test once its test moves                | HOST-000 keeps a tagged test (the contract test's `/social` row asserts the page renders) or is marked `changed` per the atlas rules; `factory atlas` in verify catches either |
| Spec 090 also brands the navigation and lands second                            | different files (navigation, not the page heading); whichever lands second keeps both                                                                                          |
| The Hebrew string is wrong for its reader                                       | it is the spec's text verbatim                                                                                                                                                 |

## Test strategy

| Criterion | Test, and why it fails today                                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001    | `FeedPage.test.tsx` renders `FeedPage` under a fake host in English and in Hebrew and expects one `h1` reading "Sefaria Rooms" / "ספריא חדרים"; today the heading is "Sefaria Social" |
| AC-002    | `FeedPage.test.tsx` expects no text containing `Surface:` or `SurfaceHost contract`; today the `<p>` shows it                                                                         |
| AC-003    | `FeedPage.test.tsx` expects `main[data-contract-version="1.0"]`, equal to `CONTRACT_VERSION`; today `main` has no attribute                                                           |
