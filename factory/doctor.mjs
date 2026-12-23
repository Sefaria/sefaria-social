// `npm run factory -- doctor [--skip-tests]`: is the factory itself healthy? (plan 5.9)
// Fails when: a hook is registered but missing, or present but unregistered; a guard has no negative test, or its negative
// test does not pass; a required check named in the docs is not a job; a CI job is not aggregated by `result`; a skill's or
// agent's frontmatter is invalid, or a SKILL.md contains `$` followed by a digit; a protected path has no code owner;
// CLAUDE.md is over 150 lines; a relative docs link is broken; the pinned contract's hash differs from its recorded hash;
// an agent job is uncapped, ungated or holds a credential it must not (F2); a workflow job has no time limit, an unknown
// `needs`, or an unpinned third-party action; a surface used by a spec or the atlas is missing from factory/surface-map.yaml;
// the build skills lose an instruction that keeps a build going and honest, or the grilling skill a step (spec 094);
// the build skill loses its review step, or the plan skill its closing steps (render, publish, record the page);
// factory/branches.json is missing or malformed, or ci.yml does not run on pushes to the default and landing branches.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { FactoryError, readText, walk } from "./lib/repo.mjs";
import { loadBranches } from "./lib/branches.mjs";
import { matchGlob } from "./lib/glob.mjs";
import { APPROVALS_FILE, PROTECTED, SPECS } from "./lib/paths.mjs";
import { RULES as COMPILE } from "./compile.mjs";
import { RULES as APPROVE } from "./approve.mjs";
import { RULES as APPROVAL, loadOwners } from "./approval.mjs";
import { RULES as GATE } from "./gate.mjs";
import { RULES as ATLAS } from "./atlas.mjs";
import { RULES as PROVE_RED } from "./prove-red.mjs";
import { RULES as PREFLIGHT } from "./preflight.mjs";
import { RULES as METRICS } from "./metrics.mjs";
import { RULES as SURFACES, loadSurfaceMap } from "./surfaces.mjs";
import { RULES as QA } from "./qa.mjs";
import { RULES as TEST_HEALTH } from "./test-health.mjs";
import { RULES as RETRO } from "./retro.mjs";
import { RULES as QUALITY } from "./quality-score.mjs";
import { RULES as HOLDOUT } from "./holdout.mjs";
import { RULES as REVIEW } from "./review.mjs";
import { ASIDE_REASONS, RULES as PRESENT, STOP_REASONS } from "./present.mjs";
import { RULES as BUILD } from "./build.mjs";
import { RULES as SINCE_APPROVAL } from "./since-approval.mjs";
import { listSpecs, loadFeatures, loadSpec } from "./lib/spec.mjs";
import { RULES as GUARD_PATHS } from "../.claude/hooks/guard-paths.mjs";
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
  "agent-jobs",
  "workflows",
  "surface-map",
  "owners",
  "approval-workflow",
  "build-review-step",
  "qualified-trailer",
  "plan-page-step",
  "build-spec-steps",
  "build-goes-on",
  "grill-steps",
  "scheduled-retro",
  "landing-branch",
];

