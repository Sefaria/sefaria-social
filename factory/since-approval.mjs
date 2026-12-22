// What changed since an owner approved a spec (spec 094). One approval lasts for the whole build: when the spec turns out
// wrong, the session changes it and goes on, and every change is recorded so the owner can read it at the end and undo it.
//   specChanges    the commits that changed spec.md or acceptance.feature since a commit, each a recorded change, or why not
//   approvalOf     the approval of a spec as it is now: of exactly this text, or of an earlier one plus recorded changes
//   unapprovedProtected   changed protected paths that no task of the approved plan names
//   testChanges    the test files that lost lines or were deleted since the approval, and by which task
// A recorded change is a commit of its own (spec.md and acceptance.feature, nothing else, so it can be reverted alone: the work
// order `compile` rewrites would conflict) with the trailer `Spec-Change: NNN <why>`, or a `git revert` of one. Reads git; writes nothing.
import YAML from "yaml";
import { approvalFromEvidence, planHashAt, specHashAt } from "./approval.mjs";
import { matchAny } from "./lib/glob.mjs";
import { isProtected, isTestFile } from "./lib/paths.mjs";
import { changedFiles, git, readAtRef, tryGit } from "./lib/repo.mjs";
import { contentHash, parseAcs, parseFeature, parseFrontmatter } from "./lib/spec.mjs";

/** Rule ids; each has a negative test tagged `@guard since-approval/<id>` (doctor checks). */
export const RULES = ["recorded-change", "keeps-criteria", "keeps-risk"];

const HEX_COMMIT = /^[0-9a-f]{7,40}$/;
const short = (sha) => sha.slice(0, 7);
const lines = (text) => (text ?? "").split("\n").filter(Boolean);

/** How to record a change, for every refusal that asks for it. */
export const howToRecord = (id) =>
  `commit spec.md and acceptance.feature alone, with git commit --trailer "Spec: ${id}" --trailer "Spec-Change: ${id} <why>"; or an owner approves the new text by commenting 'approve spec ${id}' on the pull request`;

/** The spec in folder `dir` at commit `ref`: { hash, acs: Map(id → text), scenarios: Map(id → text), risk }, or null. */
function specAt(root, ref, dir) {
  const spec = readAtRef(root, ref, `${dir}/spec.md`);
  const feature = readAtRef(root, ref, `${dir}/acceptance.feature`);
  if (spec === null || feature === null) return null;
  const { data, body } = parseFrontmatter(spec, `${dir}/spec.md at ${short(ref)}`);
  const text = feature.replace(/\r\n/g, "\n").split("\n");
  const { scenarios } = parseFeature(feature);
  const byAc = new Map();
  scenarios.forEach((s, i) => {
    // A scenario's text runs to the next one; the next one's tag lines are cut off its end.
    const own = text.slice(s.line - 1, scenarios[i + 1] ? scenarios[i + 1].line - 1 : undefined);
    while (own.length && /^\s*(@.*)?$/.test(own.at(-1))) own.pop();
    for (const ac of s.acs) byAc.set(ac, `${byAc.get(ac) ?? ""}${own.map((l) => l.trim()).join("\n")}\n`);
  });
  return {
    hash: contentHash(spec, feature),
    acs: new Map(parseAcs(body).map((a) => [a.id, a.text])),
    scenarios: byAc,
    risk: data.risk ?? "normal",
  };
}

/** What a change did to the criteria, one line each. `other` when it touched only the rest of the spec. */
function criteriaLines(before, after) {
  const out = [];
  for (const [id, text] of after.acs) {
    if (!before.acs.has(id)) out.push(`${id} added: "${text}"`);
    else if (before.acs.get(id) !== text) out.push(`${id} was "${before.acs.get(id)}", is now "${text}"`);
    else if (before.scenarios.get(id) !== after.scenarios.get(id)) out.push(`${id}'s scenarios changed`);
  }
  for (const [id, text] of before.acs) if (!after.acs.has(id)) out.push(`${id} removed: "${text}"`);
  return out.length ? out : ["no criterion changed"];
}

