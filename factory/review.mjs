// `npm run factory -- review run --base <ref>`: the builder's last act before a pull request (spec 088). Has the local Codex
// CLI review the change from the base to HEAD, under REVIEW.md as it is on the base, with file writes denied, and prints an
// evidence block for the pull request body. Codex is a different model from the builder; that is the point.
//
// `npm run factory -- review check`: is the latest review of this task a review of HEAD? STALE (exit 1) when a commit followed it.
//
// Results: PASSED (exit 0), BLOCKING (a CRITICAL or HIGH finding, exit 1), NOT RUN (exit 1), and from the state kept in
// .factory/review.json (not committed): STALE (exit 1) and LIMIT REACHED (LIMIT blocking reviews of one task in a row, exit 1). A review that could not run is
// never a pass: no binary, not signed in, an error, a timeout, or no SEVERITY-COUNTS line all read as NOT RUN with a reason.
//
// The invocation, checked against codex-cli 0.172.0: `codex exec -s read-only --ephemeral -o <file> -`, prompt on stdin.
// `codex review --base <ref>` refuses custom instructions ("--base cannot be used with [PROMPT]"), so the base and head commits
// are named in the prompt instead (factory/prompts/codex-review.md).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import { FactoryError, git, readAtRef, readJson, resolveRef, tryGit } from "./lib/repo.mjs";

/** Rule ids; each has a negative test tagged `@guard review/<id>` (doctor checks). */
export const RULES = ["rules-from-base", "not-run-is-not-passed", "blocking", "stale", "limit", "state-valid"];

export const SEVERITIES = ["critical", "high", "medium", "low", "info"];
export const BLOCKING = ["critical", "high"];
export const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000;
/** `codex --version` and `codex login status` answer at once or not at all. */
export const PREFLIGHT_TIMEOUT_MS = 30 * 1000;
/** Blocking reviews of one task in a row after which no further review runs; the task is then set aside (spec 094). */
export const LIMIT = 6;
const STATE_FILE = ".factory/review.json";
const ACTIVE_FILE = ".factory/active.json";
const PROMPT_FILE = fileURLToPath(new URL("./prompts/codex-review.md", import.meta.url));
const RULES_FILE = "REVIEW.md";

/** The prompt Codex reads: the fixed instructions with the two commits and the base's REVIEW.md filled in. */
export function buildPrompt({ base, head, rules, template = readFileSync(PROMPT_FILE, "utf8") }) {
  return template
    .replaceAll("{{BASE}}", base)
    .replaceAll("{{HEAD}}", head)
    .replace("{{RULES}}", () => rules);
}

const COUNTS_LINE = new RegExp(`^\`?SEVERITY-COUNTS: ${SEVERITIES.map((s) => `${s}=(\\d+)`).join(" ")}\`?$`);

/**
 * The counts as numbers, or null. The counts line must be the answer's last non-empty line and nothing else may be on it
 * (backticks around it are allowed): an example quoted in a sentence, or a counts line followed by more text, is not one.
 */
export function parseCounts(text) {
  const last = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1);
  const m = last?.match(COUNTS_LINE);
  if (!m) return null;
  return Object.fromEntries(SEVERITIES.map((s, i) => [s, Number(m[i + 1])]));
}

/**
 * Findings as Codex wrote them: each block starts with `[SEVERITY]` and runs to the next one or a counts line. The whole
 * answer is scanned: a counts line ends a block but not the search, so a finding after an early counts line still counts.
 */
export function parseFindings(text) {
  const findings = [];
  let open = false;
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(?:[-*]\s+)?\[(CRITICAL|HIGH|MEDIUM|LOW|INFO)\]/);
    if (m) {
      findings.push({ severity: m[1].toLowerCase(), text: line.trim() });
      open = true;
    } else if (/SEVERITY-COUNTS:/.test(line)) open = false;
    else if (open && line.trim()) findings.at(-1).text += `\n${line.trimEnd()}`;
  }
  return findings;
}

/**
 * Pure classification of Codex's last message. Blocking when the counts or the findings themselves name a CRITICAL or HIGH:
 * a reviewer that miscounts must not turn a HIGH into a pass.
 */
export function classify(text) {
  const counts = parseCounts(text);
  if (!counts) return { result: "not-run", reason: "no severity counts" };
  const findings = parseFindings(text);
  const blocking = findings.filter((f) => BLOCKING.includes(f.severity));
  const isBlocking = blocking.length > 0 || BLOCKING.some((s) => counts[s] > 0);
  return { result: isBlocking ? "blocking" : "passed", counts, findings, blocking };
}

