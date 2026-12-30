// `npm run factory -- risk-files --base <ref>`: the files a reviewer must rule on (spec 095). One path per line, nothing else:
// every changed file under the guarded paths, and every test file that exists on the base and lost or changed a line.
// A new test file, and a test file with only added lines, are not listed. Reads git; writes nothing.
import { FactoryError, changedFiles, mergeBase, resolveRef } from "./lib/repo.mjs";
import { matchAny } from "./lib/glob.mjs";
import { GUARDED, isTestFile } from "./lib/paths.mjs";

/** Rule ids; each has a negative test tagged `@guard risk-files/<id>` (doctor checks). */
export const RULES = ["guarded-path", "test-lost-line"];

/**
 * Is `f` (one of `changedFiles`) a test of the base that lost lines or no longer runs, being deleted or renamed out of the
 * test globs? `isTest` says which paths count as tests. `promotion` asks the same question.
 */
export function lostTest(f, isTest = isTestFile) {
  const gone = f.status === "D" || (f.status === "R" && !isTest(f.path));
  return isTest(f.oldPath ?? f.path) && f.status !== "A" && (gone || f.deleted > 0);
}

/** The risk files of the change from the merge base of `base` and `head` to `head`: sorted, unique repo paths. */
export function riskFiles(root, base, head = "HEAD") {
  const mb = mergeBase(root, resolveRef(root, base), resolveRef(root, head));
  const found = new Set();
  for (const f of changedFiles(root, mb, head)) {
    const was = f.oldPath ?? f.path;
    if (matchAny(GUARDED, f.path) || matchAny(GUARDED, was)) found.add(f.path);
    if (lostTest(f)) found.add(was);
  }
  return [...found].sort();
}

export function runRiskFiles(root, args, out) {
  const i = args.indexOf("--base");
  const base = i >= 0 ? args[i + 1] : undefined;
  if (!base || base.startsWith("--"))
    throw new FactoryError("risk-files needs --base <ref>", "npm run factory -- risk-files --base origin/dev");
  for (const p of riskFiles(root, base)) out.log(p);
  return 0;
}
