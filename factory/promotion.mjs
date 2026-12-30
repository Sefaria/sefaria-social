// `npm run factory -- promotion [--facts <file>] [--json]` (spec 092, AC-007): what a promotion of the landing branch (dev)
// to the default branch (main) would carry, and whether it is ready. It reads git and GitHub; it merges nothing and opens
// nothing: a person opens and merges the pull request from the landing branch to the default branch.
//   specs     the specs named by `Spec:` trailers in origin/<default>..origin/<landing>, each with the tasks its commits name
//             (`Task: NNN/T-xxx` for that spec, or `Task: T-xxx` on a commit that names that spec alone)
//   result    CI's `result` on the landing branch's head (--facts in tests, else gh)
//   review    what the owner reads before promoting: for each spec, its changes recorded with `Spec-Change: NNN <why>`; and
//             every test of the default branch that lost lines on the landing branch
//   contains  whether the landing branch contains the default branch's head
// The branch names are factory/branches.json's (loadBranches, through branchesFor). Exit 1 when `result` did not pass or
// the default branch's head is not contained (rule promotion/ready).
import { branchesFor } from "./lib/branches.mjs";
import { ghClient } from "./lib/gh.mjs";
import { isTestFile } from "./lib/paths.mjs";
import { FactoryError, changedFiles, readJson, trailers, tryGit } from "./lib/repo.mjs";
import { lostTest } from "./risk-files.mjs";

/** Rule ids; each has a negative test tagged `@guard promotion/<id>` (doctor checks). */
export const RULES = ["ready"];

const SHA40 = /^[0-9a-f]{40}$/;
/** Only GitHub Actions' check named `result` is CI's. */
const CI_APP = "github-actions";
const USAGE = "usage: npm run factory -- promotion [--facts <file>] [--json]";
const FACTS_FIX =
  'Pass the facts of the landing branch\'s head: { "branch": "<landing>", "head_sha": "<40 hex>", "result": "success"|"<conclusion>"|null }.';
const GH_FIX = "Install the GitHub CLI and sign in (gh auth login), then run promotion again.";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Text from a commit message as one line, with no control character in it. */
export const oneLine = (v) =>
  String(v)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();

/** What is wrong with promotion facts { branch, head_sha, result }, each problem naming its field. */
export function promotionFactsProblems(f) {
  if (!isObj(f)) return ["the facts must be a JSON object"];
  const problems = [];
  if (typeof f.branch !== "string" || f.branch.trim() === "") problems.push("branch must be a non-empty text");
  if (typeof f.head_sha !== "string" || !SHA40.test(f.head_sha)) problems.push("head_sha must be a 40-character hex commit");
  if (!(f.result === null || (typeof f.result === "string" && f.result !== "")))
    problems.push("result must be the check's conclusion (a non-empty text) or null");
  return problems;
}

/**
 * CI's `result` on commit `sha`, read through gh and validated: "success" when every run of GitHub Actions' check named
 * `result` completed with success; the conclusion of one that completed otherwise; null when there is none or one is still
 * running. Only GitHub Actions' runs count (another app may name a check `result` too).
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
      GH_FIX,
    );
  // Every run of CI's `result` on the head (a re-run adds one) must have succeeded: one failure is a failure, whatever came
  // after it. A run still in progress has no conclusion yet.
  const ours = runs.check_runs.filter((r) => r.name === "result" && r.app.slug === CI_APP);
  const failed = ours.find((r) => r.status === "completed" && r.conclusion && r.conclusion !== "success");
  const done = ours.length > 0 && ours.every((r) => r.status === "completed" && r.conclusion === "success");
  return failed ? failed.conclusion : done ? "success" : null;
}

/**
 * The specs and their tasks named by the trailers of `base..head`: [{ spec: "NNN", tasks: ["T-xxx"] }], sorted. A task
 * qualified with a spec counts for that spec when its commit names that spec; an unqualified one counts for the commit's
 * spec only when the commit names exactly one.
 */
