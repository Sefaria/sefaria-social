# Plan for spec 114: Social refers to the assets Sefaria stores

## Approach

One new seam, `app/src/server/services/sefaria-assets.ts`, is the only code that asks Sefaria for an asset. It sits beside
`sefaria-refs.ts` and follows it: a zod schema, a time limit, and an error of its own when Sefaria gives no usable answer. The
services that use assets (`shiurim.ts`, `posts.ts`, `claude-assets.ts`) choose by `ASSETS_SOURCE`; `social`, the default, keeps
today's code path and never calls the seam.

- **Asking.** `sefariaAsset(id, {fresh})` answers `found`, `gone` or `unavailable`; `sefariaAssets(ids)` asks for many in
  parallel under one deadline, at most 10 at a time. Answers are kept in memory for 30 seconds, failures for 5, in a map with a size
  limit. The request carries no token or cookie, so Sefaria answers as to anyone. No request is made inside a database transaction.
- **Pins** stay in `shiur_assets`, since ids do not change in the copy. The migration drops the two foreign keys to Social's asset
  tables and adds nullable `title`, `description` and `refs`. What the keys' cascade did (deleting an asset, or its owner, unpins
  it) is done by the code, in the same transaction.
- **Shiur answers.** `assets` keeps its shape and holds what can be opened; `unavailableAssets` is new and optional. All the pins of
  one answer, also of the list of one's own shiurim, are asked for in one batch.
- **Posts** get a nullable `embed_title`. `assetEmbed` keeps its fields: a title with no `contentUrl` is an asset that cannot be opened
  right now, no title is one that is gone.
- **The grant** is made in `asset-content.ts` from the version's address in Sefaria's answer, only by the shiur service.
- **Closed writes.** The five routes answer 410 before anything is read, checked or stored. The profile's asset list gains an optional
  `voices` with the addresses to link to.
- **Reads of Social's own copy.** While Sefaria is the source, the asset, its file (also at its `/shiur/<grant>` address) and the ref
  list ask Sefaria for the asset first, through the same seam and cache, and give only what it answers as `found`.
- **Export.** `npm run export-assets -- <folder>` reads the rows in one read-only, repeatable-read transaction.

Decision 0016 replaces points 3, 6 and 8 of decision 0015 for assets that Sefaria stores.

## Risks

| Risk                                                                       | What the plan does                                                                                                            |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| An open-network address leaks to a post, a profile or an asset nobody pins | One function makes it, called only for a pin of the shiur being answered; tests look at the whole answer of a post and a list |
| Sefaria answers an address that is not a plain version address             | The schema takes only http(s), ending in the version's id, with no query, fragment or credentials                             |
| A slow Sefaria makes the feed slow                                         | One 3-second deadline for a whole answer; failures are remembered for 5 seconds                                               |
| A public shiur with many pins makes many requests                          | At most 10 at a time, one deadline, a shared cache                                                                            |
| Dropping the foreign keys leaves pins of deleted assets                    | The code deletes them; while Social is the source the read joins the asset, as today                                          |
| The switch is turned on early                                              | Off by default, an unknown value stops the server, and the setup checklist lists what must come first                         |
| Another build's migration also takes number 0018                           | Whichever lands second regenerates its migration                                                                              |

## Test strategy

Sefaria is a local HTTP server with the surface of its pull request 4393 (`test/integration/fake-sefaria.ts`, extended with
`GET /api/assets/<id>` and `GET /api/assets/user/<id>`). The database is real Postgres.

| Criterion | Test                                                                                     | Why it fails today                     |
| --------- | ---------------------------------------------------------------------------------------- | -------------------------------------- |
| AC-001    | Integration: pin, move, another person's unlisted asset, each refusal                    | Only Social's own assets can be pinned |
| AC-002    | Integration: a newer version with another title and refs is saved in the fake            | As above                               |
| AC-003    | Integration on a shiur and a post, for each change; page and card in jsdom               | No such answer                         |
| AC-004    | The seam by each failure; integration on shiur, feed, pin and post; page and card        | No such answer                         |
| AC-005    | Integration: a post with an asset, and with a private one                                | 404 for an asset Social does not store |
| AC-006    | Integration: the five writes, nothing changed; the profile page in jsdom                 | They save                              |
| AC-007    | Unset, empty and `social` read as `social`, and no request for an asset reaches the fake | The setting does not exist             |
| AC-008    | Integration: the export's content, a missing file, a changed file, what is printed       | No export                              |
| AC-009    | Integration: two exports compared byte for byte                                          | No export                              |
| AC-010    | Integration: the grant is checked with a second implementation; none in a post or a list | No grant for Sefaria's address         |
| AC-011    | Integration: the mark on the shiur's answer; the page in English and Hebrew              | No notice                              |

The tests of specs 060 to 064 run unchanged: they are the rest of AC-007.

## Tasks

### T-001 The setting and the seam to Sefaria's assets

- Criteria: AC-004, AC-007
- Depends on: none
- Verify: `npm test -- sefaria-assets config`, `npm run typecheck`

`ASSETS_SOURCE` (`social` or `sefaria`), `SEFARIA_ASSETS_GRANT_SECRET` and `VOICES_ORIGIN` in the configuration, `server.md`, the
compose file and the Helm values, all empty; the seam with its schema, time limit and cache; the fake's asset routes. Nothing uses
the seam yet.

### T-002 Pins, the shiur's answer and the grant

- Criteria: AC-001, AC-002, AC-003, AC-004, AC-010, AC-011
- Depends on: T-001
- Verify: `npm run test:integration -- shiurim sefaria-pins user-deleted db.int`, `npm test -- asset-content migration-rules`

The migration, pinning by Sefaria's answer, `unavailableAssets`, the `outsideContent` mark, the grant, explicit unpinning, decision
0016 and the setup checklist. Regenerates the API client.

### T-003 Posts that show an asset Sefaria stores

- Criteria: AC-003, AC-004, AC-005, AC-010
- Depends on: T-002
- Verify: `npm run test:integration -- sefaria-posts claude-asset-listing posts`
- Completes: API-085

The kept title, the check before a post is written, and the cards of a page asked for together.

### T-004 The shiur page and the post card

- Criteria: AC-003, AC-004, AC-011
- Depends on: T-003
- Verify: `npm test -- shiur-page embed`, `npm run test:contract`
- Completes: SHIUR-017

An unavailable asset on the shiur page, a post's card that cannot be opened right now, and the notice about outside content, in
English and Hebrew.

### T-005 Close Social's asset writes and link to Voices

- Criteria: AC-006
- Depends on: T-004
- Verify: `npm run test:integration -- assets-moved claude-asset`, `npm test -- claude-assets`
- Completes: FEED-082

The 410 answers, the addresses on Voices, and the profile page.

### T-006 Export every asset with its file

- Criteria: AC-008, AC-009
- Depends on: none
- Verify: `npm run test:integration -- export-assets`
- Completes: OPS-113

`npm run export-assets -- <folder>`, described in `docs/runbooks/server.md`.

### T-007 Social's reads ask Sefaria first

- Criteria: AC-003, AC-004, AC-007
- Depends on: T-005, T-006
- Verify: `npm run test:integration -- assets-moved claude-asset export-assets`

Note 11 of the spec: in Sefaria mode the three reads answer 404 `asset.not_found`, or leave the asset out of the ref list, when it
is deleted, private or hidden there or Sefaria gives no usable answer. Unchanged, and Sefaria is not asked, while Social is the
source. Also two small faults of the export: only a missing file counts as missing, and each file is flushed to the disk.
