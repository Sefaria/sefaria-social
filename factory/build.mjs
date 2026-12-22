// The build of an approved spec, task by task, on its build branch (spec 091). Everything here is read from git and the
// spec's folder; there is no state file of the build's own.
//   factory next NNN   the task(s) to build next, `done`, the stop that blocks the build, or a refusal (AC-008, AC-012)
//   factory stop NNN   record why the build stopped, in specs/NNN-slug/stop.json (AC-012); a person clears it by deleting it
//   factory aside NNN  give up on one task and go on with the rest: specs/NNN-slug/aside.json (spec 094)
//   factory landable --pr <n>   may this task pull request merge into the build branch, or this finished build's pull request
//                               into the landing branch (spec 092)? never one into the default branch (AC-009); both
//                               branches are named in factory/branches.json (spec 092)
//   factory report NNN  each task's state and the differences from the approved plan (AC-010)
// The build branch is `b/<spec folder>`, cut from the approved commit. A task is merged when a commit on the build branch after
// the approved commit carries `Spec: NNN` and `Task: T-xxx` (or `Task: NNN/T-xxx`). origin's build branch is read when it
// exists (GitHub merges there); a local one behind it is left unread, and one with commits origin lacks is refused. A stop
// counts wherever it is: in the checkout, or committed on the build branch (origin's, or a local one origin lacks commits of).
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { OWNERS_FILE, PLAN_FILES, loadOwners, planHashAt, validApprovals } from "./approval.mjs";
import { approvalCommits, fetchEvidence } from "./approval-github.mjs";
import { approvalOf, testChanges } from "./since-approval.mjs";
import { ASIDE_REASONS, STOP_REASONS, PULL_URL, evidenceProblems, stopProblems } from "./present.mjs";
import { parseAcTests } from "./prove-red.mjs";
import { checkLatest, loadReviews, loadState } from "./review.mjs";
import { branchesFor, defaultRef } from "./lib/branches.mjs";
import { ghClient } from "./lib/gh.mjs";
import { globBase, matchAny, matchGlob } from "./lib/glob.mjs";
import { isHousekeeping, isTestFile } from "./lib/paths.mjs";
import { FactoryError, changedFiles, git, readAtRef, readJson, readText, trailers, tryGit } from "./lib/repo.mjs";
import { loadSpec, loadTasks, normalizeId, schemaProblems } from "./lib/spec.mjs";

/** Rule ids; each has a negative test tagged `@guard build/<id>` (doctor checks). */
export const RULES = [
  "plan-covered",
  "stop-blocks",
  "aside-is-told",
  "main-is-human",
  "landable",
  "lands-when-finished",
  "main-needs-pull-request",
  "promotion-ready",
];
export { STOP_REASONS };

const MAX_PULLS = 10;

/** The build branch of a spec: `b/<spec folder name>`, e.g. b/091-plan-page-one-approval-one-merge. */
export const buildBranch = (spec) => `b/${path.posix.basename(spec.dir)}`;
/** The stop file of a spec, repo-relative. */
export const stopFile = (spec) => `${spec.dir}/stop.json`;
/** The file of the tasks set aside, repo-relative: a list of { task, reason, detail, at }. */
export const asideFile = (spec) => `${spec.dir}/aside.json`;

const commitExists = (root, ref) => tryGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !== null;
const shaOf = (root, ref) => git(root, ["rev-parse", `${ref}^{commit}`]).trim();
/** Is commit `a` an ancestor of commit `b`, or `b` itself? False when either is not in the repository. */
const isAncestor = (root, a, b) => tryGit(root, ["merge-base", "--is-ancestor", a, b]) !== null;

/** Does the local build branch `name` hold a commit that origin's does not (ahead or diverged)? False without either. */
const localAhead = (root, name) =>
  commitExists(root, `refs/heads/${name}`) &&
  commitExists(root, `refs/remotes/origin/${name}`) &&
  !isAncestor(root, `refs/heads/${name}`, `refs/remotes/origin/${name}`);

/**
 * The ref to read for the build branch `name`: `origin/<name>` when it exists (pull requests merge there, on GitHub), else the
 * local branch, else null. A local branch behind origin's (stale after a merge on GitHub) is simply not read: origin's holds
 * all of it. A local branch with commits origin does not have is refused: reading either could hand out the wrong task.
 */
export function buildRef(root, name) {
  const local = commitExists(root, `refs/heads/${name}`) ? shaOf(root, `refs/heads/${name}`) : null;
  const origin = commitExists(root, `refs/remotes/origin/${name}`) ? shaOf(root, `refs/remotes/origin/${name}`) : null;
  if (origin === null) return local === null ? null : name;
  if (localAhead(root, name))
    throw new FactoryError(
      `the local build branch '${name}' (${local.slice(0, 7)}) has commits origin/${name} (${origin.slice(0, 7)}) does not have`,
      `Push them first (git push origin ${name}), or, if they are not wanted, reset it: git switch ${name} && git reset --hard origin/${name}.`,
    );
  return `origin/${name}`;
}

/** A path the build itself records (a stop, a page's address): a commit that changes only these merges no task. */
const BUILD_RECORD = /^specs\/[^/]+\/(?:stop|aside|page)\.json$/;
const onlyBuildRecords = (root, sha) => {
  const paths = (tryGit(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha]) ?? "")
    .split("\n")
    .filter(Boolean);
  return paths.length > 0 && paths.every((p) => BUILD_RECORD.test(p));
};

/**
 * The tasks of `spec` merged into the build branch: a commit reachable from `branch` and not from `since` (the approved
 * commit) that carries a `Spec:` trailer naming the spec and a `Task:` trailer naming the task, as `T-001` or `NNN/T-001`.
 * A qualified trailer for another spec does not count, nor a commit that changes only `specs/<dir>/stop.json`,
 * `aside.json` or `page.json` (a stop, a task set aside, or a page's address, is not a task). Sorted ids; [] when there is no build branch.
 * @param {string} root @param {{ id: string }} spec @param {{ branch: string|null, since: string }} o
 */
export function mergedTasks(root, spec, { branch, since }) {
  if (branch === null) return [];
  if (typeof since !== "string" || !/^[0-9a-f]{7,40}$/.test(since) || !commitExists(root, since))
    throw new FactoryError(
      `the approved commit ${String(since).slice(0, 7)} is not in this repository`,
      "Fetch it: git fetch origin (the commit is the one the approval record names).",
    );
  if (!commitExists(root, branch)) throw new FactoryError(`the build branch '${branch}' does not exist`, "Pass --branch <ref>.");
  const byCommit = new Map();
  for (const t of trailers(root, since, branch)) {
    if (!byCommit.has(t.commit)) byCommit.set(t.commit, { specs: [], tasks: [] });
    const values = t.value.split(/[\s,]+/).filter(Boolean);
    const key = t.key.toLowerCase();
    if (key === "spec") byCommit.get(t.commit).specs.push(...values);
    if (key === "task") byCommit.get(t.commit).tasks.push(...values);
  }
  const merged = new Set();
  for (const [sha, { specs, tasks }] of byCommit) {
    if (onlyBuildRecords(root, sha)) continue;
    if (!specs.some((s) => /^\d{1,3}$/.test(s) && s.padStart(3, "0") === spec.id)) continue;
    for (const v of tasks) {
      const m = v.match(/^(?:(\d{1,3})\/)?(T-\d{3})$/);
      if (m && (m[1] === undefined || m[1].padStart(3, "0") === spec.id)) merged.add(m[2]);
    }
  }
  return [...merged].sort();
}

const WILD = /[*?{[]/;
/** Is `a` the directory `b` or one of its ancestors (or the reverse)? "" is the repository root. */
const nested = (a, b) => a === b || a === "" || b === "" || b.startsWith(`${a}/`) || a.startsWith(`${b}/`);

/**
 * Do two task file globs share a file? The same text, or one matching the other; and, since whether two wildcards meet
 * cannot be told cheaply, two wildcard globs whose literal directories nest are taken to share (the build runs them one
 * after the other, never wrongly together).
 */
export function globsShare(a, b) {
  // A trailing slash names a directory: everything under it.
  [a, b] = [a, b].map((g) => (g.endsWith("/") ? `${g}**` : g));
  if (a === b || matchGlob(a, b) || matchGlob(b, a)) return true;
  return WILD.test(a) && WILD.test(b) && nested(globBase(a), globBase(b));
}

/**
 * The tasks that will not be built while `aside` (ids) are set aside, merged ones left out: { aside: [ids], waiting:
 * [{ id, on: [ids] }] }, `waiting` those whose depends_on lead to one set aside. Pure.
 * @param {Array<{ id: string, depends_on?: string[] }>} tasks @param {string[]} merged @param {string[]} aside
 */
export function notBuilt(tasks, merged, aside) {
  const given = tasks.map((t) => t.id).filter((id) => aside.includes(id) && !merged.includes(id));
  const out = new Set(given);
  const waiting = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const t of tasks) {
      if (out.has(t.id) || merged.includes(t.id)) continue;
      const on = (t.depends_on ?? []).filter((d) => out.has(d));
      if (on.length === 0) continue;
      out.add(t.id);
      waiting.push({ id: t.id, on });
      grew = true;
    }
  }
  return { aside: given, waiting };
}

