# Setup checklist: steps only a human can do

Workers append what they could not do themselves; do not rewrite other entries. Tick an item when it is done and note who did it.
Source for most items: `docs/PLAN.md` section 9.

## Repository settings (needed before merging anything)

- [ ] **Ruleset on `main`** with the `result` status check required (it is the only required check; the job name is `result` in
      `.github/workflows/ci.yml`). Also: no direct pushes, no force pushes. That does not stop an agent from merging a pull
      request into `main`: only a person does it, by the skills' rule (build-spec rule 1), unless the ruleset holds it too: the next item, and "Only a person merges to `main`" below.
      Added by F0.
- [ ] **Required review on `main`** (optional, yours to decide): adding one required approving review to the ruleset makes
      GitHub hold that rule too. Added by spec 095.
- [ ] **Merge queue** on for `main`. `ci.yml` already triggers on `merge_group`. Added by F0.
- [ ] **Code owners**: name the human owners so `.github/CODEOWNERS` (written in F1) can require them for: specs and acceptance
      files (`specs/**`); `CLAUDE.md`, `REVIEW.md`, `.claude/**`, `factory/**`, `.github/**`; auth and migrations
      (`app/src/server/auth/**`, `app/src/server/webhooks/**`, `app/src/server/db/migrations/**`); the pinned contract and relay
      config. Plan sections 5.6 and 9 item 4. Added by F0.
- [ ] **Actions permissions**: allow GitHub Actions to run in this private repository (CI uses only `actions/checkout` and
      `actions/setup-node`). Added by F0.

## The Labs board in Shortcut (spec 096)

- [ ] **The Done automation**: check that merging a landing pull request, whose title ends in `[sc-<number>]`, into `dev` moves
      the story to Done. The Shortcut GitHub app must be installed on this repository. An agent never makes that move.
- [ ] **Who may approve**: anyone who can move a story of the Labs team to Ready approves a spec. Check who that is.

## Scheduled tasks (spec 095)

Details: [automations.md](automations.md). They run only while the computer is on, and need no API key and no repository
secret: they use your own Claude app and `gh` sign-in.

- [ ] **Scheduled tasks**: in the Claude app, create two scheduled tasks with this repository as the working folder. The
      nightly, every night, with the instruction "Follow `docs/automations/nightly.md`". The retro, weekly on Monday
      morning, with the instruction "Follow `docs/automations/retro.md`". Check `gh auth status` works on that computer.
      An agent does not create them.

## After spec 095 lands

Nothing reads the files below any more; an agent does not delete them (decision
[0095](../decisions/0095-factory-distilled.md)).

- [ ] **Delete the old approval file**, `specs/approvals.json`.
- [ ] **Delete the old per-spec files** in every `specs/NNN-slug/`: `workorder.json`, `tasks.yaml` and `page.json`.
- [ ] **Scheduled tasks**: check the two under "Scheduled tasks" above exist, and delete the scheduled retro of spec 088 if you
      created it: the prompt it reads is gone.
- [ ] **Unused settings on GitHub**, if they were set: the secrets `ANTHROPIC_API_KEY` and `HOLDOUT_DEPLOY_KEY`; the variables
      `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID`, `REVIEWER_MODEL`, `QA_MODEL`, `SECURITY_REVIEW_MODEL`,
      `RETRO_MODEL`, `HOLDOUT_MODEL`, `HOLDOUT_REPO` and `STAGING_URL`; and the branch of the old metrics store.
- [ ] **Deny rules** in `.claude/settings.json` (optional, yours to decide): those that name the approval file and the
      approval command now guard nothing. Removing them is a change to your permission settings.

## Owners and decisions

- [ ] **Named owners** (plan section 9 item 4): specs and acceptance files; `CLAUDE.md` and the factory; auth and migrations.
      `CLAUDE.md` names its owner once decided. Added by F0.
- [ ] **Licence** (decision D1, default: same as Sefaria-Project, GPL-3.0). F0 did not add a `LICENSE` file; add it or confirm the
      default. Added by F0.
- [ ] Decisions with no default (plan section 9): chat retention, moderation and minors; audio/video provider; profiles and follow
      graph source; who does deployment infrastructure; whether the reader accepts `ctx` and the surface loader. Added by F0.

## Added by F1 (the factory)

- [ ] **Create the team `@Sefaria/sefaria-social-owners` and name its owners.** `.github/CODEOWNERS` uses it as a placeholder
      for `specs/**` and every protected path ([factory design](../factory-design.md) 5.6). Until it exists, code-owner review cannot be required. Added by F1.
