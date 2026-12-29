// `factory check NNN [--built]` (spec 095): criteria have scenarios; with --built, tagged tests and built features.
import { describe, expect, it } from "vitest";
import { BUILT_FEATURE, cli, commit, makeRepo, specFiles } from "./helpers.mjs";

const ONE_SCENARIO = "Feature: Hello\n\n  @AC-001\n  Scenario: AC-001 says hello\n    Given a page\n    Then it says hello\n";
const TWO_ACS = { acs: ["AC-001", "AC-002"], feature: ONE_SCENARIO };
const TAGGED_TEST = (...ids) => ({
  "app/src/hello.test.ts": `${ids.map((i) => `// @ac 900/${i}`).join("\n")}\n// @feature HOST-001 Hello feature\nexport {};\n`,
});
const atlas = (...features) => ({ $comment: "atlas", features });
const SPEC = (o = {}) => specFiles("900", { slug: "fixture", ...o });

/** The `check 900` of a fixture whose spec.md or acceptance.feature is changed. */
const checkOf = (o, change = (files) => files) => cli(makeRepo(change(SPEC(o))), ["check", "900"]);
const SPEC_MD = "specs/900-fixture/spec.md";
const FEATURE_FILE = "specs/900-fixture/acceptance.feature";

describe("check: a spec or feature file that does not hold together", () => {
  // @guard check/spec
  it("names a frontmatter value outside the schema and a missing required section", () => {
    const r = checkOf({ risk: "medium" }, (files) => ({
      ...files,
      [SPEC_MD]: files[SPEC_MD].replace("## Out of scope\nNothing.\n", ""),
    }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(
      `x [spec] ${SPEC_MD} frontmatter /risk must be equal to one of the allowed values (allowed: normal, high)`,
    );
    expect(r.out).toContain(`x [spec] ${SPEC_MD} has no '## Out of scope' section`);
  });

  // @guard check/spec
  it("names a criterion listed twice", () => {
    const r = checkOf({ acs: ["AC-001", "AC-001"], feature: ONE_SCENARIO });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`x [spec] ${SPEC_MD} lists AC-001 twice`);
  });

  // @guard check/spec
  it("names an id that does not match the spec's folder", () => {
    const r = checkOf({}, (files) => ({ ...files, [SPEC_MD]: files[SPEC_MD].replace("id: 900", "id: 901") }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(`x [spec] ${SPEC_MD} says id '901' but its folder is specs/900-fixture`);
  });

  // @guard check/scenario
  it("names a scenario tagged with a criterion the spec does not list", () => {
    const r = checkOf({ feature: ONE_SCENARIO.replace("@AC-001", "@AC-001 @AC-009") });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`x [scenario] ${FEATURE_FILE}:4 is tagged @AC-009, but spec.md has no AC-009`);
  });

  // @guard check/scenario
  it("names a feature file with no 'Feature:' line", () => {
    const r = checkOf({ feature: ONE_SCENARIO.replace("Feature: Hello\n\n", "") });
    expect(r.code).toBe(1);
    expect(r.out).toContain(`x [scenario] ${FEATURE_FILE} has no 'Feature:' line`);
  });
});

describe("check: a criterion with no scenario", () => {
  // @ac 095/AC-006
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  // @guard check/scenario
  it("fails and names the criterion that no scenario is tagged with", () => {
    const root = makeRepo(SPEC(TWO_ACS));
    const r = cli(root, ["check", "900"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("AC-002");
    expect(r.out).not.toContain("AC-001 has no");
  });

  // @ac 095/AC-006
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("passes when every criterion has a scenario, and does not ask for tests without --built", () => {
    const root = makeRepo(SPEC());
    const r = cli(root, ["check", "900"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("PASS");
  });
});

describe("check: a spec that is itself broken", () => {
  // @guard check/spec
  it("fails on a spec that lists no criterion, instead of passing for lack of any to check", () => {
    const text = "---\nid: 900\ntitle: Hello feature\nstatus: proposed\nfeatures: [HOST-001]\nowner: x\nrisk: normal\n---\n";
    const spec = `${text}## Problem\nA.\n\n## Acceptance criteria\nNothing yet.\n\n## Out of scope\nN.\n\n## Notes for the planner\nN.\n`;
    const r = cli(makeRepo(SPEC({ spec })), ["check", "900"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("lists no acceptance criteria");
  });
});

describe("check --built: what a finished build still lacks", () => {
  // @ac 095/AC-006
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  // @guard check/test-tag
  it("names a criterion that no test is tagged with", () => {
    const root = makeRepo({
      ...SPEC({ acs: ["AC-001", "AC-002"], feature: ONE_SCENARIO.replace("@AC-001", "@AC-001 @AC-002") }),
      ...TAGGED_TEST("AC-001"),
      "docs/features/features.json": atlas(BUILT_FEATURE("HOST-001", ["app/src/hello.test.ts"], "900")),
    });
    const r = cli(root, ["check", "900", "--built"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("AC-002 has no test");
    expect(r.out).not.toContain("AC-001 has no test");
  });

  // @ac 095/AC-006
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  // @guard check/feature-built
  it("names a feature that is not built in the atlas, and one that has no tagged test", () => {
    const planned = { ...BUILT_FEATURE("HOST-001", ["app/src/hello.test.ts"], "900"), status: "planned" };
    const root = makeRepo({
      ...SPEC(),
      ...TAGGED_TEST("AC-001"),
      "docs/features/features.json": atlas(planned),
    });
    const notBuilt = cli(root, ["check", "900", "--built"]);
    expect(notBuilt.code).toBe(1);
    expect(notBuilt.out).toContain("HOST-001");
    expect(notBuilt.out).toContain("not built");
    // The criterion itself is covered, so only the feature is named.
    expect(notBuilt.out).not.toContain("AC-001 has no");

    commit(root, {
      "docs/features/features.json": atlas(BUILT_FEATURE("HOST-001", [], "900")),
      "app/src/hello.test.ts": "// @ac 900/AC-001\nexport {};\n",
    });
    const noTest = cli(root, ["check", "900", "--built"]);
    expect(noTest.code).toBe(1);
    expect(noTest.out).toContain("HOST-001 has no test tagged");
  });

  // @ac 095/AC-006
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("passes when every criterion has a tagged test and the feature is built and tested", () => {
    const root = makeRepo({
      ...SPEC(),
      ...TAGGED_TEST("AC-001"),
      "docs/features/features.json": atlas(BUILT_FEATURE("HOST-001", ["app/src/hello.test.ts"], "900")),
    });
    const r = cli(root, ["check", "900", "--built"]);
    expect(r.out).toContain("PASS");
    expect(r.code).toBe(0);
  });
});
