// `npm run factory -- retro --metrics <dir> [--retros <dir>] [--week YYYY-Www] [--out <file>] [--fixture]`
// The deterministic half of the weekly retro (plan 5.9): the numbers, the state of past action items, and recurring problems,
// computed from the metrics store (factory-data `metrics/*.jsonl`), the last four retros and factory/quarantine.yaml. The retro
// agent (retro.yml) then writes the narrative sections under the numbers; it never recomputes them.
//
// Spec 088, for a session that writes the narrative outside Actions:
//   retro pending [--ref <ref> | --retros <dir>] [--out <dir>]
//       the oldest week whose published retro has numbers and an empty "Narrative"; --out copies it and the four before it.
//   retro publish <file> [--numbers <file>] [--remote <name>] [--dry-run]
//       publish a finished retro to factory-data, refused when it differs from the published numbers anywhere outside
//       "Narrative" and "Action items".
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { BRANCH, commitToDataBranch, readMetrics } from "./metrics.mjs";
import { FactoryError, readAtRef, tryGit } from "./lib/repo.mjs";
import { loadQuarantine } from "./test-health.mjs";

/** Rule ids; each has a negative test tagged `@guard retro/<id>` (doctor checks). */
export const RULES = ["metrics-valid", "action-items", "pending", "numbers-unchanged"];

/** ISO week of a date, e.g. "2026-W48". */
export function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7);
  return `${y}-W${String(w).padStart(2, "0")}`;
}

const median = (xs) => {
  const s = xs.filter((x) => typeof x === "number").sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "n/a");
const sum = (xs) => xs.reduce((a, b) => a + (Number(b) || 0), 0);

export function weekStats(lines) {
  const jobs = new Map();
  for (const l of lines) {
    const k = `${l.workflow} / ${l.job}`;
    if (!jobs.has(k)) jobs.set(k, []);
    jobs.get(k).push(l);
  }
  const perJob = [...jobs.entries()]
    .map(([k, ls]) => ({
      job: k,
      runs: ls.length,
      failures: ls.filter((l) => ["failure", "timed_out"].includes(l.result)).length,
      skipped: ls.filter((l) => l.result === "skipped").length,
      median_s: median(ls.map((l) => l.duration_s)),
    }))
    .sort((a, b) => a.job.localeCompare(b.job));
  const x = (key) => lines.map((l) => l.extra?.[key]).filter((v) => v !== undefined);
  return {
    runs: lines.length,
    perJob,
    skippedNoCredentials: lines.filter((l) => l.result === "skipped" && l.extra?.reason === "credentials").length,
    review: { critical: sum(x("critical")), high: sum(x("high")), medium: sum(x("medium")), overridden: sum(x("overridden")) },
    qa: {
      pass: sum(x("qa_pass")),
      recovered: sum(x("qa_recovered")),
      cannotReach: sum(x("qa_cannot_reach")),
      gaps: sum(x("planner_gaps")),
    },
    flaky: sum(x("flaky")),
    mutation: x("mutation_score").map(Number).filter(Number.isFinite),
    tokens: sum(lines.map((l) => (l.tokens?.input ?? 0) + (l.tokens?.output ?? 0))),
    cost: sum(lines.map((l) => l.cost_usd ?? 0)),
  };
}

