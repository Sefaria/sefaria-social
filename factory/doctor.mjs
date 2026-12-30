// `npm run factory -- doctor [--skip-tests]`: is the factory itself healthy? (plan 5.9)
// Fails when: a hook is registered but missing, or present but unregistered; a guard has no negative test, or its negative
// test does not pass; a required check named in the docs is not a job; a CI job is not aggregated by `result`; a skill's or
// agent's frontmatter is invalid, or a SKILL.md contains `$` followed by a digit; a protected path has no code owner;
// CLAUDE.md is over 150 lines; a relative docs link is broken; the pinned contract's hash differs from its recorded hash;
// a workflow job has no time limit, an unknown `needs` or an unpinned third-party action;
// (what the skills must say is read by factory/test/skills.test.mjs, not by doctor);
// factory/branches.json is missing or malformed, or ci.yml does not run on pushes to the default and landing branches;
// a document, skill or rule still names a command, hook, workflow, skill or file that spec 095 removed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { FactoryError, git, readText, walk } from "./lib/repo.mjs";
import { loadBranches } from "./lib/branches.mjs";
import { matchGlob } from "./lib/glob.mjs";
import { PROTECTED, SPECS } from "./lib/paths.mjs";
import { RULES as ATLAS } from "./atlas.mjs";
import { RULES as PROVE_RED } from "./prove-red.mjs";
import { RULES as PROMOTION } from "./promotion.mjs";
import { RULES as CHECK } from "./check.mjs";
import { RULES as RISK_FILES } from "./risk-files.mjs";
import { RULES as STOP_VERIFY } from "../.claude/hooks/stop-verify.mjs";

export const RULES = [
  "hooks-registered",
  "guard-tests",
  "required-checks",
  "result-needs",
  "skills",
  "agents",
  "codeowners",
  "claude-md-lines",
  "doc-links",
  "pinned-contract",
  "workflows",
  "landing-branch",
  "removed-names",
];

export const CLAUDE_MD_MAX = 150;
const FACTORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Every guard the factory ships, as "<module>/<rule>". Each needs a test tagged `@guard <id>` that injects the fault. */
export function allGuards() {
  const ns = (prefix, rules) => rules.map((r) => `${prefix}/${r}`);
  return [
    ...ns("atlas", ATLAS),
    ...ns("prove-red", PROVE_RED),
    ...ns("promotion", PROMOTION),
    ...ns("check", CHECK),
    ...ns("risk-files", RISK_FILES),
    ...ns("doctor", RULES),
    ...ns("hook/stop-verify", STOP_VERIFY),
  ];
}

const frontmatter = (text) => {
  const m = text?.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---/);
  if (!m) return null;
  try {
    return YAML.parse(m[1]) ?? {};
  } catch {
    return undefined;
  }
};

export function checkHooks(root) {
  const problems = [];
  const settingsText = readText(root, ".claude/settings.json");
  if (settingsText === null) return [".claude/settings.json is missing (hooks are registered there)"];
  let settings;
  try {
    settings = JSON.parse(settingsText);
  } catch (e) {
    return [`.claude/settings.json is not valid JSON: ${e.message}`];
  }
  const referenced = new Set();
  for (const groups of Object.values(settings.hooks ?? {}))
    for (const g of groups ?? [])
      for (const h of g.hooks ?? []) {
        const cmd = [h.command, ...(h.args ?? [])].join(" ");
        for (const m of cmd.matchAll(/\.claude\/hooks\/([\w.-]+\.mjs)/g)) referenced.add(m[1]);
      }
  const dir = path.join(root, ".claude/hooks");
  const present = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".mjs")) : [];
  for (const r of referenced)
    if (!present.includes(r)) problems.push(`hook .claude/hooks/${r} is registered in .claude/settings.json but missing`);
  for (const p of present)
    if (!referenced.has(p)) problems.push(`hook .claude/hooks/${p} exists but is not registered in .claude/settings.json`);
  return problems;
}

export function guardTags(root) {
  const tags = new Map();
  for (const file of [...walk(root, "factory"), ...walk(root, "test")].filter((f) => /\.test\.(mjs|ts)$/.test(f))) {
    const text = readText(root, file) ?? "";
    for (const m of text.matchAll(/^\s*\/\/\s*@guard\s+([\w/-]+)\s*$/gm)) {
      if (!tags.has(m[1])) tags.set(m[1], []);
      tags.get(m[1]).push(file);
    }
  }
  return tags;
}