- [ ] **Require code owner review** (optional, like the required review above) in the `main` ruleset once the team exists (CODEOWNERS is in place). Added by F1.
- [ ] **Name `CLAUDE.md`'s owner** in the file once the owners are decided. Added by F1.

## Added by F2

- [ ] **L4b (`e2e-reader.yml`)** after the reader seam (A1) lands: set `READER_IMAGE` (the reader container at the pinned commit)
      and `E2E_READER_ENABLED=true`, then add `merge_group` to its triggers. Added by F2.

## Added by P1 (contract, harness, routing)

- [ ] **Re-pin the contract after the reader seam merges.** `packages/host-contract/pinned/` is pinned from
      `feat/reader-social-surface` @ `b90e19735d` (Sefaria-Project PR 4122, unmerged). After it merges into `reader-next`, run
      `npm run pin -w @sefaria-social/host-contract -- <reader checkout> <merged commit>` and review the diff. Added by P1.
- [ ] **Decide R4's wording.** Decision `docs/decisions/0003-two-builds.md` drops R4's `basepath: "/social"` (the surface tree
      uses `/social/…` paths instead). `docs/ROUTING.md` notes it; `.claude/rules/routing.md` (protected, verbatim) still says
      basepath. Amend it, or reject the decision. Added by P1.
- [ ] **`CLAUDE.md` commands** (protected): add `npm run build:surface`, `npm run build:harness`, `npm run harness`,
      `npm run test:contract`, and that `npm run test:e2e` now builds and runs the harness journeys. Added by P1.

## Added by P2 (server and identity)

- [ ] **Confirm the acceptance-test pattern for a greenfield server** (decision 0005): tests assert the route is served (or
      the module exists) before loading the harness, so `prove-red` sees an assertion failure on the base. Added by P2.
- [ ] **Production Postgres** for social (provider, size, backups, a `DATABASE_URL` secret), and running
      `npm run db:migrate` before each deploy. Added by P2.
- [ ] **Generate the social token key pair and configure Django** (`SOCIAL_TOKEN_PRIVATE_KEYS`, `SOCIAL_TOKEN_ISSUER`) per
      environment, and set social's `SOCIAL_JWKS_URL` and `SOCIAL_TOKEN_ISSUER` to match exactly (a mismatch fails closed:
      every call 401/503). Added by P2.
- [ ] **Webhook secret**: one random value per environment in both Django's and social's `USER_DELETED_WEBHOOK_SECRET`, and
      Django's `USER_DELETED_WEBHOOK_URLS` set to `<social origin>/api/v1/internal/user-deleted`. Added by P2.
- [ ] **A mint-from-dev-Django contract test**: a token minted by a real dev Django verified by social's `verifyToken` (the
      P2 tests use the contract as written in Sefaria-Project PR #4121, not a live Django). Added by P2.

## Added by P3 (rooms)

- [ ] **Deploy the relay** (Cloudflare; nothing is automated). Pick the account and a custom domain, add the route to
      `packages/relay/wrangler.toml` (no account id in the file; `CLOUDFLARE_ACCOUNT_ID` comes from the environment), set
      `ALLOWED_ORIGINS` to the reader's origins and `JWKS_URL` and `TOKEN_ISSUER` exactly as the server's, and store the
      internal secret with `wrangler secret put RELAY_INTERNAL_SECRET`. Dry run: `npm run check -w @sefaria-social/relay`.
      Then deploy from `packages/relay` with `npx wrangler deploy`. Add a staging environment block the same way. Added by
      P3.