/** Action items from a retro file: lines "- [ ] …" / "- [x] …" / "- [~] …" (dropped) under the "## Action items" heading. */
export function actionItems(text) {
  const items = [];
  let inSection = false;
  for (const line of text.split("\n")) {
    if (/^##\s/.test(line)) inSection = /^##\s+action items/i.test(line);
    const m = inSection && line.match(/^\s*-\s*\[([ xX~])\]\s*(.+)$/);
    if (m) items.push({ done: m[1].toLowerCase() === "x", dropped: m[1] === "~", text: m[2].trim() });
  }
  return items;
}

/** QA promotion candidates (plan 5.5): surfaces whose last 20+ QA runs had no false failure. */
export function promotionCandidates(all, threshold = 20) {
  const bySurface = new Map();
  for (const l of all.filter((l) => l.extra?.surface && l.job === "qa")) {
    if (!bySurface.has(l.extra.surface)) bySurface.set(l.extra.surface, []);
    bySurface.get(l.extra.surface).push(l);
  }
  const out = [];
  for (const [s, ls] of bySurface) {
    ls.sort((a, b) => a.at.localeCompare(b.at));
    let streak = 0;
    for (const l of ls) streak = String(l.extra.false_failure) === "true" ? 0 : streak + 1;
    if (streak >= threshold) out.push({ surface: s, streak });
  }
  return out;
}

export function buildRetro({ metricsDir, retrosDir, root, week, fixture = false, today = new Date() }) {
  const { lines, problems } = readMetrics(metricsDir);
  const thisWeek = week ?? isoWeek(today);
  const weekOf = (l) => isoWeek(new Date(l.at));
  const cur = lines.filter((l) => weekOf(l) === thisWeek);
  const prevWeek = [...new Set(lines.map(weekOf))]
    .sort()
    .filter((w) => w < thisWeek)
    .pop();
  const s = weekStats(cur);
  const p = weekStats(prevWeek ? lines.filter((l) => weekOf(l) === prevWeek) : []);

  const past =
    retrosDir && existsSync(retrosDir)
      ? readdirSync(retrosDir)
          .filter((f) => /^\d{4}-W\d{2}\.md$/.test(f) && f.slice(0, 8) < thisWeek)
          .sort()
          .slice(-4)
      : [];
  const items = past.flatMap((f) =>
    actionItems(readFileSync(path.join(retrosDir, f), "utf8")).map((i) => ({ ...i, from: f.slice(0, 8) })),
  );

  // Recurring problems: a job that failed in more than one week, with the number of weeks seen.
  const failingWeeks = new Map();
  for (const l of lines.filter((l) => ["failure", "timed_out"].includes(l.result) && weekOf(l) <= thisWeek)) {
    const k = `${l.workflow} / ${l.job}`;
    if (!failingWeeks.has(k)) failingWeeks.set(k, new Set());
    failingWeeks.get(k).add(weekOf(l));
  }
  const recurring = [...failingWeeks.entries()]
    .filter(([, ws]) => ws.size > 1)
    .map(([k, ws]) => `${k}: failed in ${ws.size} weeks (${[...ws].sort().join(", ")})`);

  const q = root ? loadQuarantine(root, today) : { entries: [], expired: [] };
  const candidates = promotionCandidates(lines);
  const delta = prevWeek ? ` (${s.runs - p.runs >= 0 ? "+" : ""}${s.runs - p.runs} vs ${prevWeek})` : "";
  const md = [
    `# Retro ${thisWeek}`,
    "",
    ...(fixture
      ? [
          "> **FIXTURE RUN.** Produced by `npm run factory -- retro --fixture` on the sample metrics in",
          "> `factory/test/fixtures/metrics/`, not on real CI data. It shows the format. Real retros are written weekly by",
          "> `retro.yml` to the `factory-data` branch (`retros/`).",
          "",
        ]
      : []),
    `Generated by \`npm run factory -- retro\` from ${lines.length} metrics line(s)${problems.length ? ` (${problems.length} invalid line(s), listed below)` : ""}. The numbers are computed; the retro agent writes the sections from "Narrative" on.`,
    "",
    "## Numbers",
    "",
    `- CI job runs this week: ${s.runs}${delta}`,
    `- Agent lanes skipped for missing credentials: ${s.skippedNoCredentials}`,
    `- Review findings: ${s.review.critical} critical, ${s.review.high} high, ${s.review.medium} medium; overridden by a human: ${s.review.overridden}`,
    `- Agent QA: ${s.qa.pass} pass, ${s.qa.recovered} failed-then-recovered, ${s.qa.cannotReach} cannot-reach; planner gaps: ${s.qa.gaps}`,
    `- Flaky tests found by the nightly: ${s.flaky}; quarantined now: ${q.entries.length}${q.expired.length ? ` (${q.expired.length} expired)` : ""}`,
    `- Mutation score on changed code: ${!s.mutation.length ? "no run" : Math.min(...s.mutation) === Math.max(...s.mutation) ? `${s.mutation[0]}%` : `${Math.min(...s.mutation)}–${Math.max(...s.mutation)}%`}`,
    `- Tokens: ${s.tokens}; cost: $${s.cost.toFixed(2)}`,
    "",
    "| Job | Runs | Failure rate | Skipped | Median duration |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...s.perJob.map(
      (j) => `| ${j.job} | ${j.runs} | ${pct(j.failures, j.runs - j.skipped)} | ${j.skipped} | ${j.median_s ?? "n/a"} s |`,
    ),
    "",
    "## Past action items",
    "",
    ...(items.length
      ? items.map((i) => `- ${i.done ? "done" : i.dropped ? "dropped" : "NOT DONE"} (${i.from}): ${i.text}`)
      : ["- none recorded in the last four retros"]),
    "",
    "## Recurring problems",
    "",
    ...(recurring.length ? recurring.map((r) => `- ${r}`) : ["- none (no job failed in more than one week)"]),
    "",
    "## QA promotion candidates",
    "",
    ...(candidates.length
      ? candidates.map(
          (x) =>
            `- ${x.surface}: ${x.streak} consecutive runs with no false failure. Proposal: make agent QA required for it (a human decides).`,
        )
      : ["- none (a surface needs 20 consecutive QA runs with no false failure)"]),
    "",
    ...(problems.length ? ["## Invalid metrics lines", "", ...problems.map((x) => `- ${x}`), ""] : []),
    "## Narrative",
    "",
    "_Written by the retro agent: what changed in the numbers and why; at most three issues, each with an owner or `unassigned`; rejected proposals with their reasons._",
    "",
    "## Action items",
    "",
    "_The retro agent lists new items as `- [ ] item (owner)`; next week's retro reports each as done, not done or dropped._",
    "",
  ].join("\n");
  return { md, week: thisWeek, problems, stats: s };
}

