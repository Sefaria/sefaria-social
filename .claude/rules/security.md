---
paths:
  - "app/src/server/**"
  - "packages/relay/**"
  - ".github/**"
---

# Security

Summary of `docs/PLAN.md` sections 1.3 and 6.1 and `docs/factory-design.md` sections 5.6 and 5.8.

- Identity comes from Django as a short-lived RS256 token verified against Django's published key (decision D5). Tokens stay in
  memory; never store one in local storage or a cookie, never log one.
- No secrets, personal data or ticket ids in the repo, fixtures or logs.
- Only `release.yml` and `deploy.yml` read a repository secret, and their steps skip with a clear notice when it is absent. No other job holds
  one. A step that needs a secret is a person's and is listed in `docs/runbooks/setup-checklist.md`.
- Owned paths (5.6) have a code owner: `.github/**`, `.claude/**`, `factory/**`, `CLAUDE.md`, `REVIEW.md`,
  `app/src/server/auth/**`, `app/src/server/webhooks/**`, `app/src/server/db/migrations/**`,
  `packages/host-contract/pinned/**`, `packages/relay/wrangler.toml`. The review rules on every change to the last five
  (`npm run factory -- risk-files`).