/** The reason in a commit's `Spec-Change: NNN <why>` trailer for spec `id`, or null. */
function reasonOf(root, commit, id) {
  const values = lines(git(root, ["show", "-s", "--format=%(trailers:key=Spec-Change,valueonly,unfold)", commit]));
  for (const v of values) {
    const m = v.trim().match(/^(\d{1,3})\s+(\S.*)$/);
    if (m && m[1].padStart(3, "0") === id) return m[2];
  }
  return null;
}

/** Is what `commit` did to `files` exactly `undone` backwards? A message that only claims a revert is not one. */
function undoes(root, commit, undone, files) {
  const id = (from, to) =>
    git(root, ["patch-id", "--stable"], { input: git(root, ["diff", from, to, "--", ...files]) }).split(" ")[0];
  return id(`${commit}^`, commit) === id(undone, `${undone}^`);
}

/**
 * The changes to a spec's text between commit `since` and `head`: { ok: true, changes: [{ commit, why, criteria: [line] }] },
 * oldest first, or { ok: false, reasons }. Every commit that changed the text (as the content hash reads it) must be a
 * recorded change; a merge counts only when its text is none of its parents'.
 * @param {string} root @param {{ id: string, dir: string }} spec @param {{ since: string, head?: string }} o
 */
export function specChanges(root, spec, { since, head = "HEAD" }) {
  if (typeof since !== "string" || !HEX_COMMIT.test(since) || tryGit(root, ["cat-file", "-e", `${since}^{commit}`]) === null)
    return { ok: false, reasons: [`the approved commit ${short(String(since))} is not in this repository (git fetch origin)`] };
  if (tryGit(root, ["merge-base", "--is-ancestor", since, head]) === null)
    return { ok: false, reasons: [`the approved commit ${short(since)} is not part of this branch's history`] };
  const files = [`${spec.dir}/spec.md`, `${spec.dir}/acceptance.feature`];
  const range = ["rev-list", "--reverse", "--topo-order", "--full-history", `${since}..${head}`, "--", ...files];
  const changes = [];
  const reasons = [];
  for (const commit of lines(git(root, range))) {
    const parents = git(root, ["show", "-s", "--format=%P", commit]).trim().split(" ").filter(Boolean);
    const after = specAt(root, commit, spec.dir);
    if (after === null) {
      reasons.push(`commit ${short(commit)} removes ${files.join(" or ")}`);
      continue;
    }
    const befores = parents.map((p) => specAt(root, p, spec.dir));
    if (befores.some((b) => b?.hash === after.hash)) continue;
    let why = reasonOf(root, commit, spec.id);
    if (why === null) {
      const undone = git(root, ["show", "-s", "--format=%B", commit]).match(/^This reverts commit ([0-9a-f]{40})\b/m)?.[1];
      if (undone && changes.some((c) => c.commit === undone) && undoes(root, commit, undone, files))
        why = `reverts ${short(undone)}`;
    }
    if (why === null) {
      reasons.push(`commit ${short(commit)} changes the spec and has no 'Spec-Change: ${spec.id} <why>' trailer`);
      continue;
    }
    if (parents.length === 1) {
      const paths = lines(git(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", commit]));
      const stray = paths.filter((p) => !files.includes(p));
      if (stray.length) {
        reasons.push(
          `commit ${short(commit)} changes the spec together with ${stray.join(", ")}; a spec change is a commit of its own`,
        );
        continue;
      }
    }
    const before = befores.find((b) => b !== null) ?? { acs: new Map(), scenarios: new Map() };
    changes.push({ commit, why, criteria: criteriaLines(before, after) });
  }
  return reasons.length ? { ok: false, reasons } : { ok: true, changes };
}

/**
 * The approval of `spec` (loadSpec's) as it is at `head`: what approvalFromEvidence answers, with `changes` (empty when the
 * owner approved exactly this text), or { ok: false, reasons }. An approval of an earlier text counts when everything that
 * changed the text since is a recorded change, no criterion of the approved text is gone, and `risk` is the one approved.
 */
export function approvalOf(root, spec, evidence, { owners, head = "HEAD" }) {
  const exact = approvalFromEvidence(evidence, { id: spec.id, hash: spec.sha, owners });
  if (exact.ok) return { ...exact, changes: [] };
  const from = exact.earlier;
  if (!from) return exact;
  const no = (...why) => ({ ok: false, reasons: [...exact.reasons, ...why, howToRecord(spec.id)] });
  if (specHashAt(root, head, spec.id)?.hash !== spec.sha)
    return no("the spec in the checkout has changes that are not committed");
  const r = specChanges(root, spec, { since: from.commit, head });
  if (!r.ok) return no(...r.reasons);
  const approved = specAt(root, from.commit, spec.dir);
  if (approved?.hash !== from.hash) return no(`the spec at the approved commit ${short(from.commit)} is not the recorded one`);
  const gone = [...approved.acs.keys()].filter((id) => !spec.acs.some((a) => a.id === id));
  if (gone.length)
    return no(
      `${gone.join(", ")} was approved and is no longer in the spec: put it back; a criterion that cannot be built stays, and its task is set aside (factory aside)`,
    );
  const risk = spec.frontmatter.risk ?? "normal";
  if (risk !== approved.risk) return no(`risk was approved as '${approved.risk}' and is now '${risk}'; only an owner changes it`);
  const { hash, ...rest } = from;
  return { ...rest, ok: true, approved_hash: hash, changes: r.changes };
}

/**
 * The protected paths among `paths` that no task of the approved plan names: { known: true, paths } or { known: false }
 * when the approval covers no plan or that plan cannot be read. `approval` is what approvalOf answered.
 */
export function unapprovedProtected(root, spec, approval, paths) {
  const { commit, plan_hash: plan } = approval;
  if (typeof plan !== "string" || !HEX_COMMIT.test(commit ?? "") || planHashAt(root, commit, spec.dir) !== plan)
    return { known: false };
  let tasks;
  try {
    tasks = YAML.parse(readAtRef(root, commit, `${spec.dir}/tasks.yaml`) ?? "");
  } catch {
    return { known: false };
  }
  if (!Array.isArray(tasks)) return { known: false };
  const globs = tasks.flatMap((t) => (Array.isArray(t?.files) ? t.files : []));
  return { known: true, paths: paths.filter((p) => isProtected(p) && !matchAny(globs, p)) };
}

/**
 * The tests (and snapshots) of `base` that lost lines or are gone at `head`, from their merge base: [{ path, detail }]. Two
 * points only; testChanges follows a build merge by merge.
 */
export function linesLost(root, base, head) {
  return changedFiles(root, base, head)
    .filter((f) => isTest(f.oldPath ?? f.path) && f.status !== "A" && (f.deleted > 0 || f.status === "D"))
    .map((f) => ({
      path: f.oldPath ?? f.path,
      detail: f.status === "D" ? "deleted" : `${f.deleted} line(s) removed or changed`,
    }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

const isTest = (p) => isTestFile(p) || /(^|\/)__snapshots__\//.test(p);

/**
 * The tests (and snapshots) that lost lines or were deleted on `branch` since commit `since`: [{ path, detail }]. Read along
 * the branch's own merges, so a test one task wrote and a later one cut counts too, and what the landing branch `landing`
 * brought in does not, unless a conflict there was resolved in a test. `tasksOf(since, to)` names the tasks of a merge.
 */
export function testChanges(root, { since, branch, landing, tasksOf }) {
  const onLanding = new Set(landing === null ? [] : lines(tryGit(root, ["rev-list", "--first-parent", landing])));
  const found = new Map();
  const add = (p, what) => found.set(p, [...(found.get(p) ?? []), what]);
  for (const line of lines(git(root, ["rev-list", "--reverse", "--first-parent", "--parents", `${since}..${branch}`]))) {
    const [commit, first, second] = line.split(" ");
    if (first === undefined) continue;
    if (second !== undefined && onLanding.has(second)) {
      for (const p of lines(git(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", "-c", commit])).filter(isTest))
        add(p, `resolved while merging the landing branch (${short(commit)})`);
      continue;
    }
    const by = tasksOf(first, commit).join(", ") || short(commit);
    for (const f of changedFiles(root, first, commit)) {
      if (!isTest(f.oldPath ?? f.path) || f.status === "A" || (f.deleted === 0 && f.status !== "D")) continue;
      add(f.oldPath ?? f.path, f.status === "D" ? `deleted by ${by}` : `${f.deleted} line(s) removed or changed by ${by}`);
    }
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, what]) => ({ path: p, detail: what.join("; ") }));
}