/** The two sections a person or an agent writes. Every other part of a retro file is generated and never changes. */
export const WRITTEN = ["Narrative", "Action items"];
const WEEK_FILE = /^(\d{4}-W\d{2})\.md$/;

/** A retro file as its parts, in order: the text above the first "## " heading (name ""), then one part per heading. */
export function sections(text) {
  const parts = [{ name: "", lines: [] }];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const m = line.match(/^##\s+(.+?)\s*$/);
    if (m) parts.push({ name: m[1], lines: [] });
    else parts.at(-1).lines.push(line.trimEnd());
  }
  return parts.map((p) => ({ name: p.name, body: p.lines.join("\n").trim() }));
}

/** The numbers job's placeholder under "Narrative" (buildRetro writes it). Other italic lines are someone's writing. */
const PLACEHOLDER = /^_Written by the retro agent\b.*_$/;
/** A fetch of the data branch answers within this or is given up. */
export const FETCH_TIMEOUT_MS = 60_000;

/** True when the "Narrative" section holds nothing but blank lines and the numbers job's placeholder. */
export function narrativeEmpty(text) {
  const body = sections(text).find((s) => s.name === "Narrative")?.body ?? "";
  return body.split("\n").every((l) => !l.trim() || PLACEHOLDER.test(l.trim()));
}

/** The oldest week whose retro has an empty narrative, from [{ week, text }]. */
export function pendingWeek(retros) {
  const sorted = [...retros].sort((a, b) => a.week.localeCompare(b.week));
  return { pending: sorted.find((r) => narrativeEmpty(r.text))?.week ?? null, count: sorted.length, sorted };
}

/**
 * Why a finished retro may not replace the published numbers: a list of problems, empty when it may. Only the two written
 * sections may differ; the heading, every generated section and the order of the sections must be the same.
 */