export const CLAUDE_MD_MAX = 150;
const FACTORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Every guard the factory ships, as "<module>/<rule>". Each needs a test tagged `@guard <id>` that injects the fault. */
export function allGuards() {
  const ns = (prefix, rules) => rules.map((r) => `${prefix}/${r}`);
  return [
    ...ns("compile", COMPILE),
    ...ns("approve", APPROVE),
    ...ns("approval", APPROVAL),
    ...ns("gate", GATE),
    ...ns("atlas", ATLAS),
    ...ns("prove-red", PROVE_RED),
    ...ns("preflight", PREFLIGHT),
    ...ns("metrics", METRICS),
    ...ns("surfaces", SURFACES),
    ...ns("qa", QA),
    ...ns("test-health", TEST_HEALTH),
    ...ns("retro", RETRO),
    ...ns("quality-score", QUALITY),
    ...ns("holdout", HOLDOUT),
    ...ns("review", REVIEW),
    ...ns("present", PRESENT),
    ...ns("build", BUILD),
    ...ns("since-approval", SINCE_APPROVAL),
    ...ns("doctor", RULES),
    ...ns("hook/guard-paths", GUARD_PATHS),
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
  // A reporter job that needs `result` (it runs after it, e.g. `metrics`) cannot be in result.needs; it never blocks a merge.
  const reporter = (key) => [].concat(jobs[key]?.needs ?? []).includes("result");
  for (const key of Object.keys(jobs))
    if (key !== "result" && !needs.has(key) && !reporter(key))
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

const READ_ONLY_AGENTS = { reviewer: ["Read", "Grep", "Glob"], skeptic: ["Read", "Grep", "Glob"] };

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
  for (const p of [...PROTECTED, ...SPECS, APPROVALS_FILE]) {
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

const AGENT_ACTION = /^anthropics\/claude-code-action@/;
const SECURITY_ACTION = /^anthropics\/claude-code-security-review@/;
/** Secrets an agent job may read. Deploy credentials and the holdout key are never among them (plan 5.8). */
export const AGENT_SECRETS = ["ANTHROPIC_API_KEY", "GITHUB_TOKEN"];
/** The only workflows that may read the holdout deploy key (plan 5.5 L5b). */
export const HOLDOUT_WORKFLOWS = [".github/workflows/nightly.yml", ".github/workflows/release.yml"];

const secretsIn = (obj) => [...new Set([...JSON.stringify(obj ?? {}).matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))];

/**
 * Every job that runs an agent action: an explicit timeout, gated on a preflight job's `run` output (so it skips with a notice
 * when credentials are absent), capped turns, an explicit model, a minimal tool list, forks refused, the action pinned to a
 * commit, and no secret beyond the Anthropic key and the workflow token.
 */
export function checkAgentJobs(root) {
  const problems = [];
  for (const w of workflows(root)) {
    const jobs = w.data.jobs ?? {};
    for (const [key, job] of Object.entries(jobs)) {
      const steps = job?.steps ?? [];
      const agentSteps = steps.filter((s) => AGENT_ACTION.test(s?.uses ?? "") || SECURITY_ACTION.test(s?.uses ?? ""));
      if (!agentSteps.length) continue;
      const at = `${w.rel} job '${key}'`;
      if (typeof job["timeout-minutes"] !== "number") problems.push(`${at} runs an agent without timeout-minutes`);
      const needs = [].concat(job.needs ?? []);
      const gate = needs.find((n) => {
        const pre = jobs[n];
        const runsPreflight = JSON.stringify(pre?.steps ?? []).includes("factory/preflight.mjs");
        return runsPreflight && new RegExp(`needs\\.${n}\\.outputs\\.run\\s*==\\s*'true'`).test(String(job.if ?? ""));
      });
      if (!gate)
        problems.push(
          `${at} is not gated on a preflight job (needs: <job running factory/preflight.mjs>, if: needs.<job>.outputs.run == 'true'), so it would fail instead of skipping when credentials are absent`,
        );
      for (const s of agentSteps) {
        if (!/@[0-9a-f]{40}$/.test(s.uses)) problems.push(`${at} uses ${s.uses}; pin agent actions to a full commit SHA`);
        const w2 = s.with ?? {};
        if (AGENT_ACTION.test(s.uses)) {
          const args = String(w2.claude_args ?? "");
          if (!/--max-turns\s+\d+/.test(args)) problems.push(`${at} has no --max-turns in claude_args`);
          if (!/--model\s+\S+/.test(args)) problems.push(`${at} has no --model in claude_args`);
          if (!/--allowedTools\s+\S+/.test(args)) problems.push(`${at} has no --allowedTools in claude_args`);
          if (/Bash\(\*\)|--dangerously-skip-permissions|bypassPermissions/.test(args))
            problems.push(`${at} allows every command; list the exact tools it needs`);
          if (String(w2.allow_fork_prs) !== "false") problems.push(`${at} must set allow_fork_prs: "false"`);
          if (!String(w2.prompt ?? "").trim()) problems.push(`${at} has no explicit prompt`);
        } else {
          if (!w2["claudecode-timeout"]) problems.push(`${at} must set claudecode-timeout for the security review`);
          if (!/head\.repo\.full_name\s*==\s*github\.repository/.test(String(job.if ?? "")))
            problems.push(
              `${at} must refuse forks in its if: (github.event.pull_request.head.repo.full_name == github.repository)`,
            );
        }
      }
      const allowed = [...AGENT_SECRETS, ...(HOLDOUT_WORKFLOWS.includes(w.rel) ? ["HOLDOUT_DEPLOY_KEY"] : [])];
      const extra = secretsIn(job).filter((x) => !allowed.includes(x));
      if (extra.length) problems.push(`${at} reads secret(s) ${extra.join(", ")}; agent jobs get only ${allowed.join(", ")}`);
    }
  }
  return problems;
}

/** Workflow hygiene the factory relies on: time limits, valid needs, pinned third-party actions, the holdout key's scope. */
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
      if (secretsIn(job).includes("HOLDOUT_DEPLOY_KEY") && !HOLDOUT_WORKFLOWS.includes(w.rel))
        problems.push(
          `${at} reads HOLDOUT_DEPLOY_KEY; only ${HOLDOUT_WORKFLOWS.join(" and ")} may check out the holdout repository`,
        );
    }
  }
  return problems;
}