- [ ] **Server and relay wiring**: the server's `RELAY_INTERNAL_URL` and `RELAY_INTERNAL_SECRET` (the relay's value), and
      `SOCIAL_ALLOWED_ORIGINS` (the reader's origins); the reader's `PUBLIC_SOCIAL_RELAY_ORIGIN` (the relay's wss origin)
      and `PUBLIC_SOCIAL_API_ORIGIN` (the server). Added by P3.
- [ ] **Room roles at the relay** (decision 0008): every member may take the lead today, because the relay sees only the
      Sefaria token, not who owns the room. Decide whether only owners host; that needs a server-issued room ticket or a
      relay call to the server. Added by P3.
- [ ] **Protocol drift check on every re-pin**: run `npm run fixtures -w @sefaria-social/session -- --check <checkout>`
      against a Sefaria-Project checkout. A failing case is a protocol change to agree on. Added by P3.
- [ ] **Enable L4b** (`e2e/reader/`, disabled) after A1 merges: two signed-in reader sessions and a reader image; see
      `e2e/reader/README.md`. Added by P3.
- [ ] **`CLAUDE.md` commands** (protected): add `npm run test:relay`, `npm run relay:dev`, the `qa:*` scripts, and that
      `npm run test:e2e` now builds the Start server and needs Postgres (`E2E_DATABASE_URL`). Added by P3.
- [ ] **Licence of the copied code**: `packages/session` and `packages/relay` start from Sefaria-Project (GPL-3.0);
      confirm it fits the social repo's licence once D1 is decided (decision 0007). Added by P3.

## Added by P4 (feed and cards)

- [ ] **Decide where cards get text in the reader** (decision 0009): social requests `/api/v3/texts/…` from the reader
      page's own origin. Confirm the reader serves (or proxies) that path in every environment, including local
      development; otherwise propose `sefariaOrigin` in `host.config` for contract v1.1. Added by P4.
- [ ] **Review the visual baselines** in `e2e/feed-visual.spec.ts-snapshots/` (English, Hebrew, dark; darwin and linux).
      They were produced by the P4 worker on the harness, not checked by a designer. Added by P4.
- [ ] **Hebrew strings for the feed** in `app/src/features/shell/strings.ts` (`feed*`, `card*`) were written by the P4
      worker; have a Hebrew speaker review them. Added by P4.

## Added by P5 (release)

- [ ] **Decide who does the infrastructure work, and when** (plan 9; blocks the first real release). The ordered list is in
      `docs/runbooks/deploy.md`, "Before the first real release". Added by P5.
- [ ] **Asset storage and origin** for the surface (D2 default `social.sefaria.org/surface/`): implement `BucketTarget` in
      `app/scripts/release/storage.ts` for the chosen store, then set the variable `RELEASE_TARGET=bucket:<name>` and the
      secret `RELEASE_STORAGE_CREDENTIALS`. The store must send CORS for the reader's origins. Until then `release.yml`'s
      upload, smoke and promote steps skip with a notice. Added by P5.
- [ ] **Registry, workload identity and namespace** for the server: variables `SERVER_IMAGE_REPOSITORY`,
      `DEPLOY_WORKLOAD_IDENTITY_PROVIDER`, `DEPLOY_SERVICE_ACCOUNT`; then wire the deploy step (`deploy.md`, "Wire the deploy
      step") and adapt `deploy/helm/values.yaml`. The infrastructure repository was not touched. Added by P5.
- [ ] **Smoke-test origins**: variables `SOCIAL_ASSET_BASE_URL` (e.g. `https://social.sefaria.org/surface`) and
      `SOCIAL_API_ORIGIN` (e.g. `https://social.sefaria.org`). Added by P5.
- [ ] **Reader configuration** (reader Helm values): `PUBLIC_SOCIAL_MANIFEST_URL=<asset base>/stable/manifest.json`,
      `PUBLIC_SOCIAL_ORIGINS=<asset origin>`, `PUBLIC_SOCIAL_API_ORIGIN`, `PUBLIC_SOCIAL_RELAY_ORIGIN`,
      `PUBLIC_SOCIAL_ENVIRONMENT`. Added by P5.
- [ ] **When the reader adds a Content-Security-Policy**, list the social asset origin (script and style), the API origin and
      the relay origin (`docs/runbooks/security.md`). Added by P5.
- [ ] **First staging release and rollback**, recorded like `docs/runbooks/rollback-rehearsal-local.md` (plan 8 P5's original
      exit test; only a local rehearsal was possible). Added by P5.
- [ ] **SRI in Firefox and Safari**: the integrity checks are proven in Chromium only (A1's e2e and `e2e/release.spec.ts`).
      Run the release e2e with Playwright's firefox and webkit projects once, or check by hand. Added by P5.

## Added by spec 022 (Coolify previews)

- [ ] **Coolify app** `sefaria/sefaria-social` with previews, domains and variables as in `docs/runbooks/previews.md`. After the
      spec 022 PR merges, switch its branch to `main`. Added by spec 022.

## Added by specs 023–028 (feed v1)

- [ ] **Check the Linux visual baselines in CI** for `e2e/feed-visual.spec.ts` once CI runs again: the feed moved into the home
      page's rail, and the linux PNGs were regenerated in the official Playwright 1.65.1 Ubuntu 24.04 container (CI renders on
      ubuntu-latest with `playwright install --with-deps chromium`). If CI's fonts differ, regenerate them from CI's own run.
      Added by spec 023.

## Added by the shiur plan (`docs/plans/shiur.md`, specs 048–056)

- [ ] **Confirm or change the open points** in `docs/plans/shiur.md` section 8 (the 2-minute grace, a new session in a closed
      room, one card per post, signed-out viewing of a live session, retention and size limits, editing an asset). Until then
      the specs build them as proposed and list them in `docs/plans/shiur-progress.md`. Added by the shiur plan.
- [ ] **Email invitations** (spec 059): a Resend account with Sefaria's sending domain verified, its API key as the secret
      `RESEND_API_KEY`, and `INVITE_EMAIL_FROM` on that domain. Until then an email in the invite bar says email invites are
      not available; handles work.
- [ ] **Sefaria's account lookup** (spec 059): deploy the Sefaria-Project change that adds `POST /api/social/user-lookup`
      (on the `reader-next` branch), generate one random secret and set it as Django's `SOCIAL_LOOKUP_SECRET` and Social's
      `SEFARIA_LOOKUP_SECRET`, and set `SEFARIA_LOOKUP_URL` to `https://<sefaria host>/api/social/user-lookup`. Without it
      every invited address is emailed, including people who already have an account.
- [ ] **Sofer.ai API key**: request one from their support (`https://docs.sofer.ai`), and set it as the secret
      `SOFER_API_KEY` for each environment that should produce transcripts. Without it transcripts are `unavailable` and
      everything else works. Ask them about WebM or M4A input and the maximum file size and length. Needed by spec 054. In Helm the key is read from
      `sefaria-social-secrets` as optional; for shiurim longer than about 80 minutes also set `SOCIAL_PUBLIC_ORIGIN`.
- [ ] **Object storage bucket** for assets, one per environment (or name an existing one), with the social server given
      read and write access through workload identity where the platform allows, otherwise a secret. Say which bucket the
      Coolify dev server and previews use. Needed by specs 051 and 052.
- [ ] **Record once on the dev server** with the camera on for more than a minute, to confirm the upload fix of #33 with a
      signed-in session (only the size cap was probed). Added by the shiur plan.
- [ ] **A bucket adapter** before recordings run on more than one server replica (spec 051): today the object store is a
      directory (`ASSET_STORE_DIR`, `/srv/.data/assets` in the image) on a volume; Helm keeps `RECORDINGS_ENABLED=false`.
      Added by spec 051.
- [ ] **The relay's `SOCIAL_SERVER_URL`** (spec 056): the social server's base URL as the relay can reach it (for example
      `https://app-social.coolifydev.sefaria.org`), set per environment with `wrangler deploy --var` or the platform's
      variables, next to `RELAY_INTERNAL_SECRET` (same value as the server's). With it the relay reports each room's live
      text to the server; without it live cards fall back to the server reading the relay's status (decision 0013). Added by
      spec 056.
- [ ] **A content domain for Claude assets** (spec 061): a separate registrable domain (not under `sefaria.org` and not the
      Social API's host), with TLS, pointed at the Social server; set it as `ASSET_CONTENT_ORIGIN` (for example
      `https://sefaria-assets.example`). Until then the default `http://127.0.0.1:3200` only suits development. Set
      `SOCIAL_ALLOWED_ORIGINS` to the reader's origins: it is also the content's `frame-ancestors` list.
- [ ] **`ASSET_CONTENT_SECRET`** (spec 061): one random secret per environment (for example `openssl rand -base64 32`). Without
      it a shiur gives no open-network URL for its assets; public URLs work.
- [ ] **The trusted CDN list** (spec 061): confirm or change `ASSET_TRUSTED_CDNS` (the default lists cdnjs.cloudflare.com,
      cdn.jsdelivr.net, unpkg.com, fonts.googleapis.com and fonts.gstatic.com) and decide whether to set
      `ASSET_TRUSTED_CDNS_ENABLED=true`; it is off by default.
- [ ] **Sefaria's ref expansion** (spec 060): deploy the Sefaria-Project change that adds `POST /api/refs/expand`, and set
      `SEFARIA_API_ORIGIN` if Social should call another host than `https://www.sefaria.org`. Until it is deployed every save
      answers 503 `asset.refs_unavailable`. After the switch to Sefaria (spec 114) Social saves nothing: 410 `asset.moved`.
- [ ] **The object storage bucket adapter** (spec 060): Claude asset files use the same `ObjectStore` as recordings
      (`assets/<assetId>/<sha256>.html`); the bucket item above covers both.
- [ ] **Verify the first authors** (spec 062): for each person who may publish to the sidebar, run
      `npm run verify-profile -- <profile id or @handle> --by <your name>` against the environment's database. Take an asset
      down with `npm run asset-takedown -- <asset id>` (`--restore` undoes it). After the switch to Sefaria (spec 114) people
      publish on their Voices profile, and Sefaria has its own list of verified authors.
- [ ] **Have the Claude asset design reviewed for security** before it reaches real users (plan section 9): sandbox, content
      origin, CSP, the shiur grant's residual risk (decision 0015 point 6), import's address checks.
- [ ] **Only a person merges to `main`** (spec 091): protect the default branch so that every change needs a pull request and
      only a person can merge it (a ruleset on `main` requiring a pull request, with bypass for no app or bot, and the
      orchestrating session's credentials not allowed to merge there). This is the real guarantee that an agent never
      merges to main; the skills' rule is only the agent's own. Agents merge task
      pull requests into a spec's build branch `b/NNN-slug`, which this rule must leave open to them, and never with
      `gh pr merge --admin`: give the orchestrating session's credentials no bypass of any ruleset.
- [ ] **Create `dev`, the landing branch** (spec 092; the name is `landing` in `factory/branches.json`): create it from
      `main` (`git push origin origin/main:refs/heads/dev`). Finished builds target it.
- [ ] **Require `result` on `dev`**: a ruleset on `dev` requiring the `result` status check, with no force pushes and no
      deletion (no pull request rule: the agent's sync below is a push). `ci.yml` already runs on pushes to `dev`
      (doctor's `landing-branch` checks it). `/build-spec` merges `main` into `dev` after each promotion by a direct push (a fast-forward when `dev` has not moved
      since the promotion); if the ruleset refuses that push, the session says so and a person merges `main` into `dev`.
- [ ] **Protect `main` with a pull request rule** (spec 092): the `main` ruleset (or branch protection) requires a pull request. A person
      promotes `dev` to `main`: run `npm run factory -- promotion`, then open and merge the pull request from `dev`.
- [ ] **An identity for the agent** (spec 092): a machine account or a GitHub App for the orchestrating session that can
      push branches, open pull requests and merge into `dev` and `b/*` build branches, and cannot merge or push to `main`
      (not in `main`'s bypass list, no admin role). Sign the session's `gh` in as it, not as a person who may merge to `main`.

## Before `ASSETS_SOURCE=sefaria` (spec 114)

All of these, in every environment, before Social is switched to the assets Sefaria stores
([decision 0016](../decisions/0016-assets-stored-by-sefaria.md)).

- [ ] **Sefaria's content host gives the open policy** for a valid grant at exactly `<contentUrl>/shiur/<shiurId>.<exp>.<mac>`, and
      the closed one, or a refusal, for anything else: an expired grant, another version's, another path. A valid grant for an
      asset that is now private, taken down or deleted is refused. A plain address keeps the closed policy.
- [ ] **Decide about the title of an asset that is gone**: when Sefaria fails after it said an asset is gone, a shiur or a post
      shows the asset's kept title again (decision 0016, consequences), even that of an asset whose author was deleted, if Social
      never had a copy of it. Accept it, or have a pin and a post remember that their asset was gone and drop the title.
- [ ] **One secret on both sides**: `SEFARIA_ASSETS_GRANT_SECRET` in Social and the same value in Sefaria, new and random (for
      example `openssl rand -base64 32`). Not `ASSET_CONTENT_SECRET`: Social refuses to run with one value for both.
- [ ] **Sefaria reports outside addresses**: `versions[].outsideAddresses` in the answer of `GET /api/assets/<id>`, a list of
      strings. Without it no notice is shown.
- [ ] **The open policy has had a security review**, on both sides.
- [ ] **Pins left by the rollout are removed**: while the release that drops the pins' foreign keys rolls out, the version before it
      can delete an asset and leave its pins. Once, after the rollout and before the switch, run on Social's database:
      `delete from shiur_assets p where not exists (select 1 from assets a where a.id = p.asset_id)`. Never after the switch: it
      would delete the pins of Sefaria's assets.
- [ ] **The existing assets are copied to Sefaria with their ids**, versions' ids too, and the copy is checked. The export is
      `npm run export-assets -- <folder>`: [how to run it](server.md#export-every-claude-asset-spec-114). Takedowns (`hidden`) are carried
      over, and the exported folder, which has other people's private pages, is deleted afterwards.
- [ ] **Social's verified authors are copied once** to Sefaria's list (Django admin).
- [ ] **Takedowns are done on both sides** for as long as Social keeps its own copy: `npm run asset-takedown -- <asset id>` here, and
      hide the asset in Sefaria. After the switch, hiding it in Sefaria closes Social's reads too, within 30 seconds; the takedown
      here holds whatever Sefaria answers, and after a switch back. Undo both to restore it.
- [ ] **Voices opens the Assets tab for `?tab=assets`** on `/profile/<slug>` and on `/profile` (one's own, after signing in). Social's
      profile pages link there. Without it the page opens on Sheets.
- [ ] **Optional: Sefaria names the profile in a person's list**: `profileUrl` (`/profile/<slug>`) beside `assets` in the answer of
      `GET /api/assets/user/<id>`. Without it Social asks for the person's first asset too, to learn the address from its author.
- [ ] **Social, the reader and the MCP switch together**: Social's `ASSETS_SOURCE=sefaria`, the reader's sidebar and the MCP's
      `save_asset` (in ai-chatbot). From the switch on, Social answers every save, import, publish, unpublish and delete with 410
      `asset.moved`, so an MCP that still saves to Social fails.

## Before switching back to `ASSETS_SOURCE=social` (spec 114)

Social's copy has stood still since the switch, and Social's rules are stricter than Sefaria's. Switched back as it is, Social
would open pages that their authors have since deleted or closed, and show other people's unpublished pages. Do these in order,
with a backup of Social's database, right before switching. Then switch, and run steps 3 and 4 again, for pins and posts made in
between: they touch only rows written while Sefaria was the source.

1. **Hide what Sefaria no longer gives.** Social does not learn of deletions, takedowns and private marks made in Sefaria. For each
   id of `select id from assets where not hidden`, ask `GET <SEFARIA_API_ORIGIN>/api/assets/<id>` with no sign-in. For each 404
   with the code `asset.not_found`, run `npm run asset-takedown -- <asset id>`: the asset then opens in no shiur, post or profile.
   Any other failure says nothing about the asset: ask again. Its author cannot use a hidden asset in Social either, until
   `--restore`.
2. **Unpublish what is no longer public.** For each answer whose `visibility` is `unlisted`, for an asset that Social has published:
   `delete from asset_refs where asset_id = '<id>'` and
   `update assets set published_version_id = null, published_at = null where id = '<id>'`. Otherwise it is in the sidebar and on
   its author's Social profile again.
3. **Remove the pins that Social would not have allowed.** A pin made while Sefaria was the source has a `title`, and may name
   another person's unpublished version, which Social would serve with open network access. Keep the
   list, then remove them:

   ```sql
   select p.* from shiur_assets p, assets a, shiurim s
   where a.id = p.asset_id and s.id = p.shiur_id and p.title is not null
     and a.owner_user_id <> s.teacher_user_id and p.version_id is distinct from a.published_version_id;

   delete from shiur_assets p using assets a, shiurim s
   where a.id = p.asset_id and s.id = p.shiur_id and p.title is not null
     and a.owner_user_id <> s.teacher_user_id and p.version_id is distinct from a.published_version_id;
   ```

4. **Close the posts' cards that Social would not have allowed.** A post written while Sefaria was the source has an `embed_title`,
   and may show another person's unpublished asset. Keep the list, then point these cards at nothing: the posts stay, and their
   cards say that the asset is no longer available.

   ```sql
   select p.id, p.embed_id from posts p join assets a on a.id = p.embed_id
   where p.embed_kind = 'asset' and p.embed_title is not null
     and a.owner_user_id <> p.created_by_user_id and a.published_version_id is null;

   update posts p set embed_id = gen_random_uuid(), embed_title = null from assets a
   where a.id = p.embed_id and p.embed_kind = 'asset' and p.embed_title is not null
     and a.owner_user_id <> p.created_by_user_id and a.published_version_id is null;
   ```

5. **Know what will be missing.** Assets and versions saved in Sefaria since the switch are not in Social: a shiur leaves out their
   pins, and a post says that they are no longer available. Their rows stay, and work again after another switch to Sefaria. So do
   not run the statement above that removes pins without an asset.
6. **The reader's sidebar and the MCP's `save_asset` switch back together** with Social.