export function specsBetween(root, base, head) {
  const byCommit = new Map();
  for (const t of trailers(root, base, head)) {
    if (!byCommit.has(t.commit)) byCommit.set(t.commit, { specs: [], tasks: [] });
    const values = t.value.split(/[\s,]+/).filter(Boolean);
    const key = t.key.toLowerCase();
    if (key === "spec")
      byCommit.get(t.commit).specs.push(...values.filter((v) => /^\d{1,3}$/.test(v)).map((v) => v.padStart(3, "0")));
    if (key === "task") byCommit.get(t.commit).tasks.push(...values);
  }
  const specs = new Map();
  for (const { specs: named, tasks } of byCommit.values()) {
    for (const s of named) if (!specs.has(s)) specs.set(s, new Set());
    for (const v of tasks) {
      const m = v.match(/^(?:(\d{1,3})\/)?(T-\d{3})$/);
      if (!m) continue;
      const owner = m[1] !== undefined ? m[1].padStart(3, "0") : named.length === 1 ? named[0] : null;
      if (owner !== null && named.includes(owner)) specs.get(owner).add(m[2]);
    }
  }
  return [...specs.keys()].sort().map((spec) => ({ spec, tasks: [...specs.get(spec)].sort() }));
}

const isTestOrSnapshot = (p) => isTestFile(p) || /(^|\/)__snapshots__\//.test(p);

