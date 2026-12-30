// `npm run factory -- check NNN [--built]`: does the spec hold together (spec 095)?
// Without --built: every criterion of the spec has a scenario in acceptance.feature tagged with it, the file has a
// 'Feature:' line, and no scenario is tagged with a criterion the spec does not list.
// With --built: also every criterion has a test tagged `@ac NNN/AC-xxx`, and every feature the spec lists is `built` (or
// `verified`) in the atlas and has a test tagged `@feature`. Reads files; writes nothing.
import { scanFeatureTags } from "./atlas.mjs";
import { FactoryError, readText, walk } from "./lib/repo.mjs";
import { isTestFile } from "./lib/paths.mjs";
import { loadFeatures, loadSpec } from "./lib/spec.mjs";

/** Rule ids; each has a negative test tagged `@guard check/<id>` (doctor checks). */
export const RULES = ["spec", "scenario", "test-tag", "feature-built"];

const AC_TAG = /^\s*(?:\/\/|\*|\/\*)\s*@ac\s+(\d{3}\/AC-\d{3}(?:[\s,]+\d{3}\/AC-\d{3})*)/;

/** Every `@ac NNN/AC-xxx` tag in the repo's test files, as a Set of "NNN/AC-xxx". */
function scanAcTags(root) {
  const found = new Set();
  for (const file of walk(root).filter(isTestFile))
    for (const line of (readText(root, file) ?? "").split("\n")) {
      const m = line.match(AC_TAG);
      if (m) for (const id of m[1].split(/[\s,]+/)) found.add(id);
    }
  return found;
}

/** The problems of spec `id`: { spec, problems: [{ rule, message }] }. */
export function checkSpec(root, id, { built = false } = {}) {
  const problems = [];
  const add = (rule, message) => problems.push({ rule, message });
  const spec = loadSpec(root, id);
  for (const p of spec.problems) add("spec", p);
  for (const ac of spec.acs)
    if (!spec.feature.scenarios.some((s) => s.acs.includes(ac.id)))
      add("scenario", `${ac.id} has no scenario in ${spec.featureRel} (tag one with @${ac.id})`);
  if (!spec.feature.sawFeature) add("scenario", `${spec.featureRel} has no 'Feature:' line`);
  for (const s of spec.feature.scenarios)
    for (const tag of s.acs)
      if (!spec.acs.some((ac) => ac.id === tag))
        add("scenario", `${spec.featureRel}:${s.line} is tagged @${tag}, but spec.md has no ${tag}`);
  if (!built) return { spec, problems };

  const tagged = scanAcTags(root);
  for (const ac of spec.acs)
    if (!tagged.has(`${spec.id}/${ac.id}`)) add("test-tag", `${ac.id} has no test tagged '@ac ${spec.id}/${ac.id}'`);
  const loaded = loadFeatures(root);
  for (const p of loaded.problems) add("spec", p);
  const atlas = Array.isArray(loaded.data.features) ? loaded.data.features : [];
  const featureTags = scanFeatureTags(root);
  for (const fid of spec.frontmatter.features ?? []) {
    const f = atlas.find((x) => x.id === fid);
    if (!f) add("feature-built", `${fid} is not in docs/features/features.json`);
    else if (!["built", "verified"].includes(f.status)) add("feature-built", `${fid} is '${f.status}' in the atlas, not built`);
    else if (!featureTags.some((t) => t.id === fid)) add("feature-built", `${fid} has no test tagged '@feature ${fid}'`);
  }
  return { spec, problems };
}

export function runCheck(root, args, out) {
  const id = args.find((a) => !a.startsWith("--"));
  if (!id) throw new FactoryError("check needs a spec id", "npm run factory -- check NNN [--built]");
  const built = args.includes("--built");
  const { spec, problems } = checkSpec(root, id, { built });
  if (problems.length) {
    out.err(`check ${spec.id}: FAIL (${problems.length} problem${problems.length > 1 ? "s" : ""})`);
    for (const p of problems) out.err(`  x [${p.rule}] ${p.message}`);
    return 1;
  }
  out.log(`check ${spec.id}: PASS (${spec.acs.length} criteria${built ? ", built" : ""})`);
  return 0;
}
