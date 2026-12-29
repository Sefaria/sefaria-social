# Sefaria Social

Shared learning in the Sefaria reader: rooms, following another learner's place, presence on segments, shiurim, a feed of them.
Social is a **surface** loaded at runtime into the reader page (`reader-next`); the reader is the host, social is not a host.
It talks to the reader only through the SurfaceHost contract, has its own server and Postgres, and learns who the user is from
Django. One TanStack Start codebase, two builds: the Start app (server + standalone pages) and the client-only surface bundle.
The full design is `docs/PLAN.md`; when this file and the plan disagree, the plan wins, and code beats both.

```
 browser (www.sefaria.org, new reader only)
 SHELL (reader-next): header, sign-in, router, surface loader
   ├─ READER surface (built in)        refs, library, search …
   └─ SOCIAL surface (this repo)       page mount /social/*   +   persistent mount (any route)
            │ SurfaceHost v1 (plain JS objects, no React)          │ HTTPS + Bearer token
            ▼                                                      ▼
 Django ── short-lived identity token, user-deleted webhook ──▶ SOCIAL SERVER (Start, Postgres) · RELAY (Worker + DO)
```

## Map: read when

| File                                      | Read it when                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| `docs/PLAN.md`                            | Before any milestone; the source of truth, but for section 5 (0–3 first)                    |
| `docs/ARCHITECTURE.md`                    | Adding a file under `app/src` or a package; deciding which layer owns code                  |
| `docs/ROUTING.md`                         | Anything that reads or changes the URL, links, enlarge/minimise (R1–R18)                    |
| `docs/CONTRACT.md`                        | Anything that touches the host object, the surface entry, or the pinned contract            |
| `docs/decisions/`                         | Before re-deciding something; record a new one as `NNNN-slug.md` (`0000-record-format.md`)  |
| `docs/runbooks/working-in-the-factory.md` | Before any spec, task or PR: the pipeline, spec numbers, trailers, when a build stops       |
| `docs/runbooks/setup-checklist.md`        | A step needs a human (settings, secrets, owners); append it there                           |
| `docs/runbooks/automations.md`            | The nightly and the weekly retro, scheduled on the owner's computer                         |
| `docs/factory-design.md`                  | Why the factory is as it is; "plan 5.x" in the factory's code means its section 5           |
| `REVIEW.md`                               | Reviewing a PR, or wondering what reviewers block on                                        |
| `.claude/rules/`                          | Loaded by path: routing (R1–R18), contract, API, db, relay, tests, security, specs, styling |

## How work flows

story in Planning → questions → the owner moves it to Ready → spec, plan and build → lands on `dev` → a person promotes `dev` to main.
Branch names: `factory/branches.json`.

The stories are on the Labs board in Shortcut. **A story in Ready is an approved spec**: the owner's move is the approval, nobody
asks for another, and an agent never moves a story to Ready.

1. `/grill-architecture` questions the owner on the stories in Planning (or on a document) and writes the answers into them.
2. `/build-spec` moves a Ready story of this repository to Building, writes its spec and plan, builds every task, merges each into the build branch on a passed `result` and review, and lands the
   finished build on `dev`. It stops for the owner only on a change of architecture or of how the app behaves.
3. `/build-task NNN/T-xxx` builds one task test-first, as one PR; commits carry `Spec: NNN`.
4. `/verify` records each check's command and real output, ending with a VERDICT line; `/review` has a fresh session review it.
5. A person promotes `dev` to main; `npm run factory -- promotion` is the report.

## Non-negotiables (each is enforced by the named check)

- A spec, once written, changes only in a commit of its own that says why; no criterion is dropped, no test is weakened
  to pass. [review: CRITICAL; `risk-files` lists tests that lost lines]
- A feature is not done until its atlas entry (`docs/features/features.json`) is updated and has a tagged test.
  [`factory atlas`: a built feature has a tagged test; review]
- The surface never imports server code or the Start runtime; server never imports React; layers import only to their left.
  [`test/architecture/` in CI `static`]
- Never touch `window.history` or `location`; navigate through the host (R1). Only `app/src/surface/host-history.ts` may.
  [ESLint `no-restricted-syntax` + `test/architecture/history.test.ts`]
- Validate everything that crosses a boundary with a zod schema; a TypeScript cast is not validation. [review: CRITICAL]
- Tokens stay in memory. Never log a token, a request body or a header. [review: CRITICAL]
- Real Postgres in tests. No mocks of our own database. [`.claude/rules/tests.md`; review]
- A claim of done is a command and its output. [`/verify`; review]
- No ticket ids in source, no personal data in fixtures, no secrets in the repo.

## Commands

```bash
npm ci                    # install (Node >= 22.12; CI uses Node 22)
npm run dev               # Start app on http://localhost:3200/social (3100 is the reader)
npm run typecheck         # tsc, strict, app + root (tests, configs)
npm run lint              # ESLint 9 flat config, warnings fail
npm run format:check      # Prettier (npm run format to fix)
npm run test:arch         # L0 architecture tests (CI static job)
npm test                  # L1 unit tests (CI unit job)
npm run test:e2e          # Playwright (empty until P1; passes with no tests)
npm run build             # Start build (the surface build arrives with spike S1)
npm run test:factory      # the factory's own tests (CI static job)
npm run factory -- help   # check, risk-files, prove-red, atlas, atlas:build, promotion, doctor
```

CI: `.github/workflows/ci.yml`; the only required check is `result`.

## Browser support

Target: Baseline **widely available** (features interoperable across the major browsers for at least 30 months). A feature that is
only Baseline "newly available" may be used if it degrades to a working page without it, and no more than a short fallback budget
of such fallbacks is kept: at most five, each listed with its removal date in `docs/decisions/`. No polyfills for anything outside
Baseline widely available without a decision record.

## Gotchas

- `npm install` with npm 10 (bundled with Node 22/23) crashes with "Cannot read properties of null (reading 'edgesOut')" on this
  tree. Use `npx -y npm@11 install` to add or change dependencies; `npm ci` works with npm 10. Commit `package-lock.json`.
- `app/src/routeTree.gen.ts` is generated by the router plugin on `dev`/`build` and committed (typecheck needs it). After adding a
  route, run `npm run build` (or `dev`) and commit the regenerated file.
- Architecture tests scan with the TypeScript parser; the `~/` alias means `app/src`. A new top-level folder under `app/src` is a
  violation until it is added as a layer in `test/architecture/rules.ts` and `docs/ARCHITECTURE.md`.
- `docs/PLAN.md` is excluded from Prettier on purpose; do not reformat the owner's plan.
- Two hooks inform and neither blocks: `post-edit-check` lints the file you edited; `stop-verify` sends you back when
  typecheck, lint or the related tests that need no database fail. The integration and end-to-end tests run in CI.
