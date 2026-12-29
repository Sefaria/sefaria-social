# QA environment, seeds and personas

What starts Social with known people and rooms: for the integration tests, the demo (`docs/runbooks/demo.md`) and a person or
agent who checks a change by hand. The agent QA lane that also used it was removed by spec 095.

## Environment contract (root `package.json` scripts)

| Script       | Started by     | Must                                                                                                 | Arrives with |
| ------------ | -------------- | ---------------------------------------------------------------------------------------------------- | ------------ |
| `qa:server`  | `env.mjs up`   | serve the social server on `127.0.0.1:3200` with `SOCIAL_ENV=test-<anything>`; `GET /api/health` 200 | P2 / P3      |
| `qa:harness` | `env.mjs up`   | serve the harness on `127.0.0.1:3300`, loading the surface against the server above; `GET /` 200     | P1           |
| `qa:relay`   | `env.mjs up`   | run the relay locally (`wrangler dev`) on `127.0.0.1:8787`; `GET /health` 200                        | P3           |
| `qa:seed`    | you, the demo  | `npm run qa:seed -- <scenario>` or `-- --all`; see below                                             | P3           |
| `qa:reset`   | you, the tests | `npm run qa:reset`; see below                                                                        | P3           |

All of them read `DATABASE_URL` and `QA_PERSONA_SECRET` (a random value per run, never logged). The server's persona route is specified in `specs/082-test-personas/`.

## Seed and reset

- One file per scenario under `e2e/qa/seeds/<scenario>.json` (or `.ts`), naming the rows it creates by stable ids.
- Seeding twice creates nothing the second time (upsert by stable id); a test asserts it.
- Reset leaves zero rows in every table of the schema, checked against the schema itself (a new table is covered without
  editing the reset), and a test asserts that too.
- Scenario `empty` exists and seeds nothing. No personal data in seeds (the repo's fixtures rule).
