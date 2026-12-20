// The build of an approved spec, task by task, on its build branch (spec 091). Everything here is read from git and the
// spec's folder; there is no state file of the build's own.
//   factory next NNN   the task(s) to build next, `done`, the stop that blocks the build, or a refusal (AC-008, AC-012)
//   factory stop NNN   record why the build stopped, in specs/NNN-slug/stop.json (AC-012); a person clears it by deleting it
// The build branch is `b/<spec folder>`, cut from the approved commit. A task is merged when a commit on the build branch after
// the approved commit carries `Spec: NNN` and `Task: T-xxx` (or `Task: NNN/T-xxx`).
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { OWNERS_FILE, approvalFromEvidence, loadOwners } from "./approval.mjs";
import { fetchEvidence } from "./approval-github.mjs";
import { STOP_REASONS, evidenceProblems, stopProblems } from "./present.mjs";
import { ghClient } from "./lib/gh.mjs";
import { globBase, matchGlob } from "./lib/glob.mjs";
import { FactoryError, readJson, readText, trailers, tryGit } from "./lib/repo.mjs";
import { loadSpec, loadTasks, normalizeId } from "./lib/spec.mjs";

/** Rule ids; each has a negative test tagged `@guard build/<id>` (doctor checks). */
export const RULES = ["plan-covered", "stop-blocks"];
export { STOP_REASONS };

/** The default branch, where the owners are read when it exists. */
export const DEFAULT_REF = "origin/main";
const MAX_PULLS = 10;

/** The build branch of a spec: `b/<spec folder name>`, e.g. b/091-plan-page-one-approval-one-merge. */
export const buildBranch = (spec) => `b/${path.posix.basename(spec.dir)}`;
/** The stop file of a spec, repo-relative. */
export const stopFile = (spec) => `${spec.dir}/stop.json`;