/** Every surface named by a spec or an atlas entry exists in factory/surface-map.yaml, and the map is well formed. */
export function checkSurfaceMap(root) {
  if (readText(root, "factory/surface-map.yaml") === null) return ["factory/surface-map.yaml is missing"];
  let map;
  try {
    map = loadSurfaceMap(root);
  } catch (e) {
    return [e.message];
  }
  const problems = map.problems.map((p) => `factory/surface-map.yaml: ${p}`);
  const known = new Set(Object.keys(map.surfaces));
  for (const s of listSpecs(root)) {
    let spec;
    try {
      spec = loadSpec(root, s.id);
    } catch {
      continue; // spec problems are the compiler's and the gate's job
    }
    for (const k of spec.frontmatter?.surfaces ?? [])
      if (!known.has(k)) problems.push(`spec ${s.id} names surface '${k}', which is not in factory/surface-map.yaml`);
  }
  for (const f of loadFeatures(root).data.features ?? [])
    for (const k of f.surfaces ?? [])
      if (!known.has(k)) problems.push(`atlas entry ${f.id} names surface '${k}', which is not in factory/surface-map.yaml`);
  return problems;
}

/** factory/owners.json names at least one person who may approve a spec on its pull request (spec 087). */
export function checkOwners(root) {
  return loadOwners(root).problems;
}

const APPROVAL_WORKFLOW = ".github/workflows/spec-approval.yml";
const CI_WORKFLOW = ".github/workflows/ci.yml";

/**
 * Approval on the pull request is wired end to end (spec 087): the recording workflow listens to comments and reviews, runs
 * the factory from the default branch and never the pull request's code, and CI's spec-gate job fetches the evidence.
 */