export function publishProblems(numbersText, finishedText) {
  const a = sections(numbersText);
  const b = sections(finishedText);
  const title = (s) => (s.name ? `section "${s.name}"` : "the heading above the first section");
  const problems = [];
  if (!narrativeEmpty(numbersText))
    return ['section "Narrative" is already written in the published retro; a finished retro is never replaced'];
  for (const s of a) {
    const same = b.filter((x) => x.name === s.name);
    if (same.length === 0) problems.push(`${title(s)} is missing; the published numbers have it`);
    else if (same.length > 1) problems.push(`${title(s)} appears ${same.length} times`);
    else if (!WRITTEN.includes(s.name) && same[0].body !== s.body)
      problems.push(`${title(s)} differs from the published numbers`);
  }
  for (const s of b)
    if (!a.some((x) => x.name === s.name))
      problems.push(
        `${title(s)} is not in the published numbers; write only under ${WRITTEN.map((w) => `"${w}"`).join(" and ")}`,
      );
  if (!problems.length && a.map((s) => s.name).join("\n") !== b.map((s) => s.name).join("\n"))
    problems.push("the sections are in a different order from the published numbers");
  if (!problems.length && narrativeEmpty(finishedText))
    problems.push('section "Narrative" is empty; there is nothing to publish');
  return problems;
}

/**
 * The change `publish` commits, for commitToDataBranch: it runs in a fresh checkout of the branch's tip on every attempt, so
 * the comparison is against the numbers that are about to be replaced, not against an earlier read. A refusal is not retried.
 */
export function publishChange(dest, finished) {
  return (wt) => {
    const full = path.join(wt, dest);
    if (!existsSync(full)) throw new Error(`refused: ${BRANCH} no longer has ${dest}`);
    const problems = publishProblems(readFileSync(full, "utf8"), finished);
    if (problems.length) throw new Error(`refused: ${problems.join("; ")}`);
    writeFileSync(full, finished);
    return [dest];
  };
}

function readRetros(root, opt) {
  if (opt("--retros")) {
    const dir = path.resolve(root, opt("--retros"));
    if (!existsSync(dir))
      throw new FactoryError(`${opt("--retros")} does not exist`, "Pass the folder that holds the retro files.");
    return readdirSync(dir)
      .filter((f) => WEEK_FILE.test(f))
      .map((f) => ({ week: f.match(WEEK_FILE)[1], text: readFileSync(path.join(dir, f), "utf8") }));
  }
  const ref = opt("--ref") ?? `origin/${BRANCH}`;
  const names = tryGit(root, ["ls-tree", "--name-only", ref, "retros/"]);
  if (names === null)
    throw new FactoryError(
      `${ref} is not a ref in this repository`,
      `Fetch the data branch first: git fetch origin ${BRANCH}:refs/remotes/origin/${BRANCH}`,
    );
  return names
    .split("\n")
    .map((n) => path.posix.basename(n))
    .filter((f) => WEEK_FILE.test(f))
    .map((f) => ({ week: f.match(WEEK_FILE)[1], text: readAtRef(root, ref, `retros/${f}`) ?? "" }));
}

function runPending(root, opt, out) {
  const { pending, count, sorted } = pendingWeek(readRetros(root, opt));
  if (!pending) {
    out.log(`retro: NOTHING PENDING (${count} retro${count === 1 ? "" : "s"}, each with a narrative)`);
    return 0;
  }
  if (opt("--out")) {
    const dir = path.resolve(root, opt("--out"));
    mkdirSync(path.join(dir, "past"), { recursive: true });
    writeFileSync(path.join(dir, `${pending}.md`), sorted.find((r) => r.week === pending).text);
    for (const r of sorted.filter((r) => r.week < pending).slice(-4))
      writeFileSync(path.join(dir, "past", `${r.week}.md`), r.text);
  }
  out.log(
    `retro: PENDING ${pending}${opt("--out") ? ` (numbers written to ${path.join(opt("--out"), `${pending}.md`)}; earlier retros in ${path.join(opt("--out"), "past")})` : ""}`,
  );
  return 0;
}