/**
 * What to build next, from the plan's tasks (tasks.yaml order), the merged ids and those set aside. Pure.
 * { state: "done", tasks: [] } when every task is merged, set aside, or waits on one set aside; otherwise { state: "next", tasks: [ids] }: the first unmerged task
 * whose depends_on are all merged, then each further ready task, in order, while the first and it are `parallel: true` and
 * no file glob of it is shared with a chosen task's. None ready and not all merged (a cycle, or a dependency on a task the
 * plan does not have) is a FactoryError naming each waiting task and what it waits on.
 * @param {Array<{ id: string, depends_on?: string[], parallel?: boolean, files?: string[] }>} tasks @param {string[]} merged
 * @param {string[]} [aside]
 */
export function nextTasks(tasks, merged, aside = []) {
  const done = new Set(merged);
  const skipped = notBuilt(tasks, merged, aside);
  const left = new Set([...skipped.aside, ...skipped.waiting.map((w) => w.id)]);
  const open = tasks.filter((t) => !done.has(t.id) && !left.has(t.id));
  if (open.length === 0) return { state: "done", tasks: [] };
  const ready = open.filter((t) => (t.depends_on ?? []).every((d) => done.has(d)));
  if (ready.length === 0)
    throw new FactoryError(
      `no task of the plan is ready: ${open
        .map((t) => `${t.id} waits on ${(t.depends_on ?? []).filter((d) => !done.has(d)).join(", ")}`)
        .join("; ")}`,
      "Fix the plan's depends_on (a cycle, or a task the plan does not have): a spec change, reviewed by an owner.",
    );
  const chosen = [ready[0]];
  if (ready[0].parallel === true)
    for (const t of ready.slice(1)) {
      if (t.parallel !== true) continue;
      const shares = chosen.some((c) => (c.files ?? []).some((a) => (t.files ?? []).some((b) => globsShare(a, b))));
      if (!shares) chosen.push(t);
    }
  return { state: "next", tasks: chosen.map((t) => t.id) };
}

/**
 * The stop of a spec in the checkout, or at git `ref` when one is given: null when there is no stop file there, the stop when
 * it is well formed, or { malformed: true, problems }. A stop is { spec, reason, task, detail, at }, reason one of STOP_REASONS.
 * @param {string} root @param {{ id: string, dir: string }} spec @param {string|null} [ref]
 */
export function readStop(root, spec, ref = null) {
  const rel = stopFile(spec);
  const text = ref === null ? readText(root, rel) : readAtRef(root, ref, rel);
  if (text === null) return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { malformed: true, problems: [`${rel}${ref === null ? "" : ` at ${ref}`} is not valid JSON: ${e.message}`] };
  }
  const problems = stopProblems(data);
  if (problems.length === 0 && data.spec !== spec.id) problems.push(`stop.spec must be "${spec.id}"`);
  return problems.length ? { malformed: true, problems } : data;
}

/**
 * The stop of a spec wherever it is: the checkout, `--branch`, the local build branch and origin's. A stop in any of them
 * stops the build, so a stop committed and pushed by one session is seen by every later one; a malformed one in any of them
 * is a stop too, never ignored. A local build branch behind origin's is not read: origin's is newer, and a stop a person
 * deleted there must not live on in a stale local branch.
 */
export function stopOf(root, spec, given) {
  const name = buildBranch(spec);
  const behind = commitExists(root, `refs/remotes/origin/${name}`) && !localAhead(root, name);
  const local = behind ? undefined : `refs/heads/${name}`;
  const refs = [given, local, `refs/remotes/origin/${name}`].filter(
    (r, i, all) => r !== undefined && all.indexOf(r) === i && commitExists(root, r),
  );
  const found = [readStop(root, spec), ...refs.map((r) => readStop(root, spec, r))].filter((s) => s !== null);
  return found.find((s) => s.malformed) ?? found[0] ?? null;
}

/**
 * The tasks set aside for a spec, as committed at `ref` (where the merged tasks are read too): [{ task, reason, detail, at }].
 * A malformed file is an error, never "none": it would hand out a task the build gave up on.
 */
export function asideAt(root, spec, ref) {
  return asideList(readAtRef(root, ref, asideFile(spec)), spec, ` at ${ref}`);
}

function asideList(text, spec, where = "") {
  if (text === null) return [];
  const rel = asideFile(spec);
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new FactoryError(`${rel}${where} is not valid JSON: ${e.message}`, `Fix ${rel}.`);
  }
  const problems = Array.isArray(data)
    ? data.flatMap((a, i) => stopProblems(a, `[${i}]`, ASIDE_REASONS))
    : ["it must be a list of { task, reason, detail, at }"];
  if (problems.length) throw new FactoryError(`${rel}${where} is malformed: ${problems.join("; ")}`, `Fix ${rel}.`);
  return data;
}

/**
 * The pull requests that may hold the approval of spec `id`: those of the commits that changed its spec and of those that
 * changed its plan (approvalCommits: the first, then the latest, newest first), taken in turn from the two histories. Not
 * only the last: a task's commit that later changes the spec or tasks.yaml must not hide the pull request that carried what
 * was approved. In turn: a long history of one must not push the newest of the other past MAX_PULLS.
 */
export async function specPulls(gh, root, id, ref = "HEAD") {
  const dir = (tryGit(root, ["ls-tree", "-d", "--name-only", `${ref}:specs`]) ?? "")
    .split("\n")
    .find((d) => d.startsWith(`${id}-`));
  if (!dir) return [];
  const groups = [];
  for (const files of [
    ["spec.md", "acceptance.feature"],
    ["plan.md", "tasks.yaml"],
  ]) {
    const shas = approvalCommits(
      root,
      ref,
      files.map((f) => `specs/${dir}/${f}`),
    );
    const numbers = new Set();
    for (const sha of shas) await pullsOf(gh, sha, numbers);
    groups.push([...numbers]);
  }
  const longest = Math.max(...groups.map((g) => g.length));
  const inTurn = Array.from({ length: longest }, (_, k) => groups.flatMap((g) => g.slice(k, k + 1))).flat();
  return [...new Set(inTurn)].slice(0, MAX_PULLS);
}

/** Add to `numbers` the pull requests of commit `sha`, validating GitHub's answer. */
async function pullsOf(gh, sha, numbers) {
  const pulls = await gh.get(`/commits/${sha}/pulls`);
  // GitHub's answer crosses a boundary: only a list of objects with positive integer numbers is read.
  if (
    !Array.isArray(pulls) ||
    !pulls.every((p) => p !== null && typeof p === "object" && Number.isInteger(p.number) && p.number > 0)
  )
    throw new FactoryError(
      `gh api /commits/${sha}/pulls did not answer a list of pull requests with positive integer numbers`,
      "Pass the evidence as a file: --evidence <file>.",
    );
  for (const p of pulls) numbers.add(p.number);
}

const FIX_APPROVAL = (id) =>
  `An owner comments 'approve spec ${id}' on the pull request that holds the plan (plan.md and tasks.yaml); the record then covers the plan.`;

/** The build branch to read: --branch, else origin's build branch, else the local one (see buildRef), else null. */
function branchFor(root, spec, given) {
  if (given !== undefined) {
    if (!commitExists(root, given))
      throw new FactoryError(`--branch '${given}' does not exist`, "Fetch it, or name another ref.");
    return given;
  }
  return buildRef(root, buildBranch(spec));
}

/** The owners, from the default branch when it exists, else the working tree; and where they were read. */
function owners(root) {
  // The default branch as origin has it (factory/branches.json), where the owners are read when it exists.
  const origin = defaultRef(root);
  const ref = commitExists(root, origin) ? origin : null;
  const { owners: list, problems } = loadOwners(root, ref);
  if (problems.length) throw new FactoryError(problems.join("; "), `List the owners' GitHub logins in ${OWNERS_FILE}.`);
  return { owners: list, where: ref ? `${OWNERS_FILE} at ${ref}` : `${OWNERS_FILE} in the working tree` };
}

/**
 * The approval of `spec` that covers its plan: { a, who, since } (`a` what approvalOf answers, with its plan_hash and hex
 * commit; `since` the first approved commit of this history, so a task merged before a second approval stays merged), or
 * { refused: reason, who }. `evidence` is the approval evidence, or a function that fetches it.
 */
