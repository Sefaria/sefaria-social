// Doctor rules on workflows: hygiene, and every job counted by `result`.
// Each check has a fixture that breaks it (tagged @guard doctor/<check>), and the real repository passes.
import { cpSync, mkdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, makeRepo, read, write } from "./helpers.mjs";
import { checkResultNeeds, checkWorkflows } from "../doctor.mjs";

function copyOfRepo() {
  const root = makeRepo();
  mkdirSync(path.join(root, ".github"), { recursive: true });
  cpSync(path.join(REPO, ".github"), path.join(root, ".github"), { recursive: true });
  return root;
}

const edit = (root, rel, from, to) => {
  const text = read(root, rel);
  expect(text).toContain(from);
  write(root, { [rel]: text.replace(from, to) });
};

describe("doctor: workflows", () => {
  it("the real repository passes these checks", () => {
    expect([...checkWorkflows(REPO), ...checkResultNeeds(REPO)]).toEqual([]);
  });

  // @guard doctor/workflows
  it("fails a job with no time limit, an unknown need or an unpinned third-party action", () => {
    const root = copyOfRepo();
    write(root, {
      ".github/workflows/rogue.yml": [
        "name: rogue",
        "on: push",
        "permissions:",
        "  contents: read",
        "jobs:",
        "  a:",
        "    runs-on: ubuntu-latest",
        "    needs: ghost",
        "    steps:",
        "      - uses: someone/action@v1",
        "",
      ].join("\n"),
    });
    expect(checkWorkflows(root)).toEqual([
      ".github/workflows/rogue.yml job 'a' has no timeout-minutes",
      ".github/workflows/rogue.yml job 'a' needs 'ghost', which is not a job here",
      ".github/workflows/rogue.yml job 'a' uses someone/action@v1; pin third-party actions to a full commit SHA",
    ]);
  });

  // @guard doctor/result-needs
  it("catches a job that is not in result.needs, one that runs after result included", () => {
    const root = copyOfRepo();
    expect(checkResultNeeds(root)).toEqual([]);
    edit(
      root,
      ".github/workflows/ci.yml",
      "jobs:\n",
      "jobs:\n  after:\n    needs: [result]\n    runs-on: ubuntu-latest\n    timeout-minutes: 1\n    steps:\n      - run: echo\n",
    );
    expect(checkResultNeeds(root)).toEqual(["ci.yml job 'after' is not in result.needs, so its failure would not block a merge"]);
  });
});
