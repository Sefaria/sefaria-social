// Acceptance tests for spec 092 (a finished build is merged into dev; a person promotes dev to main).
// CLI only, so they load on the merge base and fail there on an assertion, not on a missing import.
import { describe, expect, it } from "vitest";
import { REPO, cli, commit, git, makeRepo, write } from "./helpers.mjs";

/**
 * A repository whose origin/main is at the base and whose origin/dev holds the commits `onDev` (each a message with
 * trailers), with CI's `result` on dev's head as `result`. `mainAhead`: main gets a commit dev does not contain.
 */
function promotionOf({ onDev, result = "success", mainAhead = false }) {
  const root = makeRepo();
  git(root, "checkout", "-q", "-b", "dev", "main");
  onDev.forEach((message, k) => commit(root, { [`app/src/dev${k}.ts`]: `export const dev${k} = ${k};\n` }, message));
  if (mainAhead) {
    git(root, "checkout", "-q", "main");
    commit(root, { "app/src/hotfix.ts": "export const hotfix = 1;\n" }, "fix: on main only");
  }
  git(root, "update-ref", "refs/remotes/origin/main", "main");
  git(root, "update-ref", "refs/remotes/origin/dev", "dev");
  const head = git(root, "rev-parse", "dev").trim();
  const main = git(root, "rev-parse", "main").trim();
  write(root, { ".factory/facts.json": { branch: "dev", head_sha: head, result } });
  const r = cli(root, ["promotion", "--facts", ".factory/facts.json"]);
  return { code: r.code, lines: r.out.split("\n").filter(Boolean), head, main };
}

describe("spec 092: factory promotion says what dev would carry to main", () => {
  // @ac 092/AC-007
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("prints specs 123 and 124 with their tasks and exits zero when result passed and dev contains main", () => {
    const r = promotionOf({
      onDev: ["build 123 T-001\n\nSpec: 123\nTask: 123/T-001", "build 124 T-001\n\nSpec: 124\nTask: T-001"],
    });
    expect([r.code, r.lines.filter((l) => l.startsWith("promotion") || l.startsWith("  spec "))]).toEqual([
      0,
      ["promotion: ready (dev to main)", "  spec 123: T-001", "  spec 124: T-001"],
    ]);
  });

  // @ac 092/AC-007
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("says main has a commit dev does not contain, with what to do, and exits non-zero", () => {
    const r = promotionOf({ onDev: ["build 123 T-001\n\nSpec: 123\nTask: 123/T-001"], mainAhead: true });
    expect([r.code, r.lines[0], r.lines.filter((l) => l.startsWith("  x "))]).toEqual([
      1,
      "promotion: not ready (dev to main)",
      [
        `  x dev does not contain main's head ${r.main.slice(0, 7)}: merge main into dev (the build skill does it at the start of the next build), then run promotion again`,
      ],
    ]);
  });

  // @ac 092/AC-007
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("says result did not pass on dev's head and exits non-zero", () => {
    const r = promotionOf({ onDev: ["build 123 T-001\n\nSpec: 123\nTask: 123/T-001"], result: "failure" });
    expect([r.code, r.lines.filter((l) => l.startsWith("  x "))]).toEqual([
      1,
      [
        `  x result did not pass on dev's head ${r.head.slice(0, 7)} ('failure'): fix dev until CI's result passes on its head, then run promotion again`,
      ],
    ]);
  });
});

const BRANCHES = "factory/branches.json";
const CI = ".github/workflows/ci.yml";

/** A ci.yml that runs on pull requests and on pushes to `branches`. */
const ciPushingTo = (branches) =>
  [
    "name: ci",
    "on:",
    "  pull_request:",
    "  push:",
    `    branches: [${branches.join(", ")}]`,
    "permissions:",
    "  contents: read",
    "jobs:",
    "  result:",
    "    name: result",
    "    runs-on: ubuntu-latest",
    "    timeout-minutes: 5",
    "    steps:",
    "      - run: echo ok",
    "",
  ].join("\n");

/** Doctor's lines for the landing-branch check, and its exit code, on a fixture with the given files. */
function landingLines(files) {
  const root = makeRepo(files);
  const r = cli(root, ["doctor", "--skip-tests"]);
  return { code: r.code, lines: r.out.split("\n").filter((l) => /^ {2}(ok |x \[)landing-branch\b/.test(l)) };
}

describe("spec 092: the branch names come from one file", () => {
  // @ac 092/AC-001
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("prove-red's default base is origin/ and the default branch the file names", () => {
    const root = makeRepo({ [BRANCHES]: { default: "trunk", landing: "dev" } });
    const r = cli(root, ["prove-red"]);
    expect([r.code, r.out.includes("origin/trunk")]).toEqual([1, true]);
  });
});

describe("spec 092: doctor checks the branches file and that CI runs on the landing branch", () => {
  // @ac 092/AC-001
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("passes doctor on this repository, with the landing-branch check among the checks that pass", () => {
    const r = cli(REPO, ["doctor", "--skip-tests"]);
    expect([r.code, r.stderr, r.stdout.includes("  ok landing-branch\n")]).toEqual([0, "", true]);
  });

  // @ac 092/AC-001
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("passes the check when the file is well formed and CI runs on pushes to both branches", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "dev" }, [CI]: ciPushingTo(["main", "dev"]) });
    expect(r.lines).toEqual(["  ok landing-branch"]);
  });

  // @ac 092/AC-001
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("fails doctor and names the landing branch and ci.yml when CI runs on pushes to main only", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "dev" }, [CI]: ciPushingTo(["main"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${CI} does not run on pushes to the landing branch 'dev' (on.push.branches: main)`],
    ]);
  });

  // @ac 092/AC-001
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("fails doctor and names the file when it has no landing entry", () => {
    const r = landingLines({ [BRANCHES]: { default: "main" }, [CI]: ciPushingTo(["main", "dev"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${BRANCHES} is malformed: (top level) must have required property 'landing'`],
    ]);
  });

  // @ac 092/AC-001
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("fails doctor and names the file when it is missing", () => {
    const r = landingLines({ [CI]: ciPushingTo(["main", "dev"]) });
    expect([r.code, r.lines]).toEqual([1, [`  x [landing-branch] ${BRANCHES} is missing`]]);
  });

  // @ac 092/AC-001
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("fails doctor when the file names one branch as both the default and the landing branch", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "main" }, [CI]: ciPushingTo(["main"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${BRANCHES} is malformed: the default and the landing branch are both 'main'; they must differ`],
    ]);
  });
});
