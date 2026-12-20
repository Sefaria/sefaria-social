// Acceptance tests for spec 092 (a finished build is merged into dev; a person promotes dev to main).
// CLI only, so they load on the merge base and fail there on an assertion, not on a missing import.
import { describe, expect, it } from "vitest";
import { REPO, cli, makeRepo, write } from "./helpers.mjs";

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

/** `landable` on a pull request into `base`, in a fixture whose branches file is `branches`. Refusal happens before git. */
function landableInto(base, branches) {
  const root = makeRepo({ [BRANCHES]: branches });
  const facts = { number: 7, base_ref: base, head_ref: "b/900-fixture", head_sha: "a".repeat(40), result: "success" };
  write(root, { ".factory/facts.json": facts });
  const r = cli(root, ["landable", "--pr", "7", "--facts", ".factory/facts.json"]);
  return { code: r.code, lines: r.out.trim().split("\n") };
}

describe("spec 092: the branch names come from one file", () => {
  // @ac 092/AC-001
  it("refuses a pull request into the default branch the file names, and names that branch", () => {
    const r = landableInto("trunk", { default: "trunk", landing: "dev" });
    expect([r.code, r.lines[0], r.lines.at(-1)]).toEqual([
      1,
      "landable: no (refused)",
      "  x the base is trunk: a human merges to trunk, never the agent; open the pull request and stop",
    ]);
  });

  // @ac 092/AC-001
  it("does not treat main as the default branch when the file names another", () => {
    const r = landableInto("main", { default: "trunk", landing: "dev" });
    expect([r.code, r.lines[0]]).toEqual([1, "landable: no"]);
  });

  // @ac 092/AC-001
  it("stops a command with the file's name when the file is malformed", () => {
    const r = landableInto("main", { default: "main" });
    expect([r.code, r.lines.slice(0, 2)]).toEqual([
      1,
      ["landable: FAIL", `  x ${BRANCHES} is malformed: (top level) must have required property 'landing'`],
    ]);
  });

  // @ac 092/AC-001
  it("gate's default base is origin/ and the default branch the file names", () => {
    const root = makeRepo({ [BRANCHES]: { default: "trunk", landing: "dev" } });
    const r = cli(root, ["gate"]);
    expect([r.code, r.out.includes("git ref 'origin/trunk' does not exist")]).toEqual([1, true]);
  });

  // @ac 092/AC-001
  it("prove-red's default base is origin/ and the default branch the file names", () => {
    const root = makeRepo({ [BRANCHES]: { default: "trunk", landing: "dev" } });
    const r = cli(root, ["prove-red"]);
    expect([r.code, r.out.includes("origin/trunk")]).toEqual([1, true]);
  });
});

describe("spec 092: doctor checks the branches file and that CI runs on the landing branch", () => {
  // @ac 092/AC-001
  it("passes doctor on this repository, with the landing-branch check among the checks that pass", () => {
    const r = cli(REPO, ["doctor", "--skip-tests"]);
    expect([r.code, r.stderr, r.stdout.includes("  ok landing-branch\n")]).toEqual([0, "", true]);
  });

  // @ac 092/AC-001
  it("passes the check when the file is well formed and CI runs on pushes to both branches", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "dev" }, [CI]: ciPushingTo(["main", "dev"]) });
    expect(r.lines).toEqual(["  ok landing-branch"]);
  });

  // @ac 092/AC-001
  it("fails doctor and names the landing branch and ci.yml when CI runs on pushes to main only", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "dev" }, [CI]: ciPushingTo(["main"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${CI} does not run on pushes to the landing branch 'dev' (on.push.branches: main)`],
    ]);
  });

  // @ac 092/AC-001
  it("fails doctor and names the file when it has no landing entry", () => {
    const r = landingLines({ [BRANCHES]: { default: "main" }, [CI]: ciPushingTo(["main", "dev"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${BRANCHES} is malformed: (top level) must have required property 'landing'`],
    ]);
  });

  // @ac 092/AC-001
  it("fails doctor and names the file when it is missing", () => {
    const r = landingLines({ [CI]: ciPushingTo(["main", "dev"]) });
    expect([r.code, r.lines]).toEqual([1, [`  x [landing-branch] ${BRANCHES} is missing`]]);
  });

  // @ac 092/AC-001
  it("fails doctor when the file names one branch as both the default and the landing branch", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "main" }, [CI]: ciPushingTo(["main"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${BRANCHES} is malformed: the default and the landing branch are both 'main'; they must differ`],
    ]);
  });
});