export function checkGuardTests(root, guards = allGuards()) {
  const tags = guardTags(root);
  return guards
    .filter((g) => !tags.has(g))
    .map((g) => `guard '${g}' has no negative test (tag one with '@guard ${g}' in factory/test/)`);
}

function workflows(root) {
  const dir = path.join(root, ".github/workflows");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => {
      const rel = `.github/workflows/${f}`;
      try {
        return { rel, data: YAML.parse(readText(root, rel)) ?? {} };
      } catch (e) {
        return { rel, data: {}, error: e.message };
      }
    });
}

export function checkRequiredChecks(root) {
  const problems = [];
  const wfs = workflows(root);
  const jobNames = new Set();
  for (const w of wfs) {
    if (w.error) problems.push(`${w.rel} is not valid YAML: ${w.error}`);
    for (const [key, job] of Object.entries(w.data.jobs ?? {})) jobNames.add(job?.name ?? key);
  }
  const named = new Map();
  const docs = [...walk(root, "docs").filter((f) => f.endsWith(".md")), "CLAUDE.md"].filter((f) => f !== "docs/PLAN.md");
  for (const file of docs) {
    const text = readText(root, file);
    if (!text) continue;
    let inSection = false;
    for (const line of text.split("\n")) {
      if (/^#{1,6}\s/.test(line)) inSection = /^#{1,6}\s+required checks?\b/i.test(line);
      const phrase = [...line.matchAll(/required (?:status )?checks? (?:is|are) ((?:`[a-z0-9-]+`(?:,? (?:and )?)?)+)/gi)].flatMap(
        (m) => [...m[1].matchAll(/`([a-z0-9-]+)`/g)].map((x) => x[1]),
      );
      const fromSection =
        inSection && /^\s*[-*|]/.test(line) ? [...line.matchAll(/`([a-z0-9-]+)`/g)].map((x) => x[1]).slice(0, 1) : [];
      for (const n of [...phrase, ...fromSection]) if (!named.has(n)) named.set(n, file);
    }
  }
  for (const [n, file] of named)
    if (!jobNames.has(n)) problems.push(`required check '${n}' (named in ${file}) is not a job in .github/workflows/`);
  return problems;
}

export function checkResultNeeds(root) {
  const problems = [];
  const ci = workflows(root).find((w) => w.rel.endsWith("/ci.yml"));
  if (!ci) return [".github/workflows/ci.yml is missing"];
  const jobs = ci.data.jobs ?? {};
  if (!jobs.result) return ["ci.yml has no `result` job (the one required check)"];
  const needs = new Set([].concat(jobs.result.needs ?? []));
  for (const key of Object.keys(jobs))
    if (key !== "result" && !needs.has(key))
      problems.push(`ci.yml job '${key}' is not in result.needs, so its failure would not block a merge`);
  for (const n of needs) if (!jobs[n]) problems.push(`result.needs names '${n}', which is not a job in ci.yml`);
  for (const n of needs)
    if (!new RegExp(`needs\\.${n.replace(/-/g, "\\-")}\\.result`).test(JSON.stringify(jobs.result)))
      problems.push(`result's script does not read needs.${n}.result`);
  return problems;
}

export function checkSkills(root) {
  const problems = [];
  const dir = path.join(root, ".claude/skills");
  if (!existsSync(dir)) return problems;
  for (const name of readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)) {
    const rel = `.claude/skills/${name}/SKILL.md`;
    const text = readText(root, rel);
    if (text === null) {
      problems.push(`${rel} is missing`);
      continue;
    }
    const fm = frontmatter(text);
    if (!fm) {
      problems.push(`${rel} has no valid YAML frontmatter`);
      continue;
    }
    if (fm.name !== name) problems.push(`${rel} frontmatter name '${fm.name}' must equal the folder name '${name}'`);
    if (!/^[a-z0-9-]{1,64}$/.test(String(fm.name ?? "")))
      problems.push(`${rel} name must be lowercase letters, digits and hyphens (max 64)`);
    const d = String(fm.description ?? "");
    if (!d) problems.push(`${rel} has no description`);
    else {
      if (d.length > 1024) problems.push(`${rel} description is over 1024 characters`);
      if (!/\buse (it |this )?when\b/i.test(d)) problems.push(`${rel} description must say when to use it ("Use when …")`);
      if (!/\b(do not|don't|not for|never)\b/i.test(d))
        problems.push(`${rel} description must say when not to use it ("Do not use …")`);
    }
    text.split("\n").forEach((line, i) => {
      if (/\$\d/.test(line))
        problems.push(
          `${rel}:${i + 1} contains '$' followed by a digit, which skill arguments replace; move the snippet to a script`,
        );
    });
  }
  return problems;
}

const READ_ONLY_AGENTS = { reviewer: ["Read", "Grep", "Glob"] };

export function checkAgents(root) {
  const problems = [];
  const dir = path.join(root, ".claude/agents");
  if (!existsSync(dir)) return problems;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    const rel = `.claude/agents/${file}`;
    const fm = frontmatter(readText(root, rel));
    const name = file.replace(/\.md$/, "");
    if (!fm) {
      problems.push(`${rel} has no valid YAML frontmatter`);
      continue;
    }
    if (fm.name !== name) problems.push(`${rel} name '${fm.name}' must equal the file name '${name}'`);
    if (!fm.description) problems.push(`${rel} has no description`);
    if (!fm.tools) problems.push(`${rel} must list its tools (least privilege)`);
    const allowed = READ_ONLY_AGENTS[name];
    if (allowed && fm.tools) {
      const tools = String(fm.tools)
        .split(/[\s,]+/)
        .filter(Boolean);
      const extra = tools.filter((t) => !allowed.includes(t));
      if (extra.length) problems.push(`${rel} may use only ${allowed.join(", ")}; it lists ${extra.join(", ")}`);
    }
  }
  return problems;
}

function codeownersRules(text) {
  return (text ?? "")
    .split("\n")
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter(Boolean)
    .map((l) => {
      const [pattern, ...owners] = l.split(/\s+/);
      let g = pattern.replace(/^\//, "");
      const anchored = pattern.startsWith("/") || pattern.replace(/\/$/, "").includes("/");
      if (g.endsWith("/")) g += "**";
      else if (!/[*?]/.test(g.split("/").pop())) g = `{${g},${g}/**}`;
      if (!anchored) g = `**/${g}`;
      return { pattern, glob: g, owners };
    });
}

export function checkCodeowners(root) {
  const text = readText(root, ".github/CODEOWNERS");
  if (text === null) return [".github/CODEOWNERS is missing"];
  const rules = codeownersRules(text);
  const problems = [];
  for (const p of [...PROTECTED, ...SPECS]) {
    const probe = p.endsWith("/**") ? `${p.slice(0, -3)}/probe/file.ts` : p;
    const last = rules.filter((r) => matchGlob(r.glob, probe)).pop();
    if (!last || last.owners.length === 0 || !last.owners.every((o) => /^@[\w.-]+(\/[\w.-]+)?$|^[^@\s]+@[^@\s]+$/.test(o)))
      problems.push(`protected path '${p}' has no code owner in .github/CODEOWNERS`);
  }
  return problems;
}

export function checkClaudeMd(root) {
  const text = readText(root, "CLAUDE.md");
  if (text === null) return ["CLAUDE.md is missing"];
  const n = text.replace(/\n$/, "").split("\n").length;
  return n > CLAUDE_MD_MAX ? [`CLAUDE.md has ${n} lines (limit ${CLAUDE_MD_MAX}); move procedures into skills`] : [];
}

export function checkDocLinks(root) {
  const problems = [];
  const files = walk(root).filter((f) => f.endsWith(".md") && !f.startsWith("node_modules/"));
  for (const file of files) {
    const text = readText(root, file) ?? "";
    let fenced = false;
    text.split("\n").forEach((line, i) => {
      if (/^\s*```/.test(line)) fenced = !fenced;
      if (fenced) return;
      for (const m of line.replace(/`[^`]*`/g, "").matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        const target = m[1];
        if (/^([a-z]+:|#|\/\/)/i.test(target) || target.startsWith("<")) continue;
        const clean = decodeURIComponent(target.split("#")[0].split("?")[0]);
        if (!clean) continue;
        const resolved = path.normalize(path.join(path.dirname(file), clean));
        if (resolved.startsWith("..") || !existsSync(path.join(root, resolved)))
          problems.push(`${file}:${i + 1} links to '${target}', which does not exist`);
      }
    });
  }
  return problems;
}

export function checkPinnedContract(root) {
  const dir = "packages/host-contract/pinned";
  if (!existsSync(path.join(root, dir))) return [];
  const recorded = (readText(root, `${dir}/contract.sha256`) ?? "").trim();
  const h = createHash("sha256");
  for (const f of walk(root, dir).filter((f) => !f.endsWith("contract.sha256")))
    h.update(`${f.slice(dir.length + 1)}\0`)
      .update(readText(root, f) ?? "")
      .update("\0");
  const actual = `sha256:${h.digest("hex")}`;
  if (!recorded) return [`${dir}/contract.sha256 is missing; the pinned contract must record its hash (contract-sync writes it)`];
  return recorded === actual
    ? []
    : [
        `pinned contract hash ${actual} differs from the recorded ${recorded}; re-run the contract-sync skill instead of editing pinned files`,
      ];
}

/** Workflow hygiene the factory relies on: time limits, valid needs, pinned third-party actions. */
export function checkWorkflows(root) {
  const problems = [];
  for (const w of workflows(root)) {
    if (w.error) continue; // reported by required-checks
    if (!w.data.on) problems.push(`${w.rel} has no 'on' trigger`);
    if (!w.data.permissions) problems.push(`${w.rel} has no top-level 'permissions' (default to contents: read)`);
    const jobs = w.data.jobs ?? {};
    for (const [key, job] of Object.entries(jobs)) {
      const at = `${w.rel} job '${key}'`;
      if (!job?.uses && typeof job?.["timeout-minutes"] !== "number") problems.push(`${at} has no timeout-minutes`);
      for (const n of [].concat(job?.needs ?? [])) if (!jobs[n]) problems.push(`${at} needs '${n}', which is not a job here`);
      for (const s of job?.steps ?? []) {
        const u = String(s?.uses ?? "");
        if (!u || u.startsWith("./") || u.startsWith("docker://") || /^actions\//.test(u)) continue;
        if (!/@[0-9a-f]{40}$/.test(u)) problems.push(`${at} uses ${u}; pin third-party actions to a full commit SHA`);
      }
    }
  }
  return problems;
}

const CI_WORKFLOW = ".github/workflows/ci.yml";

/**
 * Does a workflow's `on` run on every push to `branch`? `on: push` (or a list holding it) and a `push:` with no filter run on
 * every branch; a `branches:` list must name the branch exactly (no globs are read). A filter that can skip a push to it
 * counts as no: `branches-ignore`, `paths` or `paths-ignore`, a negated pattern (`'!dev'`) in `branches`, and `tags` or
 * `tags-ignore` without `branches` (GitHub then runs the workflow for tags only).
 */
function pushesTo(on, branch) {
  if (on === "push" || (Array.isArray(on) && on.includes("push"))) return true;
  if (on === null || typeof on !== "object" || !("push" in on)) return false;
  const push = on.push ?? {};
  if (push === null || typeof push !== "object") return false;
  if (["branches-ignore", "paths", "paths-ignore"].some((k) => k in push)) return false;
  if (push.branches === undefined) return !("tags" in push || "tags-ignore" in push);
  const listed = [].concat(push.branches).map(String);
  // A negated pattern ('!dev') can exclude a branch the list names; it is not evaluated, so it counts as no.
  return !listed.some((b) => b.startsWith("!")) && listed.includes(branch);
}

/**
 * The branch names (factory/branches.json, spec 092) load from this repository's own file, and CI runs on pushes to the
 * default branch and to the landing branch, so a build that lands on the landing branch gets CI's `result` there too.
 */
export function checkBranches(root) {
  let names;
  try {
    names = loadBranches(root);
  } catch (e) {
    if (e instanceof FactoryError) return [e.message];
    throw e;
  }
  const ci = workflows(root).find((w) => w.rel === CI_WORKFLOW);
  if (!ci) return [`${CI_WORKFLOW} is missing, so CI runs on neither the default nor the landing branch`];
  if (ci.error) return []; // reported by required-checks
  const listed = [].concat(ci.data.on?.push?.branches ?? []).join(", ") || "none";
  return [
    ["default", names.default],
    ["landing", names.landing],
  ]
    .filter(([, name]) => !pushesTo(ci.data.on, name))
    .map(([role, name]) => `${CI_WORKFLOW} does not run on pushes to the ${role} branch '${name}' (on.push.branches: ${listed})`);
}

/** The commands spec 095 removed (`prove-red` stays; only the CI job of that name went). */
const GONE_COMMANDS =
  "approval|approve|aside|collection|compile|flake|gate|holdout|landable|metrics|next|preflight|present|qa-recount|quality-score|quarantine|report|retro|review|since-approval|stop|surfaces";

const oneOf = (patterns, flags) => new RegExp(patterns.map((re) => re.source).join("|"), flags);

/*
 * What spec 095 removed, as `removed-names` finds it. These documents are also about the product, so a form is
 * listed only when it can hardly mean anything else: a plain word ("gate", "Codex", "work order") only as a command or a
 * tool's name, a file name only at its old path. `work(?:order)` keeps the whole word out of factory/, where nothing may
 * read that file (AC-008).
 */

/** Commands, hooks, jobs, skills, agents and words, in any capitals. */
const NAMES = oneOf(
  [
    new RegExp(`(?:\\bfactory -- |(?<=\`)factory |\\bfactory\\/cli\\.mjs )(?:${GONE_COMMANDS})\\b`),
    // In backticks with no `factory` in front: with its argument when the command is a plain word.
    /(?<=`)(?:approve|compile|aside|present|gate|preflight|quarantine|holdout)(?= (?:NNN\b|\d{3}\b|--))/,
    /(?<=`)(?:quality-score|since-approval|landable)(?=[` ])/,
    /(?<=`)(?:(?:approval|review) (?:check|run)\b|report --(?:json|notify)\b|(?:next|stop|report) (?:NNN|\d{3})\b)/,
    /(?<=`)(?:retro --|metrics append\b)/,
    /\b(?:stop|aside) --reason\b/,
    /(?<![\w./-])\/retro\b(?![\w/-])/,
    /\bcodex (?:cli|exec)\b|\bcodex-review\b|\breviewed by codex\b/,
    /\b(?:guard-paths|spec-gate|agent-review|agent-qa|spec-approval|agent-lanes)\b/,
    /\b(?:qa-plan|qa-run|qa-runner|qa-recount)\b|\bskills\/retro\b|`retro` skill/,
    /`skeptic` agent\b|\bskeptic agent\b|\bagents\/skeptic\b/,
    /\bwork(?:order)(?:s|\.json)?\b|\bwork-order task\b|\bapprove spec (?:NNN|\d{3})\b/,
  ],
  "gi",
);

/** Files, at the paths they had. */
const FILES = oneOf(
  [
    /\bfactory\/(?:approval-github|approval|approve|build|compile|gate|holdout|metrics|preflight|present|qa|quality-score|retro|review|since-approval|surfaces|test-health)\.mjs\b/,
    /\bfactory\/(?:owners\.json|surface-map\.yaml|quarantine\.yaml|prompts)\b/,
    /\bfactory\/schemas\/(?:approvals|tasks|work(?:order))\.schema\.json\b/,
    /\bspecs\/approvals\.json\b/,
    /\bspecs\/(?:[^\s`"'()/]+\/)*(?:tasks\.yaml|page\.json|aside\.json|stop\.json|figures\.html)\b/,
    /\.factory\/active\.json\b|\bbuild-task\/scripts\/activate\.mjs\b|\brunbooks\/holdout\.md\b/,
    /\bholdout-failure\.yml\b|\bstryker\.config\.json\b|\bworkflows\/(?:security-review|nightly|retro)\.yml\b/,
    /\.github\/actions\/metrics\b|\bdocs\/QUALITY_SCORE\.md\b/,
  ],
  "g",
);

/** The removed names on one line, left to right; a name inside another that was found is not reported again. */
function removedNames(line) {
  let end = 0;
  return [...line.matchAll(FILES), ...line.matchAll(NAMES)]
    .sort((a, b) => a.index - b.index)
    .filter((m) => m.index >= end && (end = m.index + m[0].length))
    .map((m) => m[0]);
}

/**
 * Files nothing reads that are still in the repository: the setup checklist names them, spelled exactly, so a person deletes
 * them.
 */
const LEFT_BEHIND = /^(?:specs\/approvals\.json|work(?:order)\.json|specs\/(?:[^/]+\/)*(?:tasks\.yaml|page\.json))$/;
const CHECKLIST = "docs/runbooks/setup-checklist.md";

/**
 * Records of what was (AC-014): decisions, retros, the plans of finished milestones, the atlas's log and one-off scripts, and
 * the owner's plan, whose section 5 says that docs/factory-design.md replaces it.
 */
const HISTORY =
  /^docs\/(?:decisions\/|retros\/2[^/]*\.md$|plans\/|features\/(?:CHANGELOG\.md$|tools\/)|runbooks\/morning-summary\.md$|PLAN\.md$)/;
const SETTINGS = ".claude/settings.json";

/** A file's text, without the deny rules of the settings file: they are the owner's permissions, not instructions. */
function namingText(root, file) {
  const text = readText(root, file) ?? "";
  if (file !== SETTINGS) return text;
  let deny = [];
  try {
    deny = JSON.parse(text).permissions?.deny ?? [];
  } catch {
    // Not JSON (reported by hooks-registered): every line is read.
  }
  return deny.reduce((rest, rule) => rest.replaceAll(JSON.stringify(rule), '""'), text);
}

export function checkRemovedNames(root) {
  const problems = [];
  // Tracked files only: another session's checkout or a person's own settings are no part of the repository.
  const tracked = git(root, ["ls-files", "-z", "--", "docs", ".claude", "CLAUDE.md", "REVIEW.md"]).split("\0");
  for (const file of tracked.filter((f) => f !== "" && !HISTORY.test(f)).sort()) {
    namingText(root, file)
      .split("\n")
      .forEach((line, i) => {
        for (const name of removedNames(line)) {
          if (file === CHECKLIST && LEFT_BEHIND.test(name)) continue;
          problems.push(`${file}:${i + 1} names '${name}', which spec 095 removed`);
        }
      });
  }
  return problems;
}

export function runChecks(root) {
  return [
    ["hooks-registered", checkHooks(root)],
    ["guard-tests", checkGuardTests(root)],
    ["required-checks", checkRequiredChecks(root)],
    ["result-needs", checkResultNeeds(root)],
    ["skills", checkSkills(root)],
    ["agents", checkAgents(root)],
    ["codeowners", checkCodeowners(root)],
    ["claude-md-lines", checkClaudeMd(root)],
    ["doc-links", checkDocLinks(root)],
    ["pinned-contract", checkPinnedContract(root)],
    ["workflows", checkWorkflows(root)],
    ["landing-branch", checkBranches(root)],
    ["removed-names", checkRemovedNames(root)],
  ];
}

/** Run the guards' negative tests: they must pass (each asserts that its guard turns red on the injected fault). */
export function runGuardTests(root) {
  const files = [...new Set([...guardTags(root).values()].flat())];
  if (files.length === 0) return ["no guard tests found"];
  const vitest = path.join(FACTORY_ROOT, "node_modules", ".bin", "vitest");
  const r = spawnSync(vitest, ["run", ...files, "--reporter=dot"], {
    cwd: root,
    encoding: "utf8",
    timeout: 600_000,
    env: { ...process.env, FORCE_COLOR: "0" },
  });
  if (r.status === 0) return [];
  const tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().split("\n").slice(-25).join("\n");
  return [`guard negative tests failed (a guard did not turn red when its fault was injected):\n${tail}`];
}

export function runDoctor(root, args, out) {
  const results = runChecks(root);
  if (!args.includes("--skip-tests")) results.push(["guard-tests (run)", runGuardTests(root)]);
  const bad = results.filter(([, p]) => p.length);
  for (const [name, p] of results) {
    if (p.length) for (const x of p) out.err(`  x [${name}] ${x}`);
    else out.log(`  ok ${name}`);
  }
  (bad.length ? out.err : out.log)(
    `doctor: ${bad.length ? "FAIL" : "PASS"} (${results.length} checks${args.includes("--skip-tests") ? "; guard tests not run here, CI runs them in the factory project" : ""})`,
  );
  return bad.length ? 1 : 0;
}