export function checkApprovalWorkflow(root) {
  const all = workflows(root);
  const w = all.find((x) => x.rel === APPROVAL_WORKFLOW);
  if (!w) return [`${APPROVAL_WORKFLOW} is missing: an owner's 'approve spec NNN' comment would never be recorded`];
  if (w.error) return []; // reported by required-checks
  const problems = [];
  const on = w.data.on ?? {};
  const types = (e) => [].concat(on[e]?.types ?? []);
  if (!types("issue_comment").includes("created")) problems.push(`${APPROVAL_WORKFLOW} does not run on issue_comment (created)`);
  if (!types("pull_request_review").includes("submitted"))
    problems.push(`${APPROVAL_WORKFLOW} does not run on pull_request_review (submitted)`);
  if (on.pull_request_target !== undefined) problems.push(`${APPROVAL_WORKFLOW} must not run on pull_request_target`);
  const steps = Object.values(w.data.jobs ?? {}).flatMap((j) => j?.steps ?? []);
  if (!steps.some((s) => /(?:cli\.mjs|factory --) approval on-event\b/.test(String(s?.run ?? ""))))
    problems.push(`${APPROVAL_WORKFLOW} has no step that runs 'approval on-event'`);
  for (const s of steps) {
    if (!/^actions\/checkout@/.test(String(s?.uses ?? ""))) continue;
    const ref = String(s.with?.ref ?? "");
    if (!/^\$\{\{\s*github\.event\.repository\.default_branch\s*\}\}$/.test(ref))
      problems.push(
        `${APPROVAL_WORKFLOW} checks out '${ref || "the event's ref"}'; it must check out the default branch, never pull request code`,
      );
  }
  for (const s of steps)
    if (/\$\{\{\s*github\.event\.(comment|review)\.body/.test(String(s?.run ?? "")))
      problems.push(`${APPROVAL_WORKFLOW} puts the comment's text into a shell command; read it from the event file`);
  const gateJob = all.find((x) => x.rel === CI_WORKFLOW)?.data.jobs?.["spec-gate"];
  if (!(gateJob?.steps ?? []).some((s) => /(?:cli\.mjs|factory --) approval evidence\b/.test(String(s?.run ?? ""))))
    problems.push(`${CI_WORKFLOW} job 'spec-gate' has no step that runs 'approval evidence', so the gate never sees an approval`);
  return problems;
}

const BUILD_SKILL = ".claude/skills/build-task/SKILL.md";

/**
 * Spec 088: the build-task skill runs the independent review after /verify and before the pull request, and says that a
 * blocking, stale or not-run review makes the pull request a draft. The skill is the only place that step lives, so an
 * edit that drops or moves it would end the review without anything turning red.
 */
export function checkBuildReview(root) {
  const text = readText(root, BUILD_SKILL)?.replace(/\r\n/g, "\n");
  if (text == null) return [`${BUILD_SKILL} is missing, so no build runs the independent review`];
  const steps = skillSteps(text);
  const first = (re) => steps.findIndex((s) => re.test(s));
  const review = first(/factory -- review run\b/);
  const verify = first(/(^|[^\w-])\/verify\b/);
  const pr = first(/\bopen\w* (the|a) (draft )?(PR|pull request)\b/i);
  const problems = [];
  if (review === -1)
    problems.push(`${BUILD_SKILL} has no step that runs \`npm run factory -- review run\`, so no build is reviewed`);
  else {
    if (verify === -1 || review <= verify)
      problems.push(`${BUILD_SKILL}: the review step must come after the step that runs /verify`);
    if (pr === -1 || review >= pr)
      problems.push(`${BUILD_SKILL}: the review step must come before the step that opens the pull request`);
  }
  const paragraphs = text.split(/\n[ \t]*\n|\n(?=\d+\. )/);
  if (!paragraphs.some((p) => [/\bblocking\b/i, /\bstale\b/i, /\bnot[ -]run\b/i, /\bdraft\b/i].every((re) => re.test(p))))
    problems.push(
      `${BUILD_SKILL} does not say that a blocking, stale or not-run review makes the pull request a draft (one rule or step must name all four words)`,
    );
  return problems;
}

/**
 * Spec 092 (AC-009): the build-task skill writes the task trailer with its spec number (`--trailer "Task: NNN/T-xxx"`), so
 * a pull request that names several specs is judged task by task. An edit back to the bare `Task: T-xxx` would make such a
 * pull request ambiguous at the gate with nothing turning red here.
 */
export function checkBuildTrailer(root) {
  const text = readText(root, BUILD_SKILL)?.replace(/\r\n/g, "\n");
  if (text == null) return [`${BUILD_SKILL} is missing, so no build is told how to write the task trailer`];
  const problems = [];
  const bare = text.match(/\bTask:\s*T-(?:\d{3}|xxx)\b/);
  if (bare)
    problems.push(
      `${BUILD_SKILL} writes the task trailer without its spec number ('${bare[0]}'); write it as --trailer "Task: NNN/T-xxx"`,
    );
  else if (!/--trailer\s+(["'])Task: NNN\/T-xxx\1/.test(text))
    problems.push(`${BUILD_SKILL} has no commit rule that writes --trailer "Task: NNN/T-xxx"`);
  return problems;
}

/** The numbered items of a skill's `## Steps` section, in order (an item runs until the next numbered line). */
function skillSteps(text) {
  const section = text.split(/^## Steps[ \t]*$/m)[1]?.split(/^## /m)[0] ?? "";
  return section.split(/\n(?=\d+\. )/).filter((s) => /^\s*\d+\. /.test(s));
}

const PLAN_SKILL = ".claude/skills/plan-spec/SKILL.md";

/**
 * Spec 091 (AC-004): the plan-spec skill ends with the page the owner approves from. After the compile step, in this order:
 * a step that renders it (`factory -- present`), a step that publishes it, and a step that records its address in page.json.
 * Nothing else makes a planning session do these, so an edit that drops or reorders one would go unnoticed.
 */
export function checkPlanPage(root) {
  const text = readText(root, PLAN_SKILL)?.replace(/\r\n/g, "\n");
  if (text == null) return [`${PLAN_SKILL} is missing, so no plan ends with a page`];
  const steps = skillSteps(text);
  const first = (re) => steps.findIndex((s) => re.test(s));
  const compile = first(/factory -- compile\b/);
  const present = first(/factory -- present\b/);
  const publish = first(/\bpublish/i);
  const record = first(/\bpage\.json\b/);
  const problems = [];
  if (compile === -1) problems.push(`${PLAN_SKILL} has no step that compiles the work order (\`factory -- compile\`)`);
  if (present === -1)
    problems.push(
      `${PLAN_SKILL} has no step that renders the plan page with \`npm run factory -- present\`, so no plan gets a page`,
    );
  else if (compile !== -1 && present <= compile)
    problems.push(`${PLAN_SKILL}: the step that renders the page (\`factory -- present\`) must come after the compile step`);
  if (publish === -1)
    problems.push(`${PLAN_SKILL} has no step that publishes the rendered page, so the owner has no page to approve from`);
  else if (present !== -1 && publish <= present)
    problems.push(
      `${PLAN_SKILL}: the step that publishes the page must come after the step that renders it (\`factory -- present\`)`,
    );
  if (record === -1)
    problems.push(
      `${PLAN_SKILL} has no step that records the page's address in \`specs/NNN-slug/page.json\`, so nobody can find the page`,
    );
  else if (publish !== -1 && record <= publish)
    problems.push(`${PLAN_SKILL}: the step that writes page.json must come after the step that publishes the page`);
  return problems;
}

const SPEC_SKILL = ".claude/skills/build-spec/SKILL.md";

/**
 * Spec 091 (AC-011): the build-spec skill is the whole instruction of the session that builds an approved spec to its one pull
 * request for main. Its Steps must name, in this order: the next task (`factory -- next`), the build of one task with the
 * `build-task` skill, the landable check (`factory -- landable`) in a step before the one that merges (`gh pr merge`), and at
 * the end the report (`factory -- report`) and the result page (`factory -- present` with `--result`). The file must name
 * every stop reason `factory stop` takes, and that command. An edit that drops or reorders one would go unnoticed otherwise.
 * It must also keep its protections: the step asking for the next task first runs `git fetch origin`; exactly one step
 * merges, pinned with `--match-head-commit` and only on `landable: yes`; no `--admin` anywhere; no `--facts` or
 * `--evidence` in a command (a backticked span) of a step, though a rule may say never to pass them; and the critical
 * rules say "never merge into the default branch" and "never proof".
 *
 * Spec 092 (AC-005): the build then lands on the landing branch. A step that names the landing branch is a landing step;
 * the task steps above are the others. After the report and the result page, a step runs `factory -- landable` for the
 * build's pull request into the landing branch; exactly one later step merges it (`gh pr merge`), pinned with
 * `--match-head-commit <head_sha>` and only on `landable: yes`; at or after that merge a step sends the owner the lines of
 * `factory -- report NNN --notify`, and so does the stop rule (the rule or step that names `factory -- stop`).
 */
export function checkBuildSpec(root) {
  const text = readText(root, SPEC_SKILL)?.replace(/\r\n/g, "\n");
  if (text == null) return [`${SPEC_SKILL} is missing, so no session can build an approved spec to the end`];
  const steps = skillSteps(text);
  const first = (re) => steps.findIndex((s) => re.test(s));
  const task = (re) => steps.findIndex((s) => re.test(s) && !LANDING_STEP.test(s));
  const next = first(/factory -- next\b/);
  const build = first(/`build-task`/);
  const landable = task(/factory -- landable\b/);
  const merge = task(/\bgh pr merge\b/);
  // The report the result page renders; the owner's message (`report … --notify`) is checked on its own.
  const report = first(/factory -- report\b(?![^`\n]*--notify)/);
  const present = first(/factory -- present\b[^\n]*--result\b/);
  const problems = [];
  if (next === -1) problems.push(`${SPEC_SKILL} has no step that asks for the next task (\`npm run factory -- next\`)`);
  if (build === -1) problems.push(`${SPEC_SKILL} has no step that builds one task with the \`build-task\` skill`);
  else if (next !== -1 && build <= next)
    problems.push(`${SPEC_SKILL}: the step that builds one task must come after the step that asks for it (\`factory -- next\`)`);
  if (landable === -1)
    problems.push(
      `${SPEC_SKILL} has no step that runs \`npm run factory -- landable\` before a merge, so a task's pull request could merge unchecked`,
    );
  if (merge === -1)
    problems.push(`${SPEC_SKILL} has no step that merges a task's pull request into the build branch (\`gh pr merge\`)`);
  if (landable !== -1 && build !== -1 && landable <= build)
    problems.push(`${SPEC_SKILL}: the landable check (\`factory -- landable\`) must come after the step that builds the task`);
  if (landable !== -1 && merge !== -1 && landable >= merge)
    problems.push(
      `${SPEC_SKILL}: the landable check (\`factory -- landable\`) must come before the step that merges (\`gh pr merge\`)`,
    );
  if (report === -1) problems.push(`${SPEC_SKILL} has no step at the end that runs \`npm run factory -- report\``);
  else if (merge !== -1 && report <= merge)
    problems.push(
      `${SPEC_SKILL}: the report step (\`factory -- report\`) must come after the step that merges (\`gh pr merge\`)`,
    );
  if (present === -1)
    problems.push(
      `${SPEC_SKILL} has no step at the end that renders the result page (\`npm run factory -- present\` with \`--result\`)`,
    );
  else if (report !== -1 && present < report)
    problems.push(
      `${SPEC_SKILL}: the result page (\`factory -- present --result\`) must come after the report it renders (\`factory -- report\`)`,
    );
  for (const id of STOP_REASONS)
    if (!new RegExp(`(^|[^\\w-])${id}([^\\w-]|$)`).test(text))
      problems.push(`${SPEC_SKILL} does not name the stop reason \`${id}\`, so the build cannot stop for it`);
  if (!/factory -- stop\b/.test(text))
    problems.push(`${SPEC_SKILL} does not say how to record a stop (\`npm run factory -- stop\`)`);
  problems.push(...buildSpecProtections(text, steps, next));
  problems.push(...buildSpecLanding(text, steps, Math.max(report, present), landable));
  return problems;
}

/** A step of the build-spec skill that names the landing branch is about the build's pull request into it (spec 092). */
const LANDING_STEP = /\blanding branch\b/i;
const NOTIFY = /factory -- report\b[^`\n]*--notify\b/;

/**
 * The landing steps of the build-spec skill (see checkBuildSpec); `page` is the index of the later of the report and the
 * result page steps (-1 when neither is there, which checkBuildSpec reports), `landable` the task landable step's. A skill
 * with no landable step at all gets one problem for it, the task step's, not a second for the landing.
 */
function buildSpecLanding(text, steps, page, landable) {
  const problems = [];
  const check = steps.findIndex((s) => LANDING_STEP.test(s) && /factory -- landable\b/.test(s));
  const merges = steps.flatMap((s, i) => (LANDING_STEP.test(s) && /\bgh pr merge\b/.test(s) ? [i] : []));
  if (check === -1) {
    if (landable !== -1)
      problems.push(
        `${SPEC_SKILL} has no step that runs \`npm run factory -- landable\` for the build's pull request into the landing branch, so a build could land unchecked`,
      );
  } else if (page !== -1 && check <= page)
    problems.push(
      `${SPEC_SKILL}: the landable check for the landing branch must come after the report (\`factory -- report\`) and the result page (\`factory -- present --result\`)`,
    );
  if (merges.length === 0)
    problems.push(`${SPEC_SKILL} has no step that merges the build's pull request into the landing branch (\`gh pr merge\`)`);
  else {
    if (merges.length > 1)
      problems.push(
        `${SPEC_SKILL}: ${merges.length} steps run \`gh pr merge\` into the landing branch; exactly one may, so every landing is the one checked by landable`,
      );
    const merge = steps[merges[0]];
    if (check !== -1 && merges[0] <= check)
      problems.push(
        `${SPEC_SKILL}: the merge into the landing branch (\`gh pr merge\`) must come in a step after the landable check for the landing branch`,
      );
    if (!/--match-head-commit <head_sha>/.test(merge))
      problems.push(
        `${SPEC_SKILL}: the step that merges into the landing branch (\`gh pr merge\`) does not pass \`--match-head-commit <head_sha>\`, so a commit pushed after the landable check could land unchecked`,
      );
    if (!(/\bonly\b/i.test(merge) && /`landable: yes`/.test(merge)))
      problems.push(
        `${SPEC_SKILL}: the step that merges into the landing branch (\`gh pr merge\`) does not say it runs only when landable printed \`landable: yes\``,
      );
  }
  const from = merges.length > 0 ? merges[0] : Math.max(check, 0);
  if (!steps.some((s, i) => i >= from && NOTIFY.test(s)))
    problems.push(
      `${SPEC_SKILL} has no step after the merge into the landing branch that sends the owner the lines of \`npm run factory -- report NNN --notify\``,
    );
  const rules = text.split(/^## Steps[ \t]*$/m)[0].split(/\n[ \t]*\n|\n(?=\d+\. )/);
  const stop = [...rules, ...steps].find((s) => /factory -- stop\b/.test(s));
  if (stop !== undefined && !NOTIFY.test(stop))
    problems.push(
      `${SPEC_SKILL}: the stop rule (\`factory -- stop\`) does not send the owner the lines of \`npm run factory -- report NNN --notify\``,
    );
  return problems;
}

/** The protections of the build-spec skill (see checkBuildSpec); `next` is the index of the step naming `factory -- next`. */
function buildSpecProtections(text, steps, next) {
  const problems = [];
  if (next !== -1) {
    const step = steps[next];
    const fetch = step.indexOf("`git fetch origin`");
    if (fetch === -1 || fetch > step.search(/factory -- next\b/))
      problems.push(
        `${SPEC_SKILL}: the step that asks for the next task does not first run \`git fetch origin\`, so it could read a stale build branch`,
      );
  }
  const merges = steps.filter((s) => /\bgh pr merge\b/.test(s) && !LANDING_STEP.test(s));
  if (merges.length > 1)
    problems.push(
      `${SPEC_SKILL}: ${merges.length} steps run \`gh pr merge\`; exactly one may, so every merge is the one checked by landable`,
    );
  if (merges.length > 0) {
    if (!/--match-head-commit <head_sha>/.test(merges[0]))
      problems.push(
        `${SPEC_SKILL}: the step that merges (\`gh pr merge\`) does not pass \`--match-head-commit <head_sha>\`, so a commit pushed after the landable check could merge unchecked`,
      );
    if (!(/\bonly\b/i.test(merges[0]) && /`landable: yes`/.test(merges[0])))
      problems.push(
        `${SPEC_SKILL}: the step that merges (\`gh pr merge\`) does not say it runs only when landable printed \`landable: yes\``,
      );
  }
  if (/--admin\b/.test(text))
    problems.push(`${SPEC_SKILL} names \`--admin\`, which merges past branch protection; the build never uses it`);
  const commands = steps.flatMap((s) => [...s.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]));
  for (const flag of ["--facts", "--evidence"])
    if (commands.some((c) => new RegExp(`(^|\\s)${flag}\\b`).test(c)))
      problems.push(`${SPEC_SKILL}: a step's command passes \`${flag}\`, which exists for tests; the build reads it from GitHub`);
  const head = text.split(/^## Steps[ \t]*$/m)[0];
  const at = head.search(/critical rules/i);
  const rules = (at === -1 ? "" : head.slice(at)).replace(/\s+/g, " ").toLowerCase();
  for (const phrase of ["never merge into the default branch", "never proof"])
    if (!rules.includes(phrase)) problems.push(`${SPEC_SKILL}: the critical rules do not say "${phrase}"`);
  return problems;
}

/** What both build skills must tell a session, each with the words that say it (spec 094, AC-009). */
const GOES_ON = [
  ["never weaken a test to pass", /never weaken a test to pass/i],
  [
    "add a file the task needs to `tasks.yaml` and recompile (`factory -- compile NNN --draft`)",
    /`tasks\.yaml`[^.]*`npm run factory -- compile NNN --draft`/,
  ],
  ['record a spec change (`--trailer "Spec-Change: NNN <why>"`)', /--trailer "Spec-Change: NNN </],
  ["never remove a criterion", /never remove a criterion/i],
];

/**
 * Spec 094 (AC-009): a build goes on without the owner, and says what it changed. The build skills are the only place that
 * says so: losing one of these lines would bring back the waiting, or let a build get green by asserting less, with
 * nothing turning red.
 */
export function checkBuildGoesOn(root) {
  const problems = [];
  for (const rel of [SPEC_SKILL, BUILD_SKILL]) {
    const text = readText(root, rel)?.replace(/\s+/g, " ");
    if (text == null) continue; // a missing skill is build-spec-steps' and build-review-step's problem
    for (const [what, re] of GOES_ON) if (!re.test(text)) problems.push(`${rel} does not say: ${what}`);
    if (rel !== SPEC_SKILL) continue;
    if (!/factory -- aside\b/.test(text))
      problems.push(
        `${rel} does not say how to set a task aside (\`npm run factory -- aside\`), so one task would end the build`,
      );
    for (const id of ASIDE_REASONS)
      if (!text.includes(`\`${id}\``)) problems.push(`${rel} does not name the reason \`${id}\` for setting a task aside`);
  }
  return problems;
}

const GRILL_SKILL = ".claude/skills/grill-architecture/SKILL.md";

/**
 * Spec 094 (AC-010): the owner's document is questioned before a spec is written, and approved once after. The skill's
 * Steps must, in this order: question the owner, write the specs (`shape-spec`), plan them (`plan-spec`), ask for the one
 * approval (`approve spec NNN`) and start the build (`build-spec`); and it says that it never approves a spec.
 */
export function checkGrill(root) {
  const text = readText(root, GRILL_SKILL)?.replace(/\r\n/g, "\n");
  if (text == null) return [`${GRILL_SKILL} is missing, so no document is questioned before its specs are written`];
  const steps = skillSteps(text);
  const order = [
    ["questions the owner", /^\d+\. Question the owner\b/],
    ["writes the specs (`shape-spec`)", /`shape-spec`/],
    ["plans them (`plan-spec`)", /`plan-spec`/],
    ["asks for the one approval (`approve spec NNN`)", /`approve spec NNN`/],
    ["starts the build (`build-spec`)", /`build-spec`/],
  ].map(([what, re]) => ({ what, at: steps.findIndex((s) => re.test(s)) }));
  const problems = order.filter((o) => o.at === -1).map((o) => `${GRILL_SKILL} has no step that ${o.what}`);
  const found = order.filter((o) => o.at !== -1);
  for (let k = 1; k < found.length; k++)
    if (found[k].at <= found[k - 1].at)
      problems.push(`${GRILL_SKILL}: the step that ${found[k].what} must come after the step that ${found[k - 1].what}`);
  if (!/never approve a spec/i.test(text.split(/^## Steps[ \t]*$/m)[0]))
    problems.push(`${GRILL_SKILL}: the critical rules do not say "never approve a spec"`);
  return problems;
}

const RETRO_PROMPT = "factory/prompts/scheduled-retro.md";
const RETRO_SKILL = ".claude/skills/retro/SKILL.md";

/**
 * Spec 088: the weekly retro's narrative is written by a scheduled local session whose whole instruction is one prompt file
 * plus the retro skill. Nothing else in the repository runs that file, so losing it, or a skill that tells the session it
 * may not be used there, would end the retro silently.
 */
export function checkScheduledRetro(root) {
  const problems = [];
  const prompt = readText(root, RETRO_PROMPT);
  if (prompt === null) problems.push(`${RETRO_PROMPT} is missing, so the scheduled retro has nothing to run`);
  else
    for (const [needle, why] of [
      ["cli.mjs retro pending", "find the week to write"],
      ["cli.mjs retro publish", "publish through the command that protects the numbers"],
      ["origin/main", "run the default branch's code rather than whatever is checked out"],
      [RETRO_SKILL, "follow the retro skill"],
    ])
      if (!prompt.includes(needle)) problems.push(`${RETRO_PROMPT} does not name '${needle}', so the session would not ${why}`);
  const skill = readText(root, RETRO_SKILL);
  const description = String((skill === null ? null : frontmatter(skill))?.description ?? "");
  if (skill === null) problems.push(`${RETRO_SKILL} is missing, so the scheduled retro has no rules`);
  else if (
    !description.includes(RETRO_PROMPT) ||
    /\bnot\s+(to\s+be\s+)?use[d]?\s+from\s+a\s+local\s+session\b/i.test(description)
  )
    problems.push(
      `${RETRO_SKILL} does not allow a scheduled local session: its description must name ${RETRO_PROMPT} as a use, and must not say "Do not use from a local session"`,
    );
  return problems;
}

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
    ["agent-jobs", checkAgentJobs(root)],
    ["workflows", checkWorkflows(root)],
    ["surface-map", checkSurfaceMap(root)],
    ["owners", checkOwners(root)],
    ["approval-workflow", checkApprovalWorkflow(root)],
    ["build-review-step", checkBuildReview(root)],
    ["qualified-trailer", checkBuildTrailer(root)],
    ["plan-page-step", checkPlanPage(root)],
    ["build-spec-steps", checkBuildSpec(root)],
    ["build-goes-on", checkBuildGoesOn(root)],
    ["grill-steps", checkGrill(root)],
    ["scheduled-retro", checkScheduledRetro(root)],
    ["landing-branch", checkBranches(root)],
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
