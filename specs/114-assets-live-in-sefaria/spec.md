---
id: "114"
title: Claude assets live in Sefaria; Social's shiurim, posts and profiles refer to them by id
status: proposed
features: [SHIUR-016, FEED-082, API-085, OPS-113]
owner: "@Sefaria/sefaria-social-owners"
surfaces: [api, shiur, profile, post]
risk: high
contract_impact: api-minor
---

## Problem

Social stores the interactive pages people save from Claude (specs 060 to 064). The owner decided that they are library data,
closer to source sheets than to anything social: Sefaria will own the records and the files, and people will find them on
their Voices profile, which needs no verified profile; only the reader's sidebar does. Social still has uses of its own for
them: a shiur pins the version it was given with, and a post shows one as a card. Until Social can use an asset that Sefaria
stores, saving cannot move to Sefaria without new assets being missing from shiurim.

## Acceptance criteria

- AC-001 WHEN `ASSETS_SOURCE` is `sefaria` and a shiur's owner pins an asset by its Sefaria asset id, with or without a version
  id, THE SYSTEM SHALL ask Sefaria for the asset, check that it is not private and has that version (its current version when
  none is named), and keep the asset id, the version id and the title in Social; an unknown, private or taken-down asset, or a
  version that is not that asset's, SHALL be 404 and nothing pinned; the asset may be another person's, unlisted or public
- AC-002 WHEN the author saves a newer version in Sefaria THE SYSTEM SHALL keep answering the pinned version until the shiur's
  owner moves the pin
- AC-003 WHEN anyone reads a shiur or a post that refers to an asset Sefaria no longer gives (deleted, taken down or made
  private) THE SYSTEM SHALL show it as "no longer available" and give no content address for it
- AC-004 WHEN Sefaria does not answer within its time limit, or answers with something that does not match the schema, THE
  SYSTEM SHALL still answer the shiur or the feed, with the kept title and no content address, and SHALL answer 503
  `asset.source_unavailable` to a new pin or post and store nothing
- AC-005 WHEN a post is written with `embed: {kind: "asset", id}` THE SYSTEM SHALL check the id with Sefaria as in AC-001 and
  answer the post with the same `assetEmbed` fields as today
- AC-006 WHEN `ASSETS_SOURCE` is `sefaria` THE SYSTEM SHALL refuse a save, import, publish, unpublish or delete on
  `/api/v1/claude-assets` with 410 `asset.moved` and a message that names the Voices profile, and a Social profile page SHALL
  link to the person's assets on Voices instead of listing them
- AC-007 WHEN `ASSETS_SOURCE` is unset or `social` THE SYSTEM SHALL behave exactly as before this spec
- AC-008 WHEN an operator runs the export THE SYSTEM SHALL write every asset with its id, owner's Sefaria user id, versions
  (ids, numbers, hashes, times, manifests), published version and hidden mark, and every version's file, and SHALL check each
  file against its hash and fail if one is missing or differs; it changes nothing in Social and prints no personal data
- AC-009 WHEN the export is run twice with no change between THE SYSTEM SHALL write the same content both times, so the copy can
  be repeated until the switch
- AC-010 WHEN anyone reads a shiur that pins an asset Sefaria stores THE SYSTEM SHALL give the pinned version's content address
  with a grant that Sefaria's content host accepts for open network access: signed, naming the shiur and the version, and
  expired after 30 minutes; a post and a profile SHALL never carry a grant, and without the signing secret THE SYSTEM SHALL
  give the plain address, which has the closed policy
- AC-011 WHEN Sefaria reports that a pinned version names outside addresses THE SYSTEM SHALL show a short notice on that
  asset's card in the shiur, before it is opened, that the page loads content from outside Sefaria, in English and Hebrew;
  WHEN Sefaria reports none, or does not say, THE SYSTEM SHALL show no notice

## Out of scope

- The import into Sefaria, and everything Sefaria shows (Sefaria-Project, `docs/plans/library-assets.md`).
- Dropping `assets`, `asset_versions` and `asset_refs` and their files. That is a contract step in a later release, after the
  copy has been checked and the switch has held.
- Sefaria's half of AC-010 and AC-011: an open policy on its content host for a valid grant, and a report of the outside
  addresses found in a version's file. Sefaria-Project's pull request 4393 has neither yet, and the switch waits for both.
- Showing the sidebar by the authors a reader follows.
- The reader's sidebar and the MCP's `save_asset`, which have their own switches in their own repositories.

## Decided by the owner

Akiva, 2026-12-30, for questions this spec first asked:

1. **A shiur's assets keep open network access**, as today (decision 0015, point 6). It may be closed later. The risk taken: a
   page open in a shiur can send what people do in it to an outside server. The sidebar, posts and profiles stay closed.
2. **The sidebar starts with verified authors**: Sefaria's own list, set by staff in Django admin, with Social's verified
   profiles copied to it once. The direction after that is the authors a reader follows, perhaps with a "show everything"
   option. That is a later spec.
3. **Anyone may pin another person's unlisted asset** in their own shiur, not only a published one as today, because in Sefaria
   "unlisted" means anyone with the link may open it. If its owner makes it private or deletes it, AC-003 applies.

The owner also suggested the notice about outside content (AC-011).

## Notes for the planner

- Records a new decision that replaces points 3, 6 and 8 of decision 0015 for assets that Sefaria stores.
- Sefaria's answers have the shape of Social's: `GET {SEFARIA_API_ORIGIN}/api/assets/{id}`. Differences: `visibility` and
  `sidebarVersionId` replace `publishedVersionId`; `author.profileId` is null and `author.profileUrl` is new. Parse with a zod
  schema in a seam beside `services/sefaria-refs.ts`, faked in tests by a local HTTP server.
- `shiur_assets.asset_id` and `version_id` have foreign keys to Social's tables. Pins to Sefaria's assets need the keys gone, or
  columns of their own. Expand first; ids do not change in the copy, so existing pins stay valid.
- A feed page must not make one request to Sefaria for each card in turn: cache for a short time, and fetch in parallel.
- Order: this ships with `ASSETS_SOURCE` unset, then the copy runs, then Social, the reader and the MCP switch together.
- The grant can keep today's form (`services/asset-content.ts`), with a secret that Social and Sefaria share. Sefaria cannot see
  Social's pins, so a grant stays good until it expires even if the asset is unpinned. The open policy needs a security review.
- The report of outside addresses comes from reading the file's text, never from running it. A page can build an address while
  it runs, so no notice is not a promise that a page stays inside Sefaria; the wording must not suggest it. Links a person
  clicks do not count.
