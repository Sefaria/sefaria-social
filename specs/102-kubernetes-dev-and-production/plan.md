# Plan: spec 102, Social runs on Kubernetes, deployed by branch

## Approach

`deploy/k8s/<env>/` holds plain manifests and a `kustomization.yaml`, laid out as they sit in `Sefaria/infrastructure`
(`<env>/cluster-1/spec/sefaria-social/`), so copying is a copy. The secret is the one file that exists only there (SOPS).

- **Plain manifests, not the stakater chart.** The server's image runs twice (migrations, then the server) and once more in
  the backup. Kustomize's `images:` sets each image's tag in one place for all of them, and the tag step edits only that.
- **One pod each, replaced and not rolled.** The server's assets are on a single-writer disk and the relay's rooms are in
  memory, so both use `Recreate`. A deploy is a short interruption, and people in a room rejoin.
- **`deploy.yml`, a workflow of its own.** `release.yml` keeps its rehearsal, surface upload and rollback on `main`, and the
  agreed tests of spec 020 pin it. `deploy.yml` runs on `dev` and `main`: build three images, push, dispatch, smoke.
- **Production is safe before Django is ready.** Calls and recordings are off. `ASSET_CONTENT_ORIGIN` is a name that cannot
  resolve, so no user-made page is served from a sefaria.org host. Until Django publishes its key set, signed-in calls are
  refused and nothing else changes for a reader.
- **Only what is public is routed.** The relay's route carries `/r/` and `/health`; its `/internal/` routes stay in the cluster.

## Risks

| Risk                                      | What the plan does                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A migration breaks the server it replaces | Forward-only; `docs/runbooks/deploy.md` says a release that migrates must keep the previous version working  |
| The database's disk is lost               | `Retain` is set on the volume by hand after the first apply (checklist), and a nightly dump goes to a bucket |
| The dump is useless when it is needed     | A test dumps, restores and compares every table on real Postgres                                             |
| `main` is far behind `dev`                | Production runs `main`; the first production version is a promotion a person makes                           |
| Two versions pushed close together        | `deploy.yml` never cancels a run, and queues by branch                                                       |
| A push to `dev` reaches production        | The branch decides the environment in one place, tested; the tag step edits one environment's folder         |

## Test strategy

| Criterion        | Test                                                                                  | Why it fails today           |
| ---------------- | ------------------------------------------------------------------------------------- | ---------------------------- |
| AC-001 to AC-003 | `factory/test/acceptance-102.test.mjs`: the manifests, and broken copies              | no manifests, no `check-k8s` |
| AC-004           | the same file, plus `app/src/server/db/backup.int.test.ts` scenarios on real Postgres | no init container            |
| AC-005 to AC-007 | the same file: `deploy.yml` read as YAML; the tag step run on a copy                  | no workflow, no tag step     |
| AC-008           | the same file: `release smoke --environment` against a local HTTP server              | no such flag                 |
| AC-009, AC-010   | `app/src/server/db/backup.int.test.ts` on real Postgres                               | no backup or restore         |
| AC-011           | the same acceptance file: a Secret key removed from the checklist                     | no `check-k8s`               |

## Tasks

### T-001 The manifests for dev and prod, and the check that keeps them right

- Criteria: AC-001, AC-002, AC-003, AC-004, AC-011
- Depends on: none
- Verify: `npx vitest run --project factory factory/test/acceptance-102.test.mjs`, `npm run release -- check-k8s`
- Completes: OPS-113

### T-002 A push builds, pushes, dispatches and is smoke-tested

- Criteria: AC-005, AC-006, AC-007, AC-008
- Depends on: T-001
- Verify: `npx vitest run --project factory factory/test/acceptance-102.test.mjs`, `npm run factory -- doctor --skip-tests`
- Completes: OPS-114

### T-003 A nightly dump, and a restore that is tested

- Criteria: AC-009, AC-010
- Depends on: T-001
- Verify: `npm run test:integration -- app/scripts/backup`
- Completes: OPS-115