async function coveringApproval(root, spec, evidence) {
  const nnn = spec.id;
  const ev = typeof evidence === "function" ? await evidence() : evidence;
  const problems = evidenceProblems(ev);
  if (problems.length)
    throw new FactoryError(
      `the evidence is not approval evidence: ${problems.join("; ")}`,
      "Pass the JSON that `approval evidence` writes and `approval check --evidence` reads.",
    );
  const who = owners(root);
  const a = approvalOf(root, spec, ev, { owners: who.owners });
  if (!a.ok) return { who, refused: `spec ${nnn} is not approved: ${a.reasons.join("; ")}` };
  if (a.plan_hash === null)
    return { who, refused: `the approval of spec ${nnn} does not cover a plan (its record has no plan_hash)` };
  if (typeof a.commit !== "string" || !/^[0-9a-f]{7,40}$/.test(a.commit))
    return { who, refused: `the approval record of spec ${nnn} names no commit` };
  const first = validApprovals(ev, { id: nnn, owners: who.owners }).find(
    (v) => /^[0-9a-f]{7,40}$/.test(v.commit) && isAncestor(root, v.commit, a.commit),
  );
  return { a, who, since: first?.commit ?? a.commit };
}

/**
 * Where the build of spec `id` stands: { spec, state: next|done|stopped|refused, tasks, merged, stop?, reason?, branch?,
 * owners? }. `evidence` is the approval evidence (the JSON `approval check` reads), or a function that fetches it.
 */
export async function nextState(root, id, { evidence, branch: given } = {}) {
  const nnn = normalizeId(id);
  const spec = loadSpec(root, nnn);
  const stop = stopOf(root, spec, given);
  if (stop !== null) return { spec: nnn, state: "stopped", tasks: [], merged: [], stop };
  const { who, refused, since } = await coveringApproval(root, spec, evidence);
  if (refused) return { spec: nnn, state: "refused", tasks: [], merged: [], reason: refused, owners: who.where };
  const branch = branchFor(root, spec, given);
  // The tasks are read where the merged tasks are, never from an edit of the checkout (HEAD when there is no build branch).
  const tasks = tasksAt(root, branch ?? "HEAD", spec.dir);
  const merged = mergedTasks(root, spec, { branch, since });
  const aside = asideAt(root, spec, branch ?? "HEAD").map((x) => x.task);
  const next = nextTasks(tasks, merged, aside);
  const left = notBuilt(tasks, merged, aside);
  return { spec: nnn, state: next.state, tasks: next.tasks, merged, not_built: left, branch, owners: who.where };
}

/**
 * Options of the form `--name value` and bare flags, each at most once except those in `multi` (a list of values); { usage }
 * on anything else. The argument after an option that takes a value is its value, even when it begins with `--`.
 */
function parseArgs(args, valued, flags, { needsId = true, multi = [] } = {}) {
  const ids = [];
  const opt = {};
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (valued.includes(a) || flags.includes(a)) {
      if (opt[a] !== undefined && !multi.includes(a)) return { usage: `${a} is given twice` };
      if (flags.includes(a)) opt[a] = true;
      else if (args[k + 1] === undefined) return { usage: `${a} needs a value` };
      else if (multi.includes(a)) opt[a] = [...(opt[a] ?? []), args[++k]];
      else opt[a] = args[++k];
    } else if (a.startsWith("-")) return { usage: `unknown argument '${a}'` };
    else ids.push(a);
  }
  if (!needsId) return ids.length ? { usage: `unexpected argument '${ids[0]}'` } : { opt };
  if (ids.length !== 1) return { usage: "give one spec number" };
  if (!/^\d{1,3}$/.test(ids[0])) return { usage: `'${ids[0]}' is not a spec number` };
  return { id: ids[0].padStart(3, "0"), opt };
}

const NEXT_USAGE = "usage: npm run factory -- next NNN [--evidence <file>] [--branch <ref>] [--json]";
const ASIDE_USAGE = `usage: npm run factory -- aside NNN --reason <${ASIDE_REASONS.join("|")}> --task T-xxx --detail <text>`;
const STOP_USAGE = `usage: npm run factory -- stop NNN --reason <${STOP_REASONS.join("|")}> --task T-xxx --detail <text>`;

/** Human lines for a state. */
function nextLines(s, dir) {
  if (s.state === "stopped") {
    const clear = `  a person clears it by deleting ${dir}/stop.json (and, when it is committed, from the build branch)`;
    if (s.stop.malformed)
      return [`next ${s.spec}: STOPPED (the stop file is malformed)`, ...s.stop.problems.map((p) => `  x ${p}`), clear];
    return [
      `next ${s.spec}: STOPPED (${s.stop.reason}) at ${s.stop.task}`,
      `  detail: ${s.stop.detail}`,
      `  recorded: ${s.stop.at}`,
      clear,
    ];
  }
  if (s.state === "refused")
    return [`next ${s.spec}: REFUSED`, `  x ${s.reason}`, `    fix: ${FIX_APPROVAL(s.spec)}`, `  owners: ${s.owners}`];
  const { aside, waiting } = s.not_built;
  const all = aside.length ? "every task that can be built is merged" : "every task is merged";
  const head = s.state === "done" ? `next ${s.spec}: done (${all})` : `next ${s.spec}: ${s.tasks.join(" ")}`;
  return [
    head,
    `  merged: ${s.merged.join(", ") || "(none)"}`,
    ...(aside.length ? [`  set aside: ${aside.join(", ")}`] : []),
    ...waiting.map((w) => `  not built: ${w.id} waits on ${w.on.join(", ")}`),
    `  build branch: ${s.branch ?? "no build branch yet (nothing merged)"}`,
    `  owners: ${s.owners}`,
  ];
}

/** The approval evidence of spec `id`: from `file` when given, else fetched with gh (deps.run is the gh runner in tests). */
function evidenceSource(root, id, file, deps) {
  return file
    ? () => {
        const data = readJson(root, file, null);
        if (data === null) throw new FactoryError(`${file} is missing`, "Write it: npm run factory -- approval evidence …");
        return data;
      }
    : async () => {
        const gh = ghClient({ run: deps.run, cwd: root });
        return fetchEvidence(gh, await specPulls(gh, root, id, "HEAD"));
      };
}

/** `next NNN [--evidence <file>] [--branch <ref>] [--json]`: exit 0 for next and done, 1 for stopped and refused. */
export async function runNext(root, args, out, deps = {}) {
  const a = parseArgs(args, ["--evidence", "--branch"], ["--json"]);
  if (a.usage) {
    out.err(`next: ${a.usage}\n${NEXT_USAGE}`);
    return 2;
  }
  const evidence = evidenceSource(root, a.id, a.opt["--evidence"], deps);
  const s = await nextState(root, a.id, { evidence, branch: a.opt["--branch"] });
  const ok = s.state === "next" || s.state === "done";
  if (a.opt["--json"]) {
    const { spec, state, tasks, merged, not_built: left, stop, reason } = s;
    out.log(
      JSON.stringify({
        spec,
        state,
        tasks,
        merged,
        ...(left?.aside.length ? { not_built: left } : {}),
        ...(stop ? { stop } : {}),
        ...(reason ? { reason } : {}),
      }),
    );
  } else {
    const dir = loadSpec(root, a.id).dir;
    (ok ? out.log : out.err)(nextLines(s, dir).join("\n"));
  }
  return ok ? 0 : 1;
}

/** `stop NNN --reason <id> --task T-xxx --detail <text>`: write the stop file; never over an existing one. */
export function runStop(root, args, out, deps = {}) {
  const a = parseArgs(args, ["--reason", "--task", "--detail"], []);
  const usage = (why) => {
    out.err(`stop: ${why}\n${STOP_USAGE}`);
    return 2;
  };
  if (a.usage) return usage(a.usage);
  for (const k of ["--reason", "--task", "--detail"]) if (a.opt[k] === undefined) return usage(`stop needs ${k}`);
  if (!STOP_REASONS.includes(a.opt["--reason"])) return usage(`--reason must be one of ${STOP_REASONS.join(", ")}`);
  const spec = loadSpec(root, a.id);
  const existing = stopOf(root, spec);
  if (existing !== null) {
    out.err(
      `stop ${a.id}: REFUSED, the build is already stopped (${stopFile(spec)}):\n${JSON.stringify(existing, null, 2)}\n  a person clears it by deleting the file`,
    );
    return 1;
  }
  const { tasks, problems } = loadTasks(root, spec.dir);
  if (problems.length) throw new FactoryError(problems.join("; "), `Fix ${spec.dir}/tasks.yaml.`);
  if (!tasks.some((t) => t.id === a.opt["--task"]))
    throw new FactoryError(`${a.opt["--task"]} is not a task of spec ${a.id}`, `Name a task of ${spec.dir}/tasks.yaml.`);
  const now = deps.now ?? (() => new Date());
  const stop = {
    spec: a.id,
    reason: a.opt["--reason"],
    task: a.opt["--task"],
    detail: a.opt["--detail"],
    at: now().toISOString(),
  };
  const bad = stopProblems(stop);
  if (bad.length) return usage(bad.join("; "));
  const full = path.join(root, stopFile(spec));
  if (existsSync(full)) throw new FactoryError(`${stopFile(spec)} appeared while writing`, "Run stop again.");
  writeFileSync(full, `${JSON.stringify(stop, null, 2)}\n`, { flag: "wx" });
  out.log(
    `stop ${a.id}: recorded ${stop.reason} at ${stop.task} in ${stopFile(spec)}; next ${a.id} prints it until a person deletes the file`,
  );
  return 0;
}

