# Plan: spec 073

## Approach

- Server: `app/src/server/config.ts` gains `SOCIAL_FEATURES_OFF` (optional string). `app/src/server/services/features.ts`
  holds the one list of switch names (`feed-replies`) and turns the variable into `{ feedReplies: boolean }`: split on commas,
  trim, lower-case, ignore unknown names. `GET /api/v1/features` (contract `getFeatures`, public, `Cache-Control: public,
max-age=60`) answers it. `PUBLIC_ENDPOINTS` gains the line with its reason.
- API client: regenerate `openapi.json` / `schema.ts` (`npm run api:generate`).
- Surface: `SocialApi.features?()` (optional, so test fakes need no change) calls the open (token-less) client.
  `app/src/features/api/feature-switches.ts` keeps one read per API (a WeakMap like `use-me.ts`), started the first time a
  component asks, and exposes `useFeatureSwitches()` → `{ feedReplies: boolean | undefined }` (undefined while unknown; a failed
  read gives the defaults, all on). `PostCard` draws the pre-071 reply `<Link>` in a list when `feedReplies === true`.
- Atlas: FEED-081 built; FEED-080's description says it was superseded by spec 073; FEED-064 regains "the timeline shows reply
  counts" (changed by 073). Runbook: `docs/runbooks/server.md` documents the variable.

## Files

Server: `app/src/server/config.ts`, `app/src/server/services/features.ts` (+ test), `app/src/server/api/contracts.ts`,
`app/src/server/http/public-routes.ts`, `app/src/routes/api/v1/features.ts`, `app/src/routeTree.gen.ts`,
`app/src/api.features.int.test.ts`, `packages/api-client/**`. Surface: `app/src/features/api/social-api.ts`,
`app/src/features/api/feature-switches.ts`, `app/src/features/post/PostCard.tsx`, `app/src/features/post/reply-action.test.tsx`.
E2E: `e2e/social.spec.ts`. Docs: `docs/features/**`, `docs/runbooks/server.md`. Deploy: `deploy/helm/values.yaml` (the variable, empty).

## Risks

- A new public endpoint: it returns the same constant answer to everyone, with no user data.
- The switch is read at server start (config is cached); turning it off needs a restart (a redeploy in Coolify), not a build.
- Cards drawn before the switches arrive gain the action a moment later; the read starts with the first card, and is tiny.

## Tests

- `features.test.ts` (unit): unset/empty → all on; `" Feed-Replies "` → off; unknown names ignored. Tagged AC-002..AC-004.
- `api.features.int.test.ts` (integration, real server handler): signed-out GET answers 200 `{ feedReplies }` with a
  `Cache-Control` header, for the variable set and unset.
- `reply-action.test.tsx` (jsdom): with a fake API whose switch is on, a list card has the reply link first; switch off: none and
  the time link stays; switches pending: none; read fails: present; standalone page keeps the count whatever the switch.
- `e2e/social.spec.ts`: the timeline and profile journeys see `[data-reply-count]` on list cards again and follow it to the
  post page (the e2e server runs with the variable unset: AC-001, AC-002).