const NOT_RUN_FIXES = {
  "not installed": "install the Codex CLI (brew install codex, or npm install -g @openai/codex), then run this command again",
  "not signed in": "run `codex login`, then run this command again",
  "codex failed": "read the error above, run `codex doctor`, then run this command again",
  "timed out": "run this command again, with a longer limit if the change is large: --timeout-ms <milliseconds>",
  "no severity counts":
    "run this command again; if Codex keeps leaving out the SEVERITY-COUNTS line, fix factory/prompts/codex-review.md",
};

const lastLines = (s, n = 5) =>
  String(s ?? "")
    .trim()
    .split("\n")
    .slice(-n)
    .join("\n");

/**
 * Run Codex. Returns { text, version, model } or { notRun: reason, detail }.
 * @param {{ root: string, prompt: string, timeoutMs: number, env: Record<string,string|undefined> }} o
 */
export function runCodex({ root, prompt, timeoutMs, env }) {
  const call = (args, extra = {}) =>
    spawnSync("codex", args, { cwd: root, encoding: "utf8", env, killSignal: "SIGKILL", ...extra });
  const timedOut = (r) => r.error?.code === "ETIMEDOUT" || r.signal === "SIGKILL";
  const preflightMs = Math.min(timeoutMs, PREFLIGHT_TIMEOUT_MS);
  const silent = (what) => `\`codex ${what}\` gave no answer within ${Math.round(preflightMs / 1000)} s`;
  const v = call(["--version"], { timeout: preflightMs });
  if (timedOut(v)) return { notRun: "timed out", detail: silent("--version") };
  if (v.error || v.status !== 0) return { notRun: "not installed", detail: v.error?.message ?? lastLines(v.stderr) };
  const version = v.stdout.trim();
  const login = call(["login", "status"], { timeout: preflightMs });
  if (timedOut(login)) return { notRun: "timed out", detail: silent("login status"), version };
  if (login.status !== 0 || /not logged in/i.test(`${login.stdout}${login.stderr}`))
    return { notRun: "not signed in", detail: lastLines(`${login.stdout}${login.stderr}`), version };
  const dir = mkdtempSync(path.join(tmpdir(), "factory-review-"));
  const last = path.join(dir, "last-message.md");
  try {
    const r = call(["exec", "-s", "read-only", "--ephemeral", "-o", last, "-"], {
      input: prompt,
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
    });
    const model = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.match(/^model:\s*(\S.*)$/m)?.[1].trim() ?? "not reported";
    if (timedOut(r)) return { notRun: "timed out", detail: `no answer within ${Math.round(timeoutMs / 1000)} s`, version, model };
    if (r.error || r.status !== 0)
      return { notRun: "codex failed", detail: r.error?.message ?? lastLines(r.stderr), version, model };
    const text = existsSync(last) ? readFileSync(last, "utf8") : r.stdout;
    return { text, version, model };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The Markdown block for the pull request body. */
export function evidenceBlock(r) {
  const head = ["## Independent review (Codex)", ""];
  const commits = `- Base: \`${r.baseRef}\` ${r.base}; head: ${r.head}`;
  const tool = `- Codex: ${r.version ?? "not found"}${r.model ? `, model ${r.model}` : ""}`;
  if (r.result === "not-run")
    return [
      ...head,
      `- Result: not run (${r.reason})`,
      tool,
      commits,
      ...(r.detail ? [`- Detail: ${r.detail.replace(/\n/g, " / ")}`] : []),
      `- Fix: ${NOT_RUN_FIXES[r.reason]}`,
      "",
      "No review was made of this change. This is not a pass.",
      "",
    ].join("\n");
  return [
    ...head,
    `- Result: ${r.result === "blocking" ? `blocking (${r.blocking.length || "see counts"} CRITICAL or HIGH finding(s))` : "passed (no CRITICAL or HIGH finding)"}`,
    tool,
    commits,
    `- Rules: \`${RULES_FILE}\` as it is at ${r.base}`,
    `- Severity counts: ${SEVERITIES.map((s) => `${s}=${r.counts[s]}`).join(" ")}`,
    "",
    "### Findings, in Codex's words",
    "",
    r.text.trim(),
    "",
  ].join("\n");
}

/** One review of base..HEAD. Pure but for git and the Codex process. */
export function review({ root, baseRef, timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env }) {
  const base = resolveRef(root, baseRef);
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const rules = readAtRef(root, base, RULES_FILE);
  if (rules === null)
    throw new FactoryError(
      `${RULES_FILE} does not exist at the base '${baseRef}' (${base}); the review takes its rules from the base, never from the change`,
      `Review against a base that has ${RULES_FILE}, or add it to the base in its own pull request.`,
    );
  const ran = runCodex({ root, prompt: buildPrompt({ base, head, rules }), timeoutMs, env });
  const common = { baseRef, base, head, version: ran.version, model: ran.model };
  if (ran.notRun) return { ...common, result: "not-run", reason: ran.notRun, detail: ran.detail };
  const c = classify(ran.text);
  if (c.result === "not-run") return { ...common, result: "not-run", reason: c.reason, detail: lastLines(ran.text, 3) };
  return { ...common, ...c, text: ran.text };
}

/** What the reviews are kept under: the active work-order task, or the branch when no task is active. */
export function reviewKey(root) {
  const active = readJson(root, ACTIVE_FILE);
  if (active === null) return `branch:${tryGit(root, ["rev-parse", "--abbrev-ref", "HEAD"])?.trim() || "detached"}`;
  if (!validActive(active))
    throw new FactoryError(
      `${ACTIVE_FILE} does not name a spec and a task (${problems(validActive)})`,
      `Activate the task again (node .claude/skills/build-task/scripts/activate.mjs NNN T-xxx), or clear it with --clear.`,
    );
  return `${active.spec}/${active.task}`;
}

const ajv = new Ajv({ allErrors: true, strict: true });
const SHA = { type: "string", pattern: "^[0-9a-f]{40}$" };
const validActive = ajv.compile({
  type: "object",
  required: ["spec", "task"],
  properties: { spec: { type: "string", pattern: "^\\d{3}$" }, task: { type: "string", pattern: "^T-\\d{3}$" } },
});
/** The review state: a map from a key to that key's reviews, oldest first. Everything `check` and the limit read is checked. */
const validState = ajv.compile({
  type: "object",
  additionalProperties: {
    type: "array",
    items: {
      type: "object",
      required: ["at", "base", "head", "result", "blocking"],
      additionalProperties: false,
      properties: {
        at: { type: "string", minLength: 1 },
        base: SHA,
        head: SHA,
        result: { enum: ["passed", "blocking", "not-run"] },
        reason: { type: "string" },
        counts: {
          type: "object",
          required: SEVERITIES,
          additionalProperties: false,
          properties: Object.fromEntries(SEVERITIES.map((s) => [s, { type: "integer", minimum: 0 }])),
        },
        blocking: { type: "array", items: { type: "string" } },
      },
    },
  },
});
const problems = (validate) =>
  validate.errors
    .slice(0, 3)
    .map((e) => `${e.instancePath || "(top level)"} ${e.message}`)
    .join("; ");

/**
 * The whole review state, validated: a malformed file is an error, never an empty state and never a pass, because the state
 * decides whether a review is stale and whether the limit is reached.
 */
export function loadState(root) {
  const state = readJson(root, STATE_FILE, {});
  if (!validState(state))
    throw new FactoryError(
      `${STATE_FILE} is not a valid review state (${problems(validState)})`,
      `Delete ${STATE_FILE} and review again (npm run factory -- review run --base origin/<base>); the file is written only by that command.`,
    );
  return state;
}

/** The reviews recorded for a key, oldest first: [{ at, base, head, result, reason?, counts?, blocking: [text] }]. */
export function loadReviews(root, key) {
  return loadState(root)[key] ?? [];
}

function saveReview(root, key, r) {
  const state = loadState(root);
  const entry = {
    at: new Date().toISOString(),
    base: r.base,
    head: r.head,
    result: r.result,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.counts ? { counts: r.counts } : {}),
    blocking: (r.blocking ?? []).map((f) => f.text),
  };
  state[key] = [...(state[key] ?? []), entry];
  mkdirSync(path.join(root, path.dirname(STATE_FILE)), { recursive: true });
  writeFileSync(path.join(root, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
}

/** How many of the latest completed reviews were blocking, in a row. A review that did not run neither counts nor resets. */
export function blockingStreak(reviews) {
  const completed = reviews.filter((r) => r.result !== "not-run");
  let n = 0;
  while (n < completed.length && completed.at(-1 - n).result === "blocking") n++;
  return n;
}

/** The verdict on the latest review of a key against the current head. Pure. */
export function checkLatest(reviews, head) {
  const latest = reviews.at(-1);
  if (!latest) return { result: "none" };
  if (latest.head !== head) return { result: "stale", reviewed: latest.head, head };
  return { result: latest.result, reason: latest.reason, blocking: latest.blocking ?? [], head };
}

const listed = (texts) =>
  texts.length
    ? texts.map((t) => `  ${t.replace(/\n/g, "\n  ")}`)
    : ["  (Codex counted a CRITICAL or HIGH finding but marked none; read the review's findings)"];
const DRAFT = "until then the pull request is a draft";

const USAGE = "usage: review run --base <ref> [--out <file>] [--timeout-ms <n>]\n       review check";

function runCheck(root, out) {
  const key = reviewKey(root);
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const c = checkLatest(loadReviews(root, key), head);
  const again = "npm run factory -- review run --base origin/<base>";
  if (c.result === "passed") {
    out.log(`review: PASSED at ${head} (the latest review of ${key} read this commit)`);
    return 0;
  }
  if (c.result === "none") out.err(`review: NOT RUN (no review of ${key} yet)\n    fix: ${again}`);
  else if (c.result === "stale")
    out.err(
      `review: STALE (the latest review of ${key} read ${c.reviewed}; HEAD is ${c.head})\n    fix: review the new commit: ${again}; ${DRAFT}.`,
    );
  else if (c.result === "blocking")
    out.err(
      [
        `review: BLOCKING at ${head}`,
        "  blocking findings:",
        ...listed(c.blocking),
        `    fix: fix each and review again, or answer each in the pull request body with a reason; ${DRAFT}.`,
      ].join("\n"),
    );
  else out.err(`review: NOT RUN (${c.reason})\n    fix: ${NOT_RUN_FIXES[c.reason] ?? again}`);
  return 1;
}

export function runReview(root, args, out, env = process.env) {
  const opt = (f) => (args.indexOf(f) >= 0 ? args[args.indexOf(f) + 1] : undefined);
  if (args[0] === "check") return runCheck(root, out);
  const baseRef = opt("--base");
  const timeoutMs = opt("--timeout-ms") === undefined ? DEFAULT_TIMEOUT_MS : Number(opt("--timeout-ms"));
  if (args[0] !== "run" || !baseRef || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    out.err(USAGE);
    return 2;
  }
  const key = reviewKey(root);
  const before = loadReviews(root, key);
  if (blockingStreak(before) >= LIMIT) {
    const last = before.filter((x) => x.result === "blocking").at(-1);
    const message = [
      `review: LIMIT REACHED (the limit of ${LIMIT} blocking reviews of ${key} is reached; no further review runs)`,
      `  blocking findings of the last review, at ${last.head}:`,
      ...listed(last.blocking),
      "    fix: open the pull request as a draft that lists these findings; the build sets the task aside (npm run factory -- aside NNN --reason review-limit …) and goes on.",
    ].join("\n");
    if (opt("--out"))
      writeFileSync(path.resolve(root, opt("--out")), `## Independent review (Codex)\n\n\`\`\`\n${message}\n\`\`\`\n`);
    out.err(message);
    return 1;
  }
  const r = review({ root, baseRef, timeoutMs, env });
  saveReview(root, key, r);
  const block = evidenceBlock(r);
  if (opt("--out")) writeFileSync(path.resolve(root, opt("--out")), block);
  out.log(block);
  if (r.result === "passed") {
    out.log(`review: PASSED (no CRITICAL or HIGH finding; ${r.findings.length} finding(s) in all) at ${r.head}`);
    return 0;
  }
  if (r.result === "blocking") {
    out.err(
      [
        `review: BLOCKING at ${r.head}`,
        "  blocking findings:",
        ...listed(r.blocking.map((f) => f.text)),
        `    fix: fix each and review again, or answer each in the pull request body with a reason; ${DRAFT}.`,
      ].join("\n"),
    );
    return 1;
  }
  out.err(
    `review: NOT RUN (${r.reason})${r.detail ? `\n  x ${r.detail.replace(/\n/g, "\n    ")}` : ""}\n    fix: ${NOT_RUN_FIXES[r.reason]}\n  A review that did not run is not a pass: open the pull request as a draft that says so.`,
  );
  return 1;
}
