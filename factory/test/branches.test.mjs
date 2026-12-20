// factory/lib/branches.mjs: the default and landing branch names, read from factory/branches.json (spec 092).
import { describe, expect, it } from "vitest";
import { REPO, makeRepo } from "./helpers.mjs";
import { BRANCHES_FILE, branchesFor, defaultBranch, defaultRef, landingBranch, loadBranches } from "../lib/branches.mjs";
import { FactoryError } from "../lib/repo.mjs";

/** The FactoryError loadBranches throws on a fixture whose branches file is `body` (null: no file), as [message, fix]. */
function refusal(body) {
  const root = makeRepo({ [BRANCHES_FILE]: body });
  try {
    loadBranches(root);
  } catch (e) {
    return [e instanceof FactoryError, e.message, e.fix];
  }
  return [false, "loadBranches did not throw", undefined];
}
const FIX = `Write ${BRANCHES_FILE} as { "default": "main", "landing": "dev" } (two different branch names).`;

describe("loadBranches", () => {
  it("reads the repository's own file: main is the default branch and dev the landing branch", () => {
    expect(loadBranches(REPO)).toEqual({ default: "main", landing: "dev" });
  });

  it("reads another name for each branch from a fixture's file", () => {
    const root = makeRepo({ [BRANCHES_FILE]: { default: "trunk", landing: "next" } });
    expect([loadBranches(root), defaultBranch(root), defaultRef(root), landingBranch(root)]).toEqual([
      { default: "trunk", landing: "next" },
      "trunk",
      "origin/trunk",
      "next",
    ]);
  });

  it("throws, naming the file, when the file is missing", () => {
    expect(refusal(null)).toEqual([true, `${BRANCHES_FILE} is missing`, FIX]);
  });

  it("throws, naming the file, when it has no landing entry", () => {
    expect(refusal({ default: "main" })).toEqual([
      true,
      `${BRANCHES_FILE} is malformed: (top level) must have required property 'landing'`,
      FIX,
    ]);
  });

  it("throws, naming the file, when it has an entry the schema does not know", () => {
    expect(refusal({ default: "main", landing: "dev", release: "prod" })[1]).toBe(
      `${BRANCHES_FILE} is malformed: (top level) must NOT have additional properties 'release'`,
    );
  });

  it("throws when the two names are the same branch", () => {
    expect(refusal({ default: "main", landing: "main" })).toEqual([
      true,
      `${BRANCHES_FILE} is malformed: the default and the landing branch are both 'main'; they must differ`,
      FIX,
    ]);
  });

  it("refuses names that are not plain branch names", () => {
    const bad = [
      "origin/main",
      "refs/heads/main",
      "",
      "has space",
      "a..b",
      "-x",
      "dev/",
      "x.lock",
      "dev//next",
      "dev/.",
      "dev/.hidden",
      "dev.lock/next",
      "dev.",
      "HEAD",
    ].map((name) => refusal({ default: name, landing: "dev" })[1].startsWith(`${BRANCHES_FILE} is malformed: /default `));
    expect(bad).toEqual(Array(14).fill(true));
  });

  it("accepts names git accepts as branches, with slashes, dots and dashes", () => {
    const root = makeRepo({ [BRANCHES_FILE]: { default: "release/v1.2", landing: "team-a/dev_next" } });
    expect(loadBranches(root)).toEqual({ default: "release/v1.2", landing: "team-a/dev_next" });
  });

  it("throws, naming the file, when it is not JSON", () => {
    expect(refusal("{ default: main").slice(0, 2)).toEqual([
      true,
      expect.stringMatching(new RegExp(`^${BRANCHES_FILE.replace(".", "\\.")} is not valid JSON: `)),
    ]);
  });
});

describe("branchesFor", () => {
  it("reads the repository's own file when it has one", () => {
    const root = makeRepo({ [BRANCHES_FILE]: { default: "trunk", landing: "next" } });
    expect(branchesFor(root)).toEqual({ default: "trunk", landing: "next" });
  });

  it("reads the factory's own file when the repository at --root has none", () => {
    expect(branchesFor(makeRepo())).toEqual(loadBranches(REPO));
  });

  it("throws on the repository's own malformed file rather than reading the factory's", () => {
    const root = makeRepo({ [BRANCHES_FILE]: { default: "main" } });
    expect(() => branchesFor(root)).toThrow(`${BRANCHES_FILE} is malformed`);
  });
});
