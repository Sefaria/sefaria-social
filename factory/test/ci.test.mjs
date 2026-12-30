// Acceptance tests for spec 095: CI is one workflow and seven jobs. They read the workflow files from disk and run the
// `result` job's own script, so they fail on the base on an assertion.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { REPO } from "./helpers.mjs";

const FILTERED = ["unit", "integration", "build", "container", "contract", "e2e-harness"];
const COUNTED = ["static", ...FILTERED];
const CI = readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8");
const JOBS = YAML.parse(CI).jobs;

/** Run the `result` job's script as Actions would, with each `needs.*` expression replaced by the value given. */
function result(results, code = "true") {
  const step = JOBS.result.steps.find((s) => s.run);
  const env = Object.fromEntries(
    Object.entries(step.env).map(([key, expr]) => {
      const [, job, field] = String(expr).match(/needs\.([\w-]+)\.(result|outputs\.code)/) ?? [];
      const value = field === "outputs.code" ? code : (results[job] ?? "success");
      return [key, job ? value : "pull_request"];
    }),
  );
  return spawnSync("bash", ["-e", "-c", step.run], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" }).status;
}

describe("spec 095: CI is the tests and nothing else", () => {
  // @ac 095/AC-003
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("result depends on those seven only, and fails when one fails, is cancelled or is skipped but for docs only", () => {
    expect([...JOBS.result.needs].sort()).toEqual([...COUNTED].sort());
    expect(Object.keys(JOBS).sort()).toEqual([...COUNTED, "result"].sort());
    expect(JOBS.result.if).toBe("always()");
    const skipped = Object.fromEntries(FILTERED.map((j) => [j, "skipped"]));
    expect([result({}), result(skipped, "false")]).toEqual([0, 0]);
    const bad = COUNTED.flatMap((j) => [result({ [j]: "failure" }), result({ [j]: "cancelled" }), result({ [j]: "skipped" })]);
    expect(bad).toEqual(bad.map(() => 1));
    expect([result({ static: "skipped" }, "false"), result(skipped, "")]).toEqual([1, 1]);
  });

  // @ac 095/AC-003
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("nothing in .github writes to the factory-data branch or may write to the repository", () => {
    const text = readdirSync(path.join(REPO, ".github"), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => readFileSync(path.join(e.parentPath, e.name), "utf8"))
      .join("\n");
    expect(text).not.toContain("factory-data");
    expect(text).not.toContain("factory/metrics.mjs");
    expect(text).not.toContain("contents: write");
    expect(existsSync(path.join(REPO, ".github/actions/metrics/action.yml"))).toBe(false);
  });

  // @ac 095/AC-004
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("ci.yml is the only workflow, beside the product's release, deploy and reader workflows", () => {
    expect(readdirSync(path.join(REPO, ".github/workflows")).sort()).toEqual([
      "ci.yml",
      "deploy.yml",
      "e2e-reader.yml",
      "release.yml",
    ]);
  });
});
