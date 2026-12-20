// The two branch names the factory works with (spec 092), read from one file, factory/branches.json:
//   default   the branch only a person merges to (main); `factory landable` refuses any pull request into it
//   landing   the branch finished builds merge into (dev)
// Nothing else in the factory names either branch as a literal. Doctor's `landing-branch` check fails when the file is
// missing or malformed, or when CI does not run on pushes to both branches.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FactoryError, readJson } from "./repo.mjs";
import { schemaProblems } from "./spec.mjs";

/** The branches file, repo-relative. */
export const BRANCHES_FILE = "factory/branches.json";
const FIX = `Write ${BRANCHES_FILE} as { "default": "main", "landing": "dev" } (two different branch names).`;
/** The checkout this factory's code runs from. */
const FACTORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * The branch names in `root`'s factory/branches.json: { default, landing }. Throws a FactoryError naming the file when it is
 * missing, not JSON, not the schema's shape, or names one branch twice.
 * @param {string} root
 * @returns {{ default: string, landing: string }}
 */
export function loadBranches(root) {
  const data = readJson(root, BRANCHES_FILE, null);
  if (data === null) throw new FactoryError(`${BRANCHES_FILE} is missing`, FIX);
  const problems = schemaProblems("branches", data);
  if (problems.length) throw new FactoryError(`${BRANCHES_FILE} is malformed: ${problems.join("; ")}`, FIX);
  if (data.default === data.landing)
    throw new FactoryError(
      `${BRANCHES_FILE} is malformed: the default and the landing branch are both '${data.default}'; they must differ`,
      FIX,
    );
  return { default: data.default, landing: data.landing };
}

/**
 * The branch names a command uses for the repository at `root`: its own file when it has one (a malformed one throws), else
 * the file of the checkout this factory runs from. The two are the same checkout except when `--root` names another
 * repository, such as a test's fixture, that has no file of its own. Doctor reads `root`'s file only (loadBranches).
 */
export function branchesFor(root) {
  return existsSync(path.join(root, BRANCHES_FILE)) ? loadBranches(root) : loadBranches(FACTORY_ROOT);
}

/** The default branch, e.g. main: a pull request into it is a person's to merge, never the agent's. */
export const defaultBranch = (root) => branchesFor(root).default;
/** The default branch as origin has it, e.g. origin/main: the default `--base` of gate and prove-red, where owners are read. */
export const defaultRef = (root) => `origin/${defaultBranch(root)}`;
/** The landing branch, e.g. dev: where a finished build's pull request merges. */
export const landingBranch = (root) => branchesFor(root).landing;
