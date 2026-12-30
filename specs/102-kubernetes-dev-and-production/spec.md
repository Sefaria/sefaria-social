---
id: "102"
title: Social runs on Kubernetes in the dev cluster and the production cluster, deployed by branch
status: proposed
features: [OPS-113, OPS-114, OPS-115]
owner: "@Sefaria/sefaria-social-owners"
surfaces: []
risk: high
contract_impact: none
---

## Problem

Social has nowhere to run in production. The only running deployment is the Coolify one (`docker-compose.yaml`, spec 022):
four services (the server, the surface bundle, the relay, Postgres) and two volumes. The release workflow builds the server
image and then stops at a step that says "a human task"; `deploy/helm/values.yaml` is a sketch nothing applies. Sefaria's
other standalone apps (the AI chatbot, Reading Map) follow one pattern: the app's repository builds and pushes images on a
branch push and dispatches a deploy workflow in the infrastructure repository, which commits the new image tag; Flux applies
it. Social needs the same, with one deployment in the dev cluster and one in the production cluster, each a full copy of what
compose runs.

## Acceptance criteria

- AC-001 WHEN the Kubernetes manifests for an environment (`dev` or `prod`) are rendered THE SYSTEM SHALL produce, in a
  namespace of Social's own, the four services compose runs (server, surface, relay, Postgres) and its two volumes (the
  database's data and the server's asset directory) as persistent volume claims, with one server replica and one relay
  replica, and a route for each public service (server, surface, relay; the relay's allowing WebSocket upgrade)
- AC-002 WHEN `release check-k8s` compares an environment's manifests with `docker-compose.yaml` and the server's
  configuration THE SYSTEM SHALL pass only if every variable compose passes to a service is set for that service in the
  manifests from a ConfigMap or a Secret by name, and every image, port and health path matches compose; each difference SHALL
  be reported with the service, the variable or field, and the fix
- AC-003 WHEN `release check-k8s` reads the manifests THE SYSTEM SHALL refuse any secret value in them (Secrets appear by name
  and key only), any container that may run as root, any workload without a readiness probe, and any image reference that is
  not the environment's registry repository for that service
- AC-004 WHEN the server's pod starts THE SYSTEM SHALL apply the committed migrations with the same image before the server
  container starts, and SHALL not start the server if a migration fails
- AC-005 WHEN a commit is pushed to `dev` THE SYSTEM SHALL build the server, surface and relay images from that commit, push
  each to the registry under one version, and dispatch the infrastructure repository's Social deploy workflow with that
  version and the environment `dev`; WHEN a commit is pushed to `main` it SHALL do the same with the environment `prod`
- AC-006 WHEN the registry, identity or dispatch configuration is missing THE SYSTEM SHALL still build the three images, skip
  the push and the dispatch with a notice naming each missing variable or secret, and end green
- AC-007 WHEN the Social deploy workflow's tag step runs with a version and an environment THE SYSTEM SHALL set the server,
  surface and relay image tags to that version in that environment's manifests, leave the other environment's manifests and
  every other field unchanged, and refuse an environment other than `dev` or `prod` and a version that is empty
- AC-008 WHEN `release smoke --environment <dev|prod> --version <v>` runs after a deploy THE SYSTEM SHALL pass only if, within
  ten minutes, the surface's `manifest.json` reports version `<v>`, the server's health is 200 and an unauthenticated rooms
  call is 401, and the relay's health is 200; on failure it SHALL say which check failed and exit non-zero
- AC-009 WHEN the nightly backup runs in an environment that has backups on THE SYSTEM SHALL write a dump of the Social
  database to the backup bucket under a name carrying the environment and the UTC date, and fail visibly (a failed Job) if the
  dump or the upload fails; production's manifests SHALL have backups on
- AC-010 WHEN the restore command is given a dump and an empty database THE SYSTEM SHALL restore it so that the restored
  database has the same tables and rows as the one dumped, and SHALL refuse a database that is not empty
- AC-011 WHEN `release check-k8s` reads `docs/runbooks/setup-checklist.md` THE SYSTEM SHALL pass only if every Secret key,
  hostname, registry repository and workflow secret the manifests and the workflows name is listed there as a human step

## Out of scope

- Applying anything from this repository: it authors and tests the manifests and the deploy workflow file. Copying them into
  the infrastructure repository, sealing the secrets, DNS, certificates, the registry repositories, workload identity and the
  dispatch token happen outside it and are listed in the setup checklist (AC-011). An agent prepares those as pull requests
  only when the owner asks for it; a person approves and merges them.
- The relay on Cloudflare. Each environment runs the relay as compose does (the Worker in workerd, one pod); a relay restart
  empties live rooms and people rejoin.
- A cloud bucket for recordings and more than one server replica (spec 051's open item). The server keeps one replica while
  the asset store is a directory on a volume.
- The reader's and Django's configuration for each environment (their repositories), and turning calls or recordings on in
  production (owner decisions D-AV4 and D-REC1 stand).
- Retiring the Coolify deployment or its per-pull-request previews (spec 022 stays as it is).
- The surface's bucket publish, stable pointer and pointer rollback (spec 020): unchanged, still rehearsed on every release.
- A `beta` environment, autoscaling, dashboards and alerts.

## Notes for the planner

- The pattern to copy, in `Sefaria/infrastructure` (main): `prod/cluster-1/spec/reading-map/` (namespace, gateway,
  HelmRelease of the stakater `application` chart, a Flux Kustomization in `spec/flux/kustomizations/`) and
  `.github/workflows/reading-map-deploy.yaml` (workflow_dispatch with `appVersion` and `environment`, `yq` sets
  `.spec.values.deployment.image.tag`, committed to main). Postgres as a StatefulSet on `premium-rwo`:
  `dev/cluster-1/spec/jewishencyclopedia/postgres.yaml`. The chatbot's equivalent is `Sefaria/ai-chatbot`
  `.github/workflows/release.yaml` and `Sefaria/AppliedAI-Infrastructure` `sefaria-ai/cluster-1/<env>/chatbot/`. Secrets in
  the infrastructure repository are SOPS-encrypted or sealed; here they are names and keys only.
- Lay the manifests out as they will sit in the infrastructure repository (one folder per environment, e.g.
  `deploy/k8s/dev/` and `deploy/k8s/prod/`, plus the deploy workflow file), so copying is a copy. Hostnames, registry
  repositories and the backup bucket are one value each per environment. Proposed defaults, the owner's to change in review:
  server and surface on `social.sefaria.org` (`/surface/` to the surface) and relay on `rooms.sefaria.org` in production;
  `social-dev.sefaria.org` and `rooms-dev.sefaria.org` in dev.
- `deploy/coolify/relay.Dockerfile` and `surface.Dockerfile` are the images to ship; their comments say "Coolify" and
  "production runs on Cloudflare". The surface image takes its version from a build argument (`SOURCE_COMMIT` today); the
  release version must reach `manifest.json` for AC-008. `release check-dockerfile` (spec 021) should cover all three.
- `.github/workflows/release.yml` runs on `main` only and its step "Push the image and deploy the server" fails on purpose
  once configured; this spec replaces that step and adds the `dev` trigger. Keep the existing skip-with-a-notice style, the
  `release` concurrency group, and actions pinned to full commit SHAs with `id-token: write` only on the job that pushes.
  `ci.yml` already runs on both branches (`factory/branches.json`).
- `deploy/helm/values.yaml` and its test (`factory/test/acceptance-021.test.mjs`) belong to the agreed spec 021: leave both
  passing. The server's variables are in `app/src/server/config.ts`; production keeps `CALLS_ENABLED` and
  `RECORDINGS_ENABLED` false.
- Migrations are forward-only (`app/scripts/migrate.mjs`); rolling back is dispatching the deploy with an earlier version,
  so a release that migrates must keep the previous server working. Say so in `docs/runbooks/deploy.md`.
- Backup and restore tests run against real Postgres (`.claude/rules/tests.md`); the bucket is a directory in tests.
- `.github/**` and `deploy/**` workflow files are protected paths: this is a `risk: high` work order.