/**
 * `aside NNN --reason <id> --task T-xxx --detail <text>` (spec 094): add the task to the spec's aside.json in the checkout.
 * Committed on the build branch, it takes the task and those that wait on it out of the build; `report`, `landable` and
 * `promotion` name it. Deleting its entry brings the task back.
 */
export function runAside(root, args, out, deps = {}) {
  const a = parseArgs(args, ["--reason", "--task", "--detail"], []);
  const usage = (why) => {
    out.err(`aside: ${why}\n${ASIDE_USAGE}`);
    return 2;
  };
  if (a.usage) return usage(a.usage);
  for (const k of ["--reason", "--task", "--detail"]) if (a.opt[k] === undefined) return usage(`aside needs ${k}`);
  const spec = loadSpec(root, a.id);
  const entry = {
    task: a.opt["--task"],
    reason: a.opt["--reason"],
    detail: a.opt["--detail"],
    at: (deps.now ?? (() => new Date()))().toISOString(),
  };
  const bad = stopProblems(entry, "aside", ASIDE_REASONS);
  if (bad.length) return usage(bad.join("; "));
  const { tasks, problems } = loadTasks(root, spec.dir);
  if (problems.length) throw new FactoryError(problems.join("; "), `Fix ${spec.dir}/tasks.yaml.`);
  if (!tasks.some((t) => t.id === entry.task))
    throw new FactoryError(`${entry.task} is not a task of spec ${a.id}`, `Name a task of ${spec.dir}/tasks.yaml.`);
  const list = asideList(readText(root, asideFile(spec)), spec);
  if (list.some((x) => x.task === entry.task))
    throw new FactoryError(`${entry.task} is already set aside`, `Read ${asideFile(spec)}.`);
  writeFileSync(path.join(root, asideFile(spec)), `${JSON.stringify([...list, entry], null, 2)}\n`);
  out.log(
    `aside ${a.id}: ${entry.task} is set aside (${entry.reason}) in ${asideFile(spec)}; commit it on the build branch with no Task: trailer and push, then ask next ${a.id}`,
  );
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// factory landable (AC-009)

/** Where 088's `review run` keeps its state, relative to the worktree the task was built in. */
export const REVIEW_STATE = ".factory/review.json";
const SHA40 = /^[0-9a-f]{40}$/;
/**
 * The refusal of a pull request into the default branch (factory/branches.json), whatever its head: a human's to merge (rule
 * main-is-human).
 */
const humanMerges = (name, head) =>
  `the base is ${name}: a human merges to ${name}, never the agent, whatever the head ('${head}'); open the pull request and stop`;

/**
 * What is wrong with the facts of a pull request, each problem naming its field: { number, base_ref, head_ref, head_sha,
 * result, default_protection? }, `result` the conclusion of the check run named `result` on head_sha, or null when it is
 * missing or running; `default_protection` whether the default branch requires a pull request, { pull_request: boolean },
 * or null (or absent) when that was not read. Only a pull request into the landing branch needs it.
 */
export function factsProblems(f) {
  if (f === null || typeof f !== "object" || Array.isArray(f)) return ["the facts must be a JSON object"];
  const problems = [];
  if (!Number.isInteger(f.number) || f.number <= 0) problems.push("number must be a positive integer");
  for (const k of ["base_ref", "head_ref"])
    if (typeof f[k] !== "string" || f[k].trim() === "") problems.push(`${k} must be a non-empty text`);
  if (typeof f.head_sha !== "string" || !SHA40.test(f.head_sha)) problems.push("head_sha must be a 40-character hex commit");
  if (!(f.result === null || (typeof f.result === "string" && f.result !== "")))
    problems.push("result must be the check's conclusion (a non-empty text) or null");
  const p = f.default_protection;
  if (!(p === undefined || p === null || (isObj(p) && typeof p.pull_request === "boolean" && Object.keys(p).length === 1)))
    problems.push("default_protection must be { pull_request: true|false } or null");
  return problems;
}

/**
 * May this task pull request merge into its build branch? { landable, refused, task?, reasons }. In this order: a base that
 * is the default branch is refused before anything else is read (rule main-is-human); the base must be the build branch of
 * a spec this repository has; CI's `result` must be `success` on head_sha; the commits between the build branch and the head
 * must name exactly one task of the spec; and 088's latest review of that task, in `reviewRoot`, must have passed on exactly
 * head_sha, reading from a base on the build branch (its tip or an ancestor of it), never from the head or a commit inside the
 * pull request, so the review read the whole diff. Anything missing is a no, never a yes (rule landable). Reads git and the
 * review state; merges nothing.
 * @param {{ number: number, base_ref: string, head_ref: string, head_sha: string, result: string|null }} facts
 * @param {{ root: string, reviewRoot?: string }} o
 */
export function landable(facts, { root, reviewRoot = root }) {
  const bad = factsProblems(facts);
  if (bad.length) throw new FactoryError(`the facts are not a pull request's facts: ${bad.join("; ")}`, LANDABLE_FIX);
  const home = branchesFor(root).default;
  if (facts.base_ref === home) return { landable: false, refused: true, reasons: [humanMerges(home, facts.head_ref)] };
  const reasons = [];
  const head = facts.head_sha;
  const short = head.slice(0, 7);
  if (facts.result !== "success")
    reasons.push(
      facts.result === null
        ? `CI's result check is missing or still running on ${short}`
        : `CI's result check is '${facts.result}' on ${short}, not success`,
    );
  const spec = specOfBranch(root, facts.base_ref, reasons);
  let task, tip;
  if (spec) ({ task, tip } = taskOfPull(root, spec, facts.base_ref, head, reasons));
  if (task) reviewReasons({ root, reviewRoot, base: facts.base_ref, tip }, `${spec.id}/${task}`, head, reasons);
  return { landable: reasons.length === 0, refused: false, ...(task ? { task } : {}), reasons };
}
const LANDABLE_FIX = "Pass the facts of the pull request: { number, base_ref, head_ref, head_sha, result }.";

/** The spec whose build branch `base` is, or null with a reason; `role` names the side of the pull request it is. */
function specOfBranch(root, base, reasons, role = "base") {
  const m = base.match(/^b\/(\d{3})-[^/]+$/);
  if (!m) {
    reasons.push(`the ${role} '${base}' is not the build branch of a spec (b/NNN-slug)`);
    return null;
  }
  let spec;
  try {
    spec = loadSpec(root, m[1]);
  } catch (e) {
    if (!(e instanceof FactoryError)) throw e;
    reasons.push(`the ${role} '${base}' names spec ${m[1]}, which this repository does not have (${e.message})`);
    return null;
  }
  if (buildBranch(spec) !== base) {
    reasons.push(`the ${role} '${base}' is not the build branch of spec ${spec.id}, which is ${buildBranch(spec)}`);
    return null;
  }
  return spec;
}

/**
 * The one task of `spec` that the commits between the build branch and the head name, and the build branch's tip:
 * { task, tip }, or { } with a reason. The build branch is origin's when it exists (see buildRef).
 */
function taskOfPull(root, spec, base, head, reasons) {
  const baseRef = buildRef(root, base);
  if (!baseRef) {
    reasons.push(`the build branch '${base}' is not in this repository (fetch it: git fetch origin ${base})`);
    return {};
  }
  if (!commitExists(root, head)) {
    reasons.push(`the head ${head.slice(0, 7)} is not in this repository (fetch the pull request's branch)`);
    return {};
  }
  const since = shaOf(root, baseRef);
  const named = mergedTasks(root, spec, { branch: head, since });
  if (named.length !== 1) {
    reasons.push(
      named.length === 0
        ? `no commit between ${base} and ${head.slice(0, 7)} carries 'Spec: ${spec.id}' and a 'Task:' trailer`
        : `the commits between ${base} and ${head.slice(0, 7)} name ${named.length} tasks (${named.join(", ")}), not one`,
    );
    return {};
  }
  // The plan is the build branch's, never an edit of the checkout.
  const tasks = tasksAt(root, baseRef, spec.dir);
  if (!tasks.some((t) => t.id === named[0])) {
    reasons.push(`${named[0]} is not a task of spec ${spec.id}`);
    return {};
  }
  return { task: named[0], tip: since };
}

/**
 * Why 088's latest review of `key` in `reviewRoot` is not a pass of this pull request's diff; nothing when it is. A pass
 * counts only when it read exactly `head`, from a base on the build branch `base` (whose tip is `tip`): not the head itself,
 * not a commit inside the pull request, not a commit off the build branch.
 */
function reviewReasons({ root, reviewRoot, base, tip }, key, head, reasons) {
  if (!existsSync(path.join(reviewRoot, REVIEW_STATE))) {
    reasons.push(`no review state in ${reviewRoot} (${REVIEW_STATE}): the review has not run there, which is not a pass`);
    return;
  }
  let reviews;
  try {
    reviews = loadReviews(reviewRoot, key);
  } catch (e) {
    if (!(e instanceof FactoryError)) throw e;
    reasons.push(`the review state in ${reviewRoot} cannot be read: ${e.message}`);
    return;
  }
  const c = checkLatest(reviews, head);
  if (c.result === "passed") {
    const from = reviews.at(-1).base;
    if (from === head)
      reasons.push(
        `the review of ${key} began at the head ${head.slice(0, 7)} itself, so it did not read the pull request's diff`,
      );
    else if (isAncestor(root, from, head) && !isAncestor(root, from, tip))
      reasons.push(
        `the review of ${key} began at ${from.slice(0, 7)}, a commit inside the pull request, so it did not read the whole diff`,
      );
    else if (!isAncestor(root, from, tip))
      reasons.push(
        `the review of ${key} began at ${from.slice(0, 7)}, which is not on the build branch ${base}, so it read another diff`,
      );
    return;
  }
  if (c.result === "none") reasons.push(`no review of ${key} in ${reviewRoot}: not run, which is not a pass`);
  else if (c.result === "stale")
    reasons.push(`the latest review of ${key} is stale: it read ${c.reviewed.slice(0, 7)}, the head is ${head.slice(0, 7)}`);
  else if (c.result === "blocking")
    reasons.push(`the review of ${key} at ${head.slice(0, 7)} is blocking: ${c.blocking.join(" / ") || "see its counts"}`);
  else reasons.push(`the review of ${key} at ${head.slice(0, 7)} did not run (${c.reason ?? "no reason"}), which is not a pass`);
}

// ---------------------------------------------------------------------------------------------------------------------
// factory landable for a finished build's pull request into the landing branch (spec 092, AC-002 and AC-003)

/** Which differences of `report` stop a landing, with the reason each is printed under; the others are notices. */
const BLOCKING_DIFFERENCES = {
  "file-outside-tasks": "file outside every task",
  "criterion-untested": "criterion without a test",
  "finding-open": "review finding open",
  "task-dropped": "task dropped",
};
/** The one thing about who may merge that is not checked here (said once in the output). */
export const NOT_CHECKED = "who may merge to main is the owner's ruleset; it is not checked here";
/** The setting the default branch lacks (rule main-needs-pull-request), named in the reason. */
const needsPullRequest = (home, known) =>
  `${home} ${known ? "does not require a pull request" : "is not known to require a pull request (its rules were not read)"}: add a rule that requires a pull request before merging to ${home} (a ruleset or branch protection; docs/runbooks/setup-checklist.md)`;

/**
 * May this finished build's pull request merge into the landing branch? { landable, refused: false, kind: "landing", spec?,
 * reasons, notices }. Yes only when (rule lands-when-finished) the head is a spec's build branch and exactly its tip as the
 * build reads it (origin's, see buildRef); CI's `result` is success on that commit; no stop is recorded (read as `next`
 * reads it); every task of the plan is merged, or set aside, or waits on one set aside, and at least one is merged (each not
 * built is a notice, rule aside-is-told); and the build's `report` lists no changed file outside every task, no
 * criterion without a tagged test, no open review finding and no dropped task (a changed, added or reordered plan is a
 * notice); and (rule main-needs-pull-request) the default branch requires a pull request. Every reason is printed; a fact
 * that cannot be read is a no, never a yes. `evidence(id)` answers the approval evidence of spec `id` (or a function that
 * fetches it). Merges nothing.
 * @param {{ number: number, base_ref: string, head_ref: string, head_sha: string, result: string|null,
 *   default_protection?: { pull_request: boolean }|null }} facts
 * @param {{ root: string, evidence: (id: string) => unknown, reviewRoots?: Array<{ dir: string, where: string }> }} o
 */
export async function landing(facts, { root, evidence, reviewRoots }) {
  const bad = factsProblems(facts);
  if (bad.length) throw new FactoryError(`the facts are not a pull request's facts: ${bad.join("; ")}`, LANDABLE_FIX);
  const { default: home, landing: dev } = branchesFor(root);
  if (facts.base_ref === home) return { landable: false, refused: true, reasons: [humanMerges(home, facts.head_ref)] };
  if (facts.base_ref !== dev)
    throw new FactoryError(`the base '${facts.base_ref}' is not the landing branch '${dev}'`, "Ask landable, which chooses.");
  const reasons = [];
  const notices = [NOT_CHECKED];
  const head = facts.head_sha;
  const short = head.slice(0, 7);
  if (facts.result !== "success")
    reasons.push(
      `result did not pass: CI's result check is ${facts.result === null ? "missing or still running" : `'${facts.result}'`} on ${short}`,
    );
  const p = facts.default_protection;
  if (!(isObj(p) && p.pull_request === true)) reasons.push(needsPullRequest(home, isObj(p)));
  const spec = specOfBranch(root, facts.head_ref, reasons, "head");
  if (spec === null) return { landable: false, refused: false, kind: "landing", reasons, notices };
  const why = (e) => {
    if (!(e instanceof FactoryError)) throw e;
    return e.message;
  };
  let ref = null;
  try {
    ref = buildRef(root, facts.head_ref);
    if (ref === null) reasons.push(`the build branch '${facts.head_ref}' is not in this repository (git fetch origin)`);
    else if (shaOf(root, ref) !== head)
      reasons.push(
        `the head ${short} is not the tip of ${ref} (${shaOf(root, ref).slice(0, 7)}): the build branch is what lands, as it stands`,
      );
  } catch (e) {
    reasons.push(`the build branch cannot be read: ${why(e)}`);
  }
  const stop = stopOf(root, spec);
  if (stop !== null)
    reasons.push(
      stop.malformed
        ? `stopped: ${stopFile(spec)} is malformed (${stop.problems.join("; ")})`
        : `stopped: ${stop.reason} at ${stop.task} (${stop.detail})`,
    );
  if (ref === null || stop !== null) return { landable: false, refused: false, kind: "landing", spec: spec.id, reasons, notices };
  let r;
  try {
    r = await report(root, spec.id, { evidence: () => evidence(spec.id), reviewRoots });
  } catch (e) {
    reasons.push(`the build's report cannot be made, so what it would list is not known: ${why(e)}`);
    return { landable: false, refused: false, kind: "landing", spec: spec.id, reasons, notices };
  }
  if (r.refused) reasons.push(`the build's report is refused: ${r.refused}`);
  else {
    if (r.merged.length === 0 && r.not_built.length)
      reasons.push("nothing was built: every task is set aside, or waits on one that is");
    for (const t of r.tasks.filter((x) => x.state !== "merged" && !r.not_built.includes(x.id)))
      reasons.push(`task not merged: ${t.id} is not merged into ${facts.head_ref} (${t.state})`);
    for (const d of r.differences) {
      // An approved plan that could not be read hides a dropped task: unknown is a no.
      const unknown = d.kind === "plan-changed" && d.detail.startsWith("the approved plan could not be read");
      if (BLOCKING_DIFFERENCES[d.kind]) reasons.push(`${BLOCKING_DIFFERENCES[d.kind]}: ${d.detail}`);
      else if (unknown) reasons.push(`task dropped: not known, ${d.detail}`);
      else notices.push(`${d.kind}: ${d.detail}`);
    }
  }
  return { landable: reasons.length === 0, refused: false, kind: "landing", spec: spec.id, reasons, notices };
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** The app whose `result` check is CI's (.github/workflows/ci.yml). */
const CI_APP = "github-actions";
/** What to do when gh fails under landable: the facts come from GitHub, never from a file the agent writes. */
const GH_FIX_LANDABLE = "Install the GitHub CLI and sign in (gh auth login), then run landable again.";

const FACTS_FIX = "Run landable again; if GitHub keeps answering in another shape, a person reads the pull request on GitHub.";

/**
 * The facts of pull request `n`, read through gh: the pull request, which must be open, then the check runs named `result`
 * on its head. Only GitHub Actions' runs count (another app may name a check `result` too); every one of them must have
 * completed with success for `result` to be "success", a completed one that did not is its conclusion, and none, or one still
 * running, is null.
 */
export async function pullFacts(gh, n, { landing: dev = null, home = null } = {}) {
  const pull = await gh.get(`/pulls/${n}`);
  if (
    !isObj(pull) ||
    pull.number !== n ||
    typeof pull.state !== "string" ||
    !isObj(pull.base) ||
    typeof pull.base.ref !== "string" ||
    !isObj(pull.head) ||
    typeof pull.head.ref !== "string" ||
    typeof pull.head.sha !== "string" ||
    !SHA40.test(pull.head.sha)
  )
    throw new FactoryError(
      `gh api /pulls/${n} did not answer pull request ${n} with a state, a base ref, a head ref and a head commit`,
      FACTS_FIX,
    );
  if (pull.state !== "open")
    throw new FactoryError(
      `pull request ${n} is ${pull.state}, not open`,
      "Only an open pull request merges; a closed one is never landable.",
    );
  const sha = pull.head.sha;
  const result = await resultOf(gh, sha);
  const facts = { number: n, base_ref: pull.base.ref, head_ref: pull.head.ref, head_sha: sha, result };
  return dev !== null && pull.base.ref === dev ? { ...facts, default_protection: await protectionOf(gh, home) } : facts;
}

/**
 * CI's `result` on commit `sha`, read through gh and validated: "success" when every run of GitHub Actions' check named
 * `result` completed with success; the conclusion of one that completed otherwise; null when there is none or one is still
 * running. Only GitHub Actions' runs count (another app may name a check `result` too). Used by `landable` and `promotion`.
 */
export async function resultOf(gh, sha) {
  const runs = await gh.get(`/commits/${sha}/check-runs?check_name=result&per_page=100`);
  if (
    !isObj(runs) ||
    !Array.isArray(runs.check_runs) ||
    !runs.check_runs.every(
      (r) =>
        isObj(r) &&
        Number.isInteger(r.id) &&
        typeof r.name === "string" &&
        typeof r.status === "string" &&
        (r.conclusion === null || typeof r.conclusion === "string") &&
        isObj(r.app) &&
        typeof r.app.slug === "string",
    )
  )
    throw new FactoryError(
      `gh api /commits/${sha}/check-runs did not answer a list of check runs with an id, a name, a status, a conclusion and an app`,
      FACTS_FIX,
    );
  // Every run of CI's `result` on the head (a re-run adds one) must have succeeded: one failure is a failure, whatever came
  // after it. A run still in progress has no conclusion yet.
  const ours = runs.check_runs.filter((r) => r.name === "result" && r.app.slug === CI_APP);
  const failed = ours.find((r) => r.status === "completed" && r.conclusion && r.conclusion !== "success");
  const done = ours.length > 0 && ours.every((r) => r.status === "completed" && r.conclusion === "success");
  return failed ? failed.conclusion : done ? "success" : null;
}

/**
 * Does the default branch `home` require a pull request? { pull_request: boolean }. Asked of GitHub's rules for the branch
 * (rulesets) first, then of its classic branch protection. Only a validated answer that shows a pull request rule counts: a
 * 404, an error (no admin rights to read protection, say) or an answer in another shape is { pull_request: false }.
 */
export async function protectionOf(gh, home) {
  const ask = async (p) => {
    try {
      return await gh.get(p);
    } catch (e) {
      if (!(e instanceof FactoryError)) throw e;
      return null;
    }
  };
  const rules = await ask(`/rules/branches/${home}`);
  if (Array.isArray(rules) && rules.some((r) => isObj(r) && r.type === "pull_request")) return { pull_request: true };
  const classic = await ask(`/branches/${home}/protection`);
  return { pull_request: isObj(classic) && isObj(classic.required_pull_request_reviews) };
}

const LANDABLE_USAGE =
  "usage: npm run factory -- landable --pr <n> [--facts <file>] [--evidence <file>] [--review-root <dir>]… [--json]";

/**
 * `landable --pr <n> [--facts <file>] [--evidence <file>] [--review-root <dir>]… [--json]`: exit 0 only for yes. Never
 * merges anything. The kind of pull request is chosen by its base, in this order: the default branch is refused before
 * anything else is read; a build branch is a task's pull request (landable, one --review-root at most); the landing branch
 * is a finished build's (landing, every --review-root as report reads them); any other base is a no that names it.
 */
export async function runLandable(root, args, out, deps = {}) {
  const a = parseArgs(args, ["--pr", "--facts", "--evidence", "--review-root"], ["--json"], {
    needsId: false,
    multi: ["--review-root"],
  });
  const usage = (why) => {
    out.err(`landable: ${why}\n${LANDABLE_USAGE}`);
    return 2;
  };
  if (a.usage) return usage(a.usage);
  if (a.opt["--pr"] === undefined) return usage("landable needs --pr <n>");
  if (!/^[1-9]\d*$/.test(a.opt["--pr"])) return usage(`--pr must be a pull request number (got ${a.opt["--pr"]})`);
  const n = Number(a.opt["--pr"]);
  const { default: home, landing: dev } = branchesFor(root);
  let facts;
  if (a.opt["--facts"] !== undefined) {
    const file = a.opt["--facts"];
    facts = readJson(root, file, null);
    if (facts === null) throw new FactoryError(`${file} is missing`, LANDABLE_FIX);
    const bad = factsProblems(facts);
    if (bad.length) throw new FactoryError(`${file} is not a pull request's facts: ${bad.join("; ")}`, LANDABLE_FIX);
    if (facts.number !== n)
      throw new FactoryError(`${file} is the facts of pull request ${facts.number}, not ${n}`, LANDABLE_FIX);
  } else facts = await pullFacts(ghClient({ run: deps.run, cwd: root, fix: GH_FIX_LANDABLE }), n, { landing: dev, home });
  const given = a.opt["--review-root"] ?? [];
  let r;
  if (facts.base_ref !== home && facts.base_ref === dev)
    r = await landing(facts, {
      root,
      evidence: (id) => evidenceSource(root, id, a.opt["--evidence"], deps)(),
      reviewRoots: given.length
        ? given.map((g) => ({ dir: path.resolve(root, g), where: g }))
        : [{ dir: root, where: "the repository root" }],
    });
  else {
    if (given.length > 1 && facts.base_ref !== home)
      return usage("a task's pull request is read with one --review-root (the builder's worktree)");
    r = landable(facts, { root, reviewRoot: path.resolve(root, given[0] ?? ".") });
  }
  const what = r.kind === "landing" ? (r.spec ? `, the build of spec ${r.spec}` : "") : r.task ? `, task ${r.task}` : "";
  if (a.opt["--json"]) out.log(JSON.stringify({ pr: n, head_sha: facts.head_sha, ...r }));
  else
    (r.landable ? out.log : out.err)(
      [
        `landable: ${r.landable ? "yes" : r.refused ? "no (refused)" : "no"}`,
        `  pull request ${n}: ${facts.head_ref} (${facts.head_sha.slice(0, 7)}) into ${facts.base_ref}${what}`,
        `  head_sha: ${facts.head_sha}`,
        ...r.reasons.map((x) => `  x ${x}`),
        ...(r.notices ?? []).map((x) => (x === NOT_CHECKED ? `  note: ${x}` : `  notice: ${x}`)),
      ].join("\n"),
    );
  return r.landable ? 0 : 1;
}

// ---------------------------------------------------------------------------------------------------------------------
// factory report (AC-010)

/** The ids of a tasks.yaml text in order, or null when it cannot be read as a list of tasks with ids. */
function taskIds(text) {
  if (text === null) return null;
  let data;
  try {
    data = YAML.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(data) || !data.every((t) => isObj(t) && typeof t.id === "string")) return null;
  return data.map((t) => t.id);
}

/** The tasks of `dir` at git `ref`, validated as loadTasks validates the working tree's. */
function tasksAt(root, ref, dir) {
  const rel = `${dir}/tasks.yaml`;
  const text = readAtRef(root, ref, rel);
  if (text === null) throw new FactoryError(`${rel} is missing at ${ref}`, `Plan the spec first: /plan-spec ${dir.slice(6, 9)}.`);
  let tasks;
  try {
    tasks = YAML.parse(text);
  } catch (e) {
    throw new FactoryError(`${rel} at ${ref} is not valid YAML: ${e.message}`, `Fix ${rel}.`);
  }
  const problems = schemaProblems("tasks", tasks).map((p) => `${rel} at ${ref} ${p}`);
  if (problems.length) throw new FactoryError(problems.join("; "), `Fix ${rel}.`);
  return tasks;
}

/**
 * How the plan and tasks at git `ref` differ from the ones the approval covered, read at the record's commit: as
 * approval.mjs's planDrift does for the working tree. { known: true, changed: [paths] } or { known: false, reason }.
 */
function planDriftAt(root, a, dir, ref) {
  if (!commitExists(root, a.commit))
    return { known: false, reason: `commit ${a.commit.slice(0, 7)} is not in this repository (fetch it to compare the plan)` };
  if (planHashAt(root, a.commit, dir) !== a.plan_hash)
    return { known: false, reason: `the plan and tasks at commit ${a.commit.slice(0, 7)} do not match the record's plan_hash` };
  const lf = (t) => (t === null ? null : t.replace(/\r\n/g, "\n"));
  const changed = PLAN_FILES.map((f) => `${dir}/${f}`).filter((rel) => {
    const now = lf(readAtRef(root, ref, rel));
    return now === null || now !== lf(readAtRef(root, a.commit, rel));
  });
  return { known: true, changed };
}

/** The landing branch as origin has it, or null when it is not in the repository. */
function landingRef(root) {
  const ref = `refs/remotes/origin/${branchesFor(root).landing}`;
  return commitExists(root, ref) ? ref : null;
}

/** Criteria ids (`NNN/AC-xxx`) with a test tagged for them in the test globs of the tree at git `ref`. */
function taggedCriteria(root, ref) {
  const tagged = new Set();
  const files = (tryGit(root, ["ls-tree", "-r", "--name-only", ref]) ?? "").split("\n").filter(isTestFile);
  for (const file of files)
    for (const t of parseAcTests(readAtRef(root, ref, file) ?? "")) for (const ac of t.acs) tagged.add(ac);
  return tagged;
}

/**
 * Open findings of the merged tasks, from 088's review state in each of `roots` ({ dir, where }); a task's latest review is
 * the newest of its reviews in any of them. Unknown is reported, never left out: no review, a state that cannot be read, a
 * review that did not run, and a pass that is not of the merged commit (its head is not on the build branch at `tip`, or
 * its commits do not name the task).
 */
function openFindings(root, spec, merged, roots, tip) {
  const nnn = spec.id;
  const diffs = [];
  const unknown = (t, why) => diffs.push({ kind: "finding-open", detail: `${t}: ${why}, so its open findings are not known` });
  const states = [];
  const unread = [];
  for (const r of roots) {
    if (!existsSync(path.join(r.dir, REVIEW_STATE))) continue;
    try {
      states.push(loadState(r.dir));
    } catch (e) {
      if (!(e instanceof FactoryError)) throw e;
      unread.push(e.message);
    }
  }
  const wheres = roots.map((r) => r.where).join(", ");
  for (const t of merged) {
    const key = `${nnn}/${t}`;
    if (unread.length) {
      unknown(t, `its review state was not found (${unread.join("; ")})`);
      continue;
    }
    const latest = states
      .map((st) => (st[key] ?? []).at(-1))
      .filter(Boolean)
      .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0))
      .at(-1);
    if (!latest)
      unknown(t, `its review state was not found (${states.length ? `no review of ${key}` : `no ${REVIEW_STATE}`} in ${wheres})`);
    else if (latest.result === "not-run") unknown(t, `its latest review did not run (${latest.reason ?? "no reason"})`);
    else if (latest.result === "blocking")
      for (const text of latest.blocking.length ? latest.blocking : ["a CRITICAL or HIGH finding (counted, not quoted)"])
        diffs.push({ kind: "finding-open", detail: `${t}: ${text}` });
    else {
      const ofTask =
        isAncestor(root, latest.head, tip) &&
        commitExists(root, latest.base) &&
        mergedTasks(root, spec, { branch: latest.head, since: latest.base }).includes(t);
      if (!ofTask) unknown(t, `the review on record (${latest.head.slice(0, 7)}) is not of the merged commit`);
    }
  }
  return diffs;
}

