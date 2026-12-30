# Plan for spec 095: the factory as it is in torah-wiki

## Approach

Torah Wiki's first commit copied this factory. So each file is compared three ways (that copy, this repository, the wiki now):
what only the wiki changed is copied, what only this repository changed is kept, and the few files both changed are merged by
hand. Specs 095 and 096 land together, because the wiki's skills already hold both.

What differs from the wiki, and why:

| Here                                                                                    | Why                                                      |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `Repository: Sefaria/sefaria-social`                                                    | The line that says a Labs story is built here            |
| Specs 095 and 096, decisions 0095 and 0096                                              | 100 and 101 are product specs here                       |
| Feature id prefixes                                                                     | This product's                                           |
| CI also runs `contract`, `e2e-harness`, the architecture tests and the relay tests      | They test this product                                   |
| `release.yml` and `e2e-reader.yml` stay                                                 | They ship and test this product                          |
| `packages/host-contract/pinned/**` and `packages/relay/wrangler.toml` are guarded paths | They were protected here before                          |
| `TEST_DATABASE_URL`, not `DATABASE_URL`                                                 | The variable the integration tests here read             |
| The nightly also runs the `architecture`, `relay` and `contract` tests                  | They are this product's                                  |
| The nightly also compares the pinned contract with the reader's                         | The old nightly workflow did, and the wiki has no reader |

## Open builds

A build that started under the old rules and merges `dev` after this lands loses the commands it was using (`next`, `landable`).
It finishes by the new `build-spec` from its step 3. Its spec was approved, so nothing is asked again.

## Risks

| Risk                                                             | What the plan does                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A removed module is still imported by product code or a workflow | Typecheck, lint, every test project that runs locally and `doctor`       |
| A weakened test merges on a reviewer's verdict alone             | `risk-files` lists every test that lost a line; the review rules on each |
| The change removes the gate that would judge it                  | The owner reviews and merges this pull request; no agent does            |

## Test strategy

The wiki's factory tests are ported with their criteria renumbered; `npm run test:factory` runs them. Each reads the skills,
hooks, workflows and commands, and fails on `dev` as it is today, where those parts are missing or the old ones are present.

## Tasks

- T-001 (AC-001 to AC-014 of 095 and AC-001 to AC-008 of 096): port the factory. Completes OPS-111 and OPS-112. Verify:
  `npm run test:factory`, `npm run factory -- check 095 --built`, `npm run factory -- check 096 --built`,
  `npm run factory -- doctor`.