const commitExists = (root, ref) => tryGit(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !== null;

/**
 * The tasks of `spec` merged into the build branch: a commit reachable from `branch` and not from `since` (the approved
 * commit) that carries a `Spec:` trailer naming the spec and a `Task:` trailer naming the task, as `T-001` or `NNN/T-001`.
 * A qualified trailer for another spec does not count. Sorted ids; [] when there is no build branch (`branch` null).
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
  for (const { specs, tasks } of byCommit.values()) {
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
 * What to build next, from the plan's tasks (tasks.yaml order) and the merged ids. Pure.
 * { state: "done", tasks: [] } when every task is merged; otherwise { state: "next", tasks: [ids] }: the first unmerged task
 * whose depends_on are all merged, then each further ready task, in order, while the first and it are `parallel: true` and
 * no file glob of it is shared with a chosen task's. None ready and not all merged (a cycle, or a dependency on a task the
 * plan does not have) is a FactoryError naming each waiting task and what it waits on.
 * @param {Array<{ id: string, depends_on?: string[], parallel?: boolean, files?: string[] }>} tasks @param {string[]} merged
 */
export function nextTasks(tasks, merged) {
  const done = new Set(merged);
  const open = tasks.filter((t) => !done.has(t.id));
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
 * The stop of a spec: null when there is no stop file, the stop when it is well formed, or { malformed: true, problems }.
 * A stop is { spec, reason, task, detail, at }, reason one of STOP_REASONS.
 * @param {string} root @param {{ id: string, dir: string }} spec
 */
export function readStop(root, spec) {
  const rel = stopFile(spec);
  if (readText(root, rel) === null) return null;
  let data;
  try {
    data = readJson(root, rel, null);
  } catch (e) {
    return { malformed: true, problems: [e.message] };
  }
  const problems = stopProblems(data);
  if (problems.length === 0 && data.spec !== spec.id) problems.push(`stop.spec must be "${spec.id}"`);
  return problems.length ? { malformed: true, problems } : data;
}

/** The pull requests that may hold the approval of spec `id`: those of the commits that last changed its spec and its plan. */
export async function specPulls(gh, root, id, ref = "HEAD") {
  const dir = (tryGit(root, ["ls-tree", "-d", "--name-only", `${ref}:specs`]) ?? "")
    .split("\n")
    .find((d) => d.startsWith(`${id}-`));
  if (!dir) return [];
  const numbers = new Set();
  for (const files of [
    ["spec.md", "acceptance.feature"],
    ["plan.md", "tasks.yaml"],
  ]) {
    const sha = tryGit(root, ["log", "-1", "--format=%H", ref, "--", ...files.map((f) => `specs/${dir}/${f}`)])?.trim();
    if (!sha) continue;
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
  return [...numbers].slice(0, MAX_PULLS);
}

const FIX_APPROVAL = (id) =>
  `An owner comments 'approve spec ${id}' on the pull request that holds the plan (plan.md and tasks.yaml); the record then covers the plan.`;

/** The build branch to read: --branch, else the local build branch, else origin's, else null (nothing merged yet). */
function branchFor(root, spec, given) {
  if (given !== undefined) {
    if (!commitExists(root, given))
      throw new FactoryError(`--branch '${given}' does not exist`, "Fetch it, or name another ref.");
    return given;
  }
  const local = buildBranch(spec);
  if (commitExists(root, `refs/heads/${local}`)) return local;
  if (commitExists(root, `origin/${local}`)) return `origin/${local}`;
  return null;
}

/** The owners, from the default branch when it exists, else the working tree; and where they were read. */
function owners(root) {
  const ref = commitExists(root, DEFAULT_REF) ? DEFAULT_REF : null;
  const { owners: list, problems } = loadOwners(root, ref);
  if (problems.length) throw new FactoryError(problems.join("; "), `List the owners' GitHub logins in ${OWNERS_FILE}.`);
  return { owners: list, where: ref ? `${OWNERS_FILE} at ${ref}` : `${OWNERS_FILE} in the working tree` };
}

/**
 * Where the build of spec `id` stands: { spec, state: next|done|stopped|refused, tasks, merged, stop?, reason?, branch?,
 * owners? }. `evidence` is the approval evidence (the JSON `approval check` reads), or a function that fetches it.
 */
export async function nextState(root, id, { evidence, branch: given } = {}) {
  const nnn = normalizeId(id);
  const spec = loadSpec(root, nnn);
  const stop = readStop(root, spec);
  if (stop !== null) return { spec: nnn, state: "stopped", tasks: [], merged: [], stop };
  const ev = typeof evidence === "function" ? await evidence() : evidence;
  const problems = evidenceProblems(ev);
  if (problems.length)
    throw new FactoryError(
      `the evidence is not approval evidence: ${problems.join("; ")}`,
      "Pass the JSON that `approval evidence` writes and `approval check --evidence` reads.",
    );
  const who = owners(root);
  const a = approvalFromEvidence(ev, { id: nnn, hash: spec.sha, owners: who.owners });
  const refused = (reason) => ({ spec: nnn, state: "refused", tasks: [], merged: [], reason, owners: who.where });
  if (!a.ok) return refused(`spec ${nnn} is not approved: ${a.reasons.join("; ")}`);
  if (a.plan_hash === null) return refused(`the approval of spec ${nnn} does not cover a plan (its record has no plan_hash)`);
  if (typeof a.commit !== "string" || !/^[0-9a-f]{7,40}$/.test(a.commit))
    return refused(`the approval record of spec ${nnn} names no commit`);
  const { tasks, problems: taskProblems } = loadTasks(root, spec.dir);
  if (taskProblems.length) throw new FactoryError(taskProblems.join("; "), `Fix ${spec.dir}/tasks.yaml.`);
  const branch = branchFor(root, spec, given);
  const merged = mergedTasks(root, spec, { branch, since: a.commit });
  const next = nextTasks(tasks, merged);
  return { spec: nnn, state: next.state, tasks: next.tasks, merged, branch, owners: who.where };
}

/** Options of the form `--name value` (each at most once) and bare flags; { usage } on anything else. */
function parseArgs(args, valued, flags) {
  const ids = [];
  const opt = {};
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (valued.includes(a) || flags.includes(a)) {
      if (opt[a] !== undefined) return { usage: `${a} is given twice` };
      if (flags.includes(a)) opt[a] = true;
      else if (args[k + 1] === undefined || args[k + 1].startsWith("--")) return { usage: `${a} needs a value` };
      else opt[a] = args[++k];
    } else if (a.startsWith("-")) return { usage: `unknown argument '${a}'` };
    else ids.push(a);
  }
  if (ids.length !== 1) return { usage: "give one spec number" };
  if (!/^\d{1,3}$/.test(ids[0])) return { usage: `'${ids[0]}' is not a spec number` };
  return { id: ids[0].padStart(3, "0"), opt };
}

const NEXT_USAGE = "usage: npm run factory -- next NNN [--evidence <file>] [--branch <ref>] [--json]";
const STOP_USAGE = `usage: npm run factory -- stop NNN --reason <${STOP_REASONS.join("|")}> --task T-xxx --detail <text>`;

/** Human lines for a state. */
function nextLines(s, dir) {
  if (s.state === "stopped") {
    const clear = `  a person clears it by deleting ${dir}/stop.json`;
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
  const head = s.state === "done" ? `next ${s.spec}: done (every task is merged)` : `next ${s.spec}: ${s.tasks.join(" ")}`;
  return [
    head,
    `  merged: ${s.merged.join(", ") || "(none)"}`,
    `  build branch: ${s.branch ?? "no build branch yet (nothing merged)"}`,
    `  owners: ${s.owners}`,
  ];
}

/** `next NNN [--evidence <file>] [--branch <ref>] [--json]`: exit 0 for next and done, 1 for stopped and refused. */
export async function runNext(root, args, out, deps = {}) {
  const a = parseArgs(args, ["--evidence", "--branch"], ["--json"]);
  if (a.usage) {
    out.err(`next: ${a.usage}\n${NEXT_USAGE}`);
    return 2;
  }
  const file = a.opt["--evidence"];
  const evidence = file
    ? () => {
        const data = readJson(root, file, null);
        if (data === null) throw new FactoryError(`${file} is missing`, "Write it: npm run factory -- approval evidence …");
        return data;
      }
    : async () => {
        const gh = ghClient({ run: deps.run, cwd: root });
        return fetchEvidence(gh, await specPulls(gh, root, a.id, "HEAD"));
      };
  const s = await nextState(root, a.id, { evidence, branch: a.opt["--branch"] });
  const ok = s.state === "next" || s.state === "done";
  if (a.opt["--json"]) {
    const { spec, state, tasks, merged, stop, reason } = s;
    out.log(JSON.stringify({ spec, state, tasks, merged, ...(stop ? { stop } : {}), ...(reason ? { reason } : {}) }));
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
  const existing = readStop(root, spec);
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
