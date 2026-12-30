// `factory risk-files --base <ref>` (spec 095): the files a reviewer must rule on, one per line, nothing else.
import { describe, expect, it } from "vitest";
import { cli, commit, makeRepo } from "./helpers.mjs";

const lines = (n, mark = "") => `${Array.from({ length: n }, (_, i) => `line ${i}${mark}`).join("\n")}\n`;
const listed = (r) => r.stdout.split("\n").filter(Boolean);

/** A base with a migration, a test, a route and an auth file; branch `pr` is checked out. */
function repo() {
  return makeRepo({
    "app/src/server/db/migrations/0001.sql": lines(5),
    "app/src/server/auth/session.ts": lines(5),
    "app/src/server/webhooks/hook.ts": lines(5),
    "app/src/routes/page.ts": lines(5),
    "app/src/thing.test.ts": lines(10),
  });
}

describe("risk-files", () => {
  // @ac 095/AC-007
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("prints the migration and the existing test, and neither the new test nor the route", () => {
    const root = repo();
    commit(root, {
      "app/src/server/db/migrations/0001.sql": lines(5, " changed"),
      "app/src/thing.test.ts": lines(9),
      "app/src/new.test.ts": lines(3),
      "app/src/routes/page.ts": lines(5, " changed"),
    });
    const r = cli(root, ["risk-files", "--base", "main"]);
    expect(r.code).toBe(0);
    expect(listed(r)).toEqual(["app/src/server/db/migrations/0001.sql", "app/src/thing.test.ts"]);
    expect(r.stdout).toBe("app/src/server/db/migrations/0001.sql\napp/src/thing.test.ts\n");
  });

  // @guard risk-files/guarded-path
  it("prints a changed file under auth, under webhooks and a new migration", () => {
    const root = repo();
    commit(root, {
      "app/src/server/auth/session.ts": lines(6),
      "app/src/server/webhooks/hook.ts": lines(5, "!"),
      "app/src/server/db/migrations/0002.sql": lines(2),
    });
    expect(listed(cli(root, ["risk-files", "--base", "main"]))).toEqual([
      "app/src/server/auth/session.ts",
      "app/src/server/db/migrations/0002.sql",
      "app/src/server/webhooks/hook.ts",
    ]);
  });

  // @ac 095/AC-007
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  // @guard risk-files/guarded-path
  it("prints a changed file of the pinned contract and the relay's configuration, and no other file of those packages", () => {
    const root = repo();
    commit(root, {
      "packages/host-contract/pinned/surface-host.v1.ts": lines(3),
      "packages/host-contract/src/index.ts": lines(3),
      "packages/relay/wrangler.toml": lines(3),
      "packages/relay/src/index.ts": lines(3),
    });
    expect(listed(cli(root, ["risk-files", "--base", "main"]))).toEqual([
      "packages/host-contract/pinned/surface-host.v1.ts",
      "packages/relay/wrangler.toml",
    ]);
  });

  // @guard risk-files/test-lost-line
  it("prints an existing test that lost or changed a line, or was deleted, and not one that only gained lines", () => {
    const root = repo();
    commit(root, {
      "app/src/a.test.ts": lines(4),
      "app/src/b.test.ts": lines(4),
      "app/src/c.test.ts": lines(4),
    });
    const base = commit(root, {}, "mark");
    commit(root, {
      "app/src/a.test.ts": lines(8), // only added lines
      "app/src/b.test.ts": lines(4, "!"), // changed lines
      "app/src/c.test.ts": null, // deleted
    });
    const r = cli(root, ["risk-files", "--base", base]);
    expect(listed(r)).toEqual(["app/src/b.test.ts", "app/src/c.test.ts"]);
  });

  // @guard risk-files/test-lost-line
  it("prints a test renamed to a name no test runner collects, and not one renamed to another test name", () => {
    const root = repo();
    commit(root, { "app/src/x.test.ts": lines(10, "x"), "app/src/y.test.ts": lines(10, "y") });
    const base = commit(root, {}, "mark");
    commit(root, {
      "app/src/x.test.ts": null,
      "app/src/x.ts": lines(10, "x"),
      "app/src/y.test.ts": null,
      "app/src/z.test.ts": lines(10, "y"),
    });
    expect(listed(cli(root, ["risk-files", "--base", base]))).toEqual(["app/src/x.test.ts"]);
  });

  // @ac 095/AC-007
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("prints nothing, and exits 0, when nothing needs a ruling; a missing --base is refused", () => {
    const root = repo();
    commit(root, { "app/src/routes/page.ts": lines(5, " changed"), "app/src/new.test.ts": lines(2) });
    const none = cli(root, ["risk-files", "--base", "main"]);
    expect([none.code, none.stdout]).toEqual([0, ""]);
    expect(cli(root, ["risk-files"]).code).toBe(1);
  });
});