function runPublish(root, args, opt, out) {
  const file = args[1];
  const week = file && path.basename(file).match(WEEK_FILE)?.[1];
  if (!week || !existsSync(path.resolve(root, file))) {
    out.err(`${USAGE}\n  publish needs an existing file named <YYYY-Www>.md`);
    return 2;
  }
  const remote = opt("--remote") ?? "origin";
  const dest = `retros/${week}.md`;
  const finished = readFileSync(path.resolve(root, file), "utf8");
  let numbers;
  if (opt("--numbers")) numbers = readFileSync(path.resolve(root, opt("--numbers")), "utf8");
  else {
    // The numbers as they are on the remote now, not as an earlier fetch left them.
    const fetched = spawnSync("git", ["fetch", "--quiet", remote, `+refs/heads/${BRANCH}:refs/factory-data/tip`], {
      cwd: root,
      encoding: "utf8",
      timeout: FETCH_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
    if (fetched.status !== 0)
      throw new FactoryError(
        fetched.error?.code === "ETIMEDOUT" || fetched.signal === "SIGKILL"
          ? `fetching ${BRANCH} from ${remote} gave no answer within ${FETCH_TIMEOUT_MS / 1000} s`
          : `could not fetch ${BRANCH} from ${remote}`,
        `The branch must exist (CI creates it) and ${remote} must be reachable.`,
      );
    numbers = readAtRef(root, "refs/factory-data/tip", dest);
  }
  if (numbers == null) {
    out.err(
      `retro: REFUSED\n  x ${BRANCH} has no ${dest}; only a week whose numbers are published can be finished\n    fix: run retro pending to see which week is waiting.`,
    );
    return 1;
  }
  const problems = publishProblems(numbers, finished);
  if (!(sections(finished)[0].body.split("\n")[0] === `# Retro ${week}`))
    problems.unshift(`the file's first line is not "# Retro ${week}"`);
  if (problems.length) {
    out.err(
      `retro: REFUSED\n${problems.map((p) => `  x ${p}`).join("\n")}\n    fix: restore everything outside ${WRITTEN.map((w) => `"${w}"`).join(" and ")} from the published numbers (retro pending --out <dir> writes them again); the numbers are computed and never edited.`,
    );
    return 1;
  }
  if (args.includes("--dry-run")) {
    out.log(`retro: WOULD PUBLISH ${dest} (dry run; nothing was pushed)`);
    return 0;
  }
  const r = commitToDataBranch(root, publishChange(dest, finished), {
    branch: BRANCH,
    remote,
    message: `retro ${week}: narrative and action items`,
  });
  if (!r.ok && /^refused: /.test(r.error)) {
    out.err(
      `retro: REFUSED\n  x ${r.error.replace(/^refused: /, "")}\n    fix: the retro on ${BRANCH} changed while you wrote; run retro pending --out <dir> again. If it names this week, move your two sections into the new file; if not, someone else finished it and there is nothing to publish.`,
    );
    return 1;
  }
  if (!r.ok) {
    out.err(
      `retro: FAIL\n  x could not publish ${dest}: ${r.error}\n    fix: check that you can push to ${BRANCH} on ${remote}, then run it again.`,
    );
    return 1;
  }
  out.log(`retro: PUBLISHED ${dest} to ${BRANCH} on ${remote}`);
  return 0;
}

const USAGE = [
  "usage: retro --metrics <dir> [--retros <dir>] [--week YYYY-Www] [--out <file>] [--fixture]",
  "       retro pending [--ref <ref> | --retros <dir>] [--out <dir>]",
  "       retro publish <YYYY-Www.md> [--numbers <file>] [--remote <name>] [--dry-run]",
].join("\n");

export function runRetro(root, args, out) {
  const opt = (f) => (args.indexOf(f) >= 0 ? args[args.indexOf(f) + 1] : undefined);
  if (args[0] === "pending") return runPending(root, opt, out);
  if (args[0] === "publish") return runPublish(root, args, opt, out);
  const metricsDir = opt("--metrics");
  if (!metricsDir) {
    out.err(USAGE);
    return 2;
  }
  const r = buildRetro({
    metricsDir,
    retrosDir: opt("--retros"),
    root: args.includes("--fixture") ? null : root, // a fixture run does not read this repository's live quarantine list
    week: opt("--week"),
    fixture: args.includes("--fixture"),
  });
  if (opt("--out")) writeFileSync(opt("--out"), r.md);
  else out.log(r.md);
  out.log(`retro: wrote ${r.week}${opt("--out") ? ` to ${opt("--out")}` : ""} (${r.stats.runs} job run(s) this week)`);
  if (r.problems.length) {
    out.err(
      `retro: FAIL\n  x ${r.problems.length} invalid metrics line(s), listed in the retro\n    fix: correct the writer that produced them (factory/metrics.mjs validates every line it writes).`,
    );
    return 1;
  }
  return 0;
}