/**
 * The report of spec `id`'s build: { spec, tasks: [{ id, state }], differences: [{ kind, detail }], pull_url, stop }, the
 * shape `reportProblems` accepts, or { refused: reason, owners } without an approval that covers a plan. Differences are in
 * the order of DIFFERENCE_KINDS. The approved plan is read at the approved commit; the tasks, the plan and the tests now are
 * read at the build branch (HEAD when there is none yet); the files changed are those from the approved commit to the build
 * branch. The spec itself (its criteria, and the hash the approval is checked against) can only be read from the checkout,
 * so the checkout must be the build branch's tip: anything else is refused, never reported on.
 * @param {string} root @param {string} id
 * @param {{ evidence: unknown, branch?: string, pullUrl?: string|null, reviewRoots?: Array<{ dir: string, where: string }> }} o
 */
export async function report(root, id, { evidence, branch: given, pullUrl = null, reviewRoots } = {}) {
  const nnn = normalizeId(id);
  const spec = loadSpec(root, nnn);
  const { a, who, refused, since } = await coveringApproval(root, spec, evidence);
  if (refused) return { spec: nnn, refused, owners: who.where };
  const stop = stopOf(root, spec, given);
  if (stop?.malformed)
    throw new FactoryError(
      `${stopFile(spec)} is malformed: ${stop.problems.join("; ")}`,
      `A person fixes or deletes ${stopFile(spec)}.`,
    );
  const branch = branchFor(root, spec, given);
  const ref = branch ?? "HEAD";
  if (branch !== null) {
    const head = shaOf(root, "HEAD");
    const tip = shaOf(root, branch);
    const local = given ?? buildBranch(spec);
    if (head !== tip)
      throw new FactoryError(
        `the checkout (HEAD ${head.slice(0, 7)}) is not the tip of the build branch ${branch} (${tip.slice(0, 7)}); report reads the spec from the checkout, so it would report on another tree`,
        `git switch ${local}${branch === `origin/${local}` ? ` && git merge --ff-only ${branch}` : ""}, then run report again.`,
      );
  }
  const tasks = tasksAt(root, ref, spec.dir);
  const merged = mergedTasks(root, spec, { branch, since });
  const asides = asideAt(root, spec, ref);
  const left = notBuilt(
    tasks,
    merged,
    asides.map((x) => x.task),
  );
  const next = nextTasks(tasks, merged, left.aside);
  const states = tasks.map((t) => ({
    id: t.id,
    state: merged.includes(t.id)
      ? "merged"
      : left.aside.includes(t.id)
        ? "set-aside"
        : next.tasks.includes(t.id)
          ? "ready"
          : "waiting",
  }));

  const differences = [];
  const add = (kind, detail) => differences.push({ kind, detail });
  const short = a.commit.slice(0, 7);
  // First what the owner most needs to see (spec 094): the spec's own changes, what was not built, and tests that lost lines.
  for (const c of a.changes)
    add(
      "spec-changed",
      `${c.criteria.join("; ")}. Why: ${c.why}. Undo it with git revert ${c.commit.slice(0, 7)}, then compile ${nnn} --draft`,
    );
  for (const id of left.aside) {
    const x = asides.find((y) => y.task === id);
    add("task-set-aside", `${id} was not built (${x.reason}): ${x.detail}`);
  }
  for (const w of left.waiting) add("task-set-aside", `${w.id} was not built: it waits on ${w.on.join(", ")}`);
  const unbuilt = [...left.aside, ...left.waiting.map((w) => w.id)];
  const tagged = taggedCriteria(root, ref);
  const untested = spec.acs.filter((ac) => !tagged.has(`${nnn}/${ac.id}`));
  const isUnbuilt = (ac) => tasks.some((t) => unbuilt.includes(t.id) && (t.acs ?? []).includes(ac.id));
  for (const ac of untested.filter(isUnbuilt)) add("criterion-not-built", `${nnn}/${ac.id}: ${ac.text}`);
  if (branch !== null)
    for (const t of testChanges(root, {
      since: a.commit,
      branch,
      landing: landingRef(root),
      tasksOf: (from, to) => mergedTasks(root, spec, { branch: to, since: from }),
    }))
      add("test-changed", `${t.path}: ${t.detail}`);

  const tasksRel = `${spec.dir}/tasks.yaml`;
  const before = taskIds(readAtRef(root, a.commit, tasksRel));
  const now = tasks.map((t) => t.id);
  if (before === null) add("plan-changed", `the approved plan could not be read: ${tasksRel} at ${short} is not a list of tasks`);
  else {
    for (const t of now.filter((x) => !before.includes(x)))
      add("task-added", `${t} is in ${tasksRel} but not in the approved plan`);
    for (const t of before.filter((x) => !now.includes(x)))
      add("task-dropped", `${t} is in the approved plan (${short}) but not in ${tasksRel}`);
    const kept = now.filter((x) => before.includes(x));
    const keptBefore = before.filter((x) => now.includes(x));
    if (kept.join() !== keptBefore.join())
      add("task-reordered", `the tasks are now in the order ${kept.join(", ")}; the approved plan had ${keptBefore.join(", ")}`);
  }
  const drift = planDriftAt(root, a, spec.dir, ref);
  if (!drift.known) add("plan-changed", `the approved plan could not be read: ${drift.reason}`);
  else for (const rel of drift.changed) add("plan-changed", `${rel} changed since the approval (${short})`);
  if (branch !== null)
    for (const f of changedFiles(root, a.commit, branch)) {
      // This spec's own folder is the plan and the build's records (compared above); another spec's folder, or
      // specs/approvals.json, is a change like any other.
      if (isHousekeeping(f.path) || f.path.startsWith(`${spec.dir}/`)) continue;
      const named = tasks.some((t) => matchAny(t.files ?? [], f.path) || (f.oldPath && matchAny(t.files ?? [], f.oldPath)));
      if (!named) add("file-outside-tasks", `${f.path} changed on ${branch} since the approval and no task names it`);
    }
  for (const ac of untested.filter((x) => !isUnbuilt(x)))
    add("criterion-untested", `${nnn}/${ac.id} has no test tagged @ac ${nnn}/${ac.id}`);
  const roots = reviewRoots ?? [{ dir: root, where: "the repository root" }];
  differences.push(...openFindings(root, spec, merged, roots, branch === null ? null : shaOf(root, branch)));

  return {
    spec: nnn,
    tasks: states,
    differences,
    pull_url: pullUrl,
    stop,
    merged,
    not_built: unbuilt,
    branch,
    owners: who.where,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// factory report NNN --notify (spec 092, AC-006)

/** Text from a file as one plain line: control characters, line and paragraph separators become one space. */
export const oneLine = (v) =>
  String(v)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();

/**
 * The address of the result page in `specs/<dir>/page.json`: { url } when the file is a JSON object whose `url` is an https
 * address with no space or control character in it, else { missing: why }.
 */
export function pageAddress(root, dir) {
  return pageOf(readText(root, `${dir}/page.json`), `${dir}/page.json`);
}
/** The same, as committed at git `ref`. */
export const pageAt = (root, dir, ref) => pageOf(readAtRef(root, ref, `${dir}/page.json`), `${dir}/page.json`);

function pageOf(text, rel) {
  if (text === null) return { missing: `${rel} is missing` };
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { missing: `${rel} is not valid JSON` };
  }
  if (!isObj(data) || typeof data.url !== "string") return { missing: `${rel} has no url` };
  let u;
  try {
    u = new URL(data.url);
  } catch {
    u = null;
  }
  // eslint-disable-next-line no-control-regex
  if (u === null || u.protocol !== "https:" || /[\s\u0000-\u001f\u007f-\u009f]/.test(data.url))
    return { missing: `${rel} has no https address in url` };
  return { url: data.url };
}

/**
 * The message to the owner about spec `id`'s build, at most three plain lines: `spec NNN: <title>`; what happened, `stopped:
 * <reason> at <task>` (a stop wherever `next` reads one, said before anything else), `landed on <landing>` (the build
 * branch's tip is contained in origin's landing branch), or `not landed: <where it stands>`; and `result page: <address>`
 * from page.json, or `no result page: <why>`. Formats only: it sends nothing and needs no approval evidence.
 */
export function notifyLines(root, id) {
  const spec = loadSpec(root, normalizeId(id));
  const title = oneLine(spec.frontmatter.title ?? "");
  const { landing: dev } = branchesFor(root);
  const stop = stopOf(root, spec);
  let what;
  if (stop?.malformed) what = `stopped: ${stopFile(spec)} is malformed`;
  else if (stop) what = `stopped: ${oneLine(stop.reason)} at ${oneLine(stop.task)}`;
  else what = landedLine(root, spec, dev);
  const page = pageAddress(root, spec.dir);
  return [
    `spec ${spec.id}: ${title || "(no title)"}`,
    what,
    page.url ? `result page: ${page.url}` : `no result page: ${page.missing}`,
  ];
}

/** The commits at `ref` that the default branch lacks and that record a change of `spec` (`Spec-Change: NNN …`). */
function specChangeCommits(root, spec, ref) {
  const home = defaultRef(root);
  if (!commitExists(root, home)) return [];
  return trailers(root, home, ref).filter(
    (t) => t.key.toLowerCase() === "spec-change" && t.value.split(/\s+/)[0].padStart(3, "0") === spec.id,
  );
}

/** `landed on <dev>`, or `not landed: …` saying where the build branch stands against origin's landing branch. */
function landedLine(root, spec, dev) {
  const name = buildBranch(spec);
  let ref;
  try {
    ref = buildRef(root, name);
  } catch (e) {
    if (!(e instanceof FactoryError)) throw e;
    return `not landed: ${oneLine(e.message)}`;
  }
  if (ref === null) return `not landed: there is no build branch ${name} yet`;
  const target = `refs/remotes/origin/${dev}`;
  if (!commitExists(root, target)) return `not landed: origin/${dev} is not in this repository (git fetch origin)`;
  const tip = shaOf(root, ref);
  if (!isAncestor(root, tip, target)) return `not landed: ${ref} (${tip.slice(0, 7)}) is not on origin/${dev} yet`;
  // What the owner reads first at the end (spec 094): how many tasks were not built, and spec changes there are to read.
  const n = (k, what) => (k === 0 ? [] : [`${k} ${what}${k === 1 ? "" : "s"}`]);
  const aside = asideAt(root, spec, ref).length;
  const changes = specChangeCommits(root, spec, ref).length;
  const more = [...n(changes, "spec change"), ...(aside ? [`${n(aside, "task")[0]} set aside`] : [])];
  return `landed on ${dev}${more.length ? ` (${more.join(", ")})` : ""}`;
}

const REPORT_USAGE =
  "usage: npm run factory -- report NNN [--json] [--evidence <file>] [--branch <ref>] [--pull-url <url>] [--review-root <dir>]…\n       npm run factory -- report NNN --notify";

/** `report NNN …`: exit 0 with no difference and no stop, 1 otherwise and when refused. */
export async function runReport(root, args, out, deps = {}) {
  const a = parseArgs(args, ["--evidence", "--branch", "--pull-url", "--review-root"], ["--json", "--notify"], {
    multi: ["--review-root"],
  });
  const usage = (why) => {
    out.err(`report: ${why}\n${REPORT_USAGE}`);
    return 2;
  };
  if (a.usage) return usage(a.usage);
  if (a.opt["--notify"]) {
    const other = Object.keys(a.opt).filter((k) => k !== "--notify");
    if (other.length) return usage(`--notify takes no other option (got ${other.join(", ")})`);
    out.log(notifyLines(root, a.id).join("\n"));
    return 0;
  }
  const pullUrl = a.opt["--pull-url"] ?? null;
  if (pullUrl !== null && !PULL_URL.test(pullUrl))
    return usage(`--pull-url must be a GitHub pull request URL, https://github.com/<owner>/<repo>/pull/<n> (got ${pullUrl})`);
  const given = a.opt["--review-root"] ?? [];
  const r = await report(root, a.id, {
    evidence: evidenceSource(root, a.id, a.opt["--evidence"], deps),
    branch: a.opt["--branch"],
    pullUrl,
    reviewRoots: given.length
      ? given.map((g) => ({ dir: path.resolve(root, g), where: g }))
      : [{ dir: root, where: "the repository root" }],
  });
  if (r.refused) {
    if (a.opt["--json"]) out.log(JSON.stringify({ spec: r.spec, refused: r.refused }));
    else
      out.err(
        [`report ${r.spec}: REFUSED`, `  x ${r.refused}`, `    fix: ${FIX_APPROVAL(r.spec)}`, `  owners: ${r.owners}`].join("\n"),
      );
    return 1;
  }
  const ok = r.differences.length === 0 && r.stop === null;
  if (a.opt["--json"]) {
    const { spec, tasks, differences, pull_url, stop } = r;
    out.log(JSON.stringify({ spec, tasks, differences, pull_url, stop }));
  } else
    (ok ? out.log : out.err)(
      [
        `report ${r.spec}: ${r.merged.length} of ${r.tasks.length} task(s) merged on ${r.branch ?? "no build branch yet"}`,
        ...r.tasks.map((t) => `  ${t.id} ${t.state}`),
        ...(r.stop ? [`  STOPPED (${r.stop.reason}) at ${r.stop.task}: ${r.stop.detail}`] : []),
        ...(r.differences.length
          ? [
              `  ${r.differences.length} difference(s) from the approved plan:`,
              ...r.differences.map((d) => `  - ${d.kind}: ${d.detail}`),
            ]
          : ["  no differences from the approved plan"]),
      ].join("\n"),
    );
  return ok ? 0 : 1;
}