/** The tests (and snapshots) of `base` that lost lines or no longer run at `head`, from their merge base: [{ path, detail }]. */
function linesLost(root, base, head) {
  const detail = (f) => {
    if (f.status === "D") return "deleted";
    if (f.status === "R" && !isTestOrSnapshot(f.path)) return `renamed to ${f.path}, so it no longer runs`;
    return `${f.deleted} line(s) removed or changed`;
  };
  return changedFiles(root, base, head)
    .filter((f) => lostTest(f, isTestOrSnapshot))
    .map((f) => ({ path: f.oldPath ?? f.path, detail: detail(f) }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

/**
 * What the owner reads before a promotion: { specs: { NNN: { changes: [{ commit, why }] } }, tests: [{ path, detail }] }.
 * A spec's changes are the `Spec-Change: NNN <why>` trailers of `base..head`.
 */
export function finalReview(root, base, head, specs) {
  const named = trailers(root, base, head).filter((t) => t.key.toLowerCase() === "spec-change");
  const out = {};
  for (const { spec } of specs) {
    const changes = named
      .map((t) => ({ commit: t.commit, m: t.value.match(/^(\d{1,3})\s+(\S.*)$/) }))
      .filter(({ m }) => m && m[1].padStart(3, "0") === spec)
      .map(({ commit, m }) => ({ commit, why: oneLine(m[2]) }));
    out[spec] = { changes };
  }
  return { specs: out, tests: linesLost(root, base, head) };
}

/**
 * Where a promotion stands: { ready, default, landing, default_head, landing_head, specs, review, result, contains, reasons }.
 * `result(sha)` answers CI's conclusion on the landing branch's head `sha` (or null). Reasons are one line each,
 * with what to do. Throws a FactoryError when either branch is not in the repository as origin has it.
 */
export async function promotion(root, { result: resultFor }) {
  const { default: home, landing: dev } = branchesFor(root);
  const ref = (b) => {
    const sha = tryGit(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${b}^{commit}`]);
    if (sha === null) throw new FactoryError(`origin/${b} is not in this repository`, `Fetch it: git fetch origin ${b}.`);
    return sha.trim();
  };
  const homeHead = ref(home);
  const devHead = ref(dev);
  const specs = specsBetween(root, `origin/${home}`, `origin/${dev}`);
  const review = finalReview(root, `origin/${home}`, `origin/${dev}`, specs);
  const result = await resultFor(devHead);
  const contains = tryGit(root, ["merge-base", "--is-ancestor", homeHead, devHead]) !== null;
  const reasons = [];
  if (result !== "success")
    reasons.push(
      result === null
        ? `result did not pass on ${dev}'s head ${devHead.slice(0, 7)} (missing or still running): wait for CI's result on ${dev}, then run promotion again`
        : `result did not pass on ${dev}'s head ${devHead.slice(0, 7)} ('${result}'): fix ${dev} until CI's result passes on its head, then run promotion again`,
    );
  if (!contains)
    reasons.push(
      `${dev} does not contain ${home}'s head ${homeHead.slice(0, 7)}: merge ${home} into ${dev} (the build skill does it at the start of the next build), then run promotion again`,
    );
  return {
    ready: reasons.length === 0,
    default: home,
    landing: dev,
    default_head: homeHead,
    landing_head: devHead,
    specs,
    review,
    result,
    contains,
    reasons,
  };
}

/** `promotion [--facts <file>] [--json]`: exit 0 when ready, 1 when not, 2 on a usage error. Merges nothing. */
export async function runPromotion(root, args, out, deps = {}) {
  const opt = {};
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    const usage = (why) => {
      out.err(`promotion: ${why}\n${USAGE}`);
      return 2;
    };
    if (a === "--json" || a === "--facts") {
      if (opt[a] !== undefined) return usage(`${a} is given twice`);
      if (a === "--json") opt[a] = true;
      else if (args[k + 1] === undefined) return usage("--facts needs a value");
      else opt[a] = args[++k];
    } else return usage(`unexpected argument '${a}'`);
  }
  let resultFor;
  if (opt["--facts"] !== undefined) {
    const file = opt["--facts"];
    const facts = readJson(root, file, null);
    if (facts === null) throw new FactoryError(`${file} is missing`, FACTS_FIX);
    const bad = promotionFactsProblems(facts);
    if (bad.length) throw new FactoryError(`${file} is not the facts of a branch's head: ${bad.join("; ")}`, FACTS_FIX);
    const dev = branchesFor(root).landing;
    if (facts.branch !== dev)
      throw new FactoryError(`${file} is the facts of branch '${facts.branch}', not of the landing branch '${dev}'`, FACTS_FIX);
    resultFor = async (sha) => {
      if (facts.head_sha !== sha)
        throw new FactoryError(
          `${file} is the facts of ${facts.head_sha.slice(0, 7)}, not of the landing branch's head ${sha.slice(0, 7)}`,
          FACTS_FIX,
        );
      return facts.result;
    };
  } else {
    const gh = ghClient({ run: deps.run, cwd: root, fix: GH_FIX });
    resultFor = (sha) => resultOf(gh, sha);
  }
  const p = await promotion(root, { result: resultFor });
  if (opt["--json"]) out.log(JSON.stringify(p));
  else
    (p.ready ? out.log : out.err)(
      [
        `promotion: ${p.ready ? "ready" : "not ready"} (${p.landing} to ${p.default})`,
        ...(p.specs.length
          ? p.specs.flatMap((s) => [
              `  spec ${s.spec}: ${s.tasks.join(", ") || "(no task named)"}`,
              ...p.review.specs[s.spec].changes.map((c) => `    spec changed (${c.commit.slice(0, 7)}): ${c.why}`),
            ])
          : [`  no spec: origin/${p.landing} has no commit with a Spec: trailer that origin/${p.default} lacks`]),
        ...p.review.tests.map((t) => `  test of ${p.default} changed: ${t.path}: ${t.detail}`),
        ...(p.result === "success" ? [`  result passed on ${p.landing}'s head ${p.landing_head.slice(0, 7)}`] : []),
        ...(p.contains ? [`  ${p.landing} contains ${p.default}'s head ${p.default_head.slice(0, 7)}`] : []),
        ...p.reasons.map((r) => `  x ${r}`),
        `  note: this merges nothing; a person opens and merges the pull request from ${p.landing} to ${p.default}`,
      ].join("\n"),
    );
  return p.ready ? 0 : 1;
}
