// `npm run factory -- review run --base <ref>`: the builder's last act before a pull request (spec 088). Has the local Codex
// CLI review the change from the base to HEAD, under REVIEW.md as it is on the base, with file writes denied, and prints an
// evidence block for the pull request body. Codex is a different model from the builder; that is the point.
//
// Results: PASSED (exit 0), BLOCKING (a CRITICAL or HIGH finding, exit 1), NOT RUN (exit 1). A review that could not run is
// never a pass: no binary, not signed in, an error, a timeout, or no SEVERITY-COUNTS line all read as NOT RUN with a reason.
//
// The invocation, checked against codex-cli 0.172.0: `codex exec -s read-only --ephemeral -o <file> -`, prompt on stdin.
// `codex review --base <ref>` refuses custom instructions ("--base cannot be used with [PROMPT]"), so the base and head commits
// are named in the prompt instead (factory/prompts/codex-review.md).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FactoryError, git, readAtRef, resolveRef } from "./lib/repo.mjs";

/** Rule ids; each has a negative test tagged `@guard review/<id>` (doctor checks). */
export const RULES = ["rules-from-base", "not-run-is-not-passed", "blocking"];

export const SEVERITIES = ["critical", "high", "medium", "low", "info"];
export const BLOCKING = ["critical", "high"];
export const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000;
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
  const call = (args, extra = {}) => spawnSync("codex", args, { cwd: root, encoding: "utf8", env, ...extra });
  const v = call(["--version"]);
  if (v.error || v.status !== 0) return { notRun: "not installed", detail: v.error?.message ?? lastLines(v.stderr) };
  const version = v.stdout.trim();
  const login = call(["login", "status"]);
  if (login.status !== 0 || /not logged in/i.test(`${login.stdout}${login.stderr}`))
    return { notRun: "not signed in", detail: lastLines(`${login.stdout}${login.stderr}`), version };
  const dir = mkdtempSync(path.join(tmpdir(), "factory-review-"));
  const last = path.join(dir, "last-message.md");
  try {
    const r = call(["exec", "-s", "read-only", "--ephemeral", "-o", last, "-"], {
      input: prompt,
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024 * 1024,
    });
    const model = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.match(/^model:\s*(\S.*)$/m)?.[1].trim() ?? "not reported";
    if (r.error?.code === "ETIMEDOUT" || r.signal === "SIGKILL")
      return { notRun: "timed out", detail: `no answer within ${Math.round(timeoutMs / 1000)} s`, version, model };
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

const USAGE = "usage: review run --base <ref> [--out <file>] [--timeout-ms <n>]";

export function runReview(root, args, out, env = process.env) {
  const opt = (f) => (args.indexOf(f) >= 0 ? args[args.indexOf(f) + 1] : undefined);
  const baseRef = opt("--base");
  const timeoutMs = opt("--timeout-ms") === undefined ? DEFAULT_TIMEOUT_MS : Number(opt("--timeout-ms"));
  if (args[0] !== "run" || !baseRef || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    out.err(USAGE);
    return 2;
  }
  const r = review({ root, baseRef, timeoutMs, env });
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
        ...(r.blocking.length
          ? r.blocking.map((f) => `  ${f.text.replace(/\n/g, "\n  ")}`)
          : ["  (Codex counted a CRITICAL or HIGH finding but marked none; read the findings above)"]),
        "    fix: fix each and review again, or answer each in the pull request body with a reason; until then the pull request is a draft.",
      ].join("\n"),
    );
    return 1;
  }
  out.err(
    `review: NOT RUN (${r.reason})${r.detail ? `\n  x ${r.detail.replace(/\n/g, "\n    ")}` : ""}\n    fix: ${NOT_RUN_FIXES[r.reason]}\n  A review that did not run is not a pass: open the pull request as a draft that says so.`,
  );
  return 1;
}
