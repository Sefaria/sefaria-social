// `npm run factory -- promotion [--facts <file>] [--json]` (spec 092, AC-007): what a promotion of the landing branch (dev)
// to the default branch (main) would carry, and whether it is ready. It reads git and GitHub; it merges nothing and opens
// nothing: a person opens and merges the pull request from the landing branch to the default branch.
//   specs     the specs named by `Spec:` trailers in origin/<default>..origin/<landing>, each with the tasks its commits name
//             (`Task: NNN/T-xxx` for that spec, or `Task: T-xxx` on a commit that names that spec alone)
//   result    CI's `result` on the landing branch's head (--facts in tests, else gh, validated as `landable` validates it)
//   review    what the owner reads before promoting (spec 094): for each spec, its recorded changes since the approval, its
//             tasks set aside and its result page; and every test of the default branch that lost lines on the landing branch
//   contains  whether the landing branch contains the default branch's head
// The branch names are factory/branches.json's (loadBranches, through branchesFor). Exit 1 when `result` did not pass or the default branch's head is not contained (rule build/promotion-ready, in
// build.mjs's RULES so doctor checks its guard test).
import { asideAt, oneLine, pageAt, resultOf } from "./build.mjs";
import { branchesFor } from "./lib/branches.mjs";
import { ghClient } from "./lib/gh.mjs";
import { FactoryError, readJson, trailers, tryGit } from "./lib/repo.mjs";
import { linesLost } from "./since-approval.mjs";

const SHA40 = /^[0-9a-f]{40}$/;
const USAGE = "usage: npm run factory -- promotion [--facts <file>] [--json]";
const FACTS_FIX =
  'Pass the facts of the landing branch\'s head: { "branch": "<landing>", "head_sha": "<40 hex>", "result": "success"|"<conclusion>"|null }.';
const GH_FIX = "Install the GitHub CLI and sign in (gh auth login), then run promotion again.";

/** What is wrong with promotion facts { branch, head_sha, result }, each problem naming its field. */
export function promotionFactsProblems(f) {
  if (f === null || typeof f !== "object" || Array.isArray(f)) return ["the facts must be a JSON object"];
  const problems = [];
  if (typeof f.branch !== "string" || f.branch.trim() === "") problems.push("branch must be a non-empty text");
  if (typeof f.head_sha !== "string" || !SHA40.test(f.head_sha)) problems.push("head_sha must be a 40-character hex commit");
  if (!(f.result === null || (typeof f.result === "string" && f.result !== "")))
    problems.push("result must be the check's conclusion (a non-empty text) or null");
  return problems;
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

/**
 * What differs from what the owner approved, for the review before a promotion: { specs: { NNN: { changes: [{ commit, why }],
 * aside: [{ task, reason, detail }], page } }, tests: [{ path, detail }] }. A spec's changes are the `Spec-Change: NNN <why>`
 * trailers of `base..head`; its tasks set aside and its page's address are read at `head`.
 */
export function finalReview(root, base, head, specs) {
  const named = trailers(root, base, head).filter((t) => t.key.toLowerCase() === "spec-change");
  const dirs = (tryGit(root, ["ls-tree", "-d", "--name-only", `${head}:specs`]) ?? "").split("\n");
  const out = {};
  for (const { spec } of specs) {
    const slug = dirs.find((d) => d.startsWith(`${spec}-`));
    const at = slug ? { id: spec, dir: `specs/${slug}` } : null;
    const changes = named
      .map((t) => ({ commit: t.commit, m: t.value.match(/^(\d{1,3})\s+(\S.*)$/) }))
      .filter(({ m }) => m && m[1].padStart(3, "0") === spec)
      .map(({ commit, m }) => ({ commit, why: oneLine(m[2]) }));
    const aside = at ? asideAt(root, at, head).map(({ task, reason, detail }) => ({ task, reason, detail })) : [];
    out[spec] = { changes, aside, page: at ? (pageAt(root, at.dir, head).url ?? null) : null };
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
              ...p.review.specs[s.spec].changes.map((c) => `    changed since the approval (${c.commit.slice(0, 7)}): ${c.why}`),
              ...p.review.specs[s.spec].aside.map((a) => `    not built: ${a.task} (${a.reason}): ${oneLine(a.detail)}`),
              ...(p.review.specs[s.spec].page ? [`    result page: ${p.review.specs[s.spec].page}`] : []),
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
