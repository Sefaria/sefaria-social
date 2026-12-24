// Acceptance tests for spec 088 (the builder gets a Codex review before it opens a pull request). CLI only, so they load on
// the merge base and fail there on an assertion. A fake `codex` (FAKE_CODEX below) is put on PATH; the real one is never
// called. The fake lives in this file so the tests need nothing that is absent from the merge base.
// @feature OPS-097 Codex reviews a task before its pull request is opened
// @feature OPS-098 Weekly retro narrative written by a scheduled session
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cli, commit, exists, git, humanEnv, makeRepo, write } from "./helpers.mjs";

const REVIEW_MD = [
  "# Review rules",
  "",
  "## Always CRITICAL",
  "",
  "- A secret in the diff.",
  "- An empty `catch`.",
  "",
  "## Output",
  "",
  "- At most ten comments, grouped by root cause.",
  "",
].join("\n");

const COUNTS = (o = {}) => {
  const c = { critical: 0, high: 0, medium: 0, low: 0, info: 0, ...o };
  return `SEVERITY-COUNTS: critical=${c.critical} high=${c.high} medium=${c.medium} low=${c.low} info=${c.info}`;
};
const finding = (severity, where, text) => `[${severity}] ${where} — ${text}`;

/**
 * A stand-in for the Codex CLI: records how it was called and answers as the environment tells it to.
 *   FAKE_CODEX_LOG     file to append one JSON line per call to: { argv, stdin }
 *   FAKE_CODEX_MODE    ok (default) | signed-out | slow-login | fail | slow
 *   FAKE_CODEX_OUTPUT  the review text `exec` writes as its last message (mode ok)
 */
const FAKE_CODEX = `#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
const mode = process.env.FAKE_CODEX_MODE || "ok";
const log = (stdin) => appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ argv, stdin: stdin || "" }) + "\\n");
if (argv[0] === "--version") console.log("codex-cli 9.9.9-fake");
else if (argv[0] === "login" && argv[1] === "status") {
  log();
  if (mode === "signed-out") {
    console.error("Not logged in");
    process.exitCode = 1;
  } else if (mode === "slow-login") setTimeout(() => {}, 60000);
  else console.log("Logged in using ChatGPT");
} else if (argv[0] === "exec") {
  log(readFileSync(0, "utf8"));
  console.error("model: fake-model-1");
  if (mode === "fail") {
    console.error("stream error: the fake codex was told to fail");
    process.exitCode = 1;
  } else if (mode === "slow") setTimeout(() => {}, 60000);
  else {
    const text = process.env.FAKE_CODEX_OUTPUT || "";
    writeFileSync(argv[argv.indexOf("-o") + 1], text);
    console.log(text);
  }
} else {
  log();
  console.error("fake codex: unexpected arguments " + JSON.stringify(argv));
  process.exitCode = 2;
}
`;

/** A fixture repo whose base has REVIEW.md and whose `pr` branch has one commit on top. */
function repo(change = { "app/src/new.ts": "export const added = 1;\n" }) {
  const root = makeRepo({ "REVIEW.md": REVIEW_MD });
  const base = git(root, "rev-parse", "main").trim();
  const head = commit(root, change, "change");
  return { root, base, head };
}

/**
 * PATH for a run: node, git and the system tools, and (unless `installed` is false) a directory holding the fake as `codex`.
 * The directories live under the fixture repo's ignored .factory/, so nothing the review reads sees them.
 */
function envFor(root, { installed = true, mode, output } = {}) {
  const bin = path.join(root, ".factory/bin");
  const tools = path.join(root, ".factory/tools");
  mkdirSync(bin, { recursive: true });
  mkdirSync(tools, { recursive: true });
  if (!exists(root, ".factory/tools/node")) symlinkSync(process.execPath, path.join(tools, "node"));
  if (installed) writeFileSync(path.join(bin, "codex"), FAKE_CODEX, { mode: 0o755 });
  return humanEnv({
    PATH: [...(installed ? [bin] : []), tools, "/usr/bin", "/bin"].join(path.delimiter),
    FAKE_CODEX_LOG: path.join(root, ".factory/codex-calls.jsonl"),
    ...(mode ? { FAKE_CODEX_MODE: mode } : {}),
    ...(output === undefined ? {} : { FAKE_CODEX_OUTPUT: output }),
  });
}

const calls = (root) =>
  exists(root, ".factory/codex-calls.jsonl")
    ? readFileSync(path.join(root, ".factory/codex-calls.jsonl"), "utf8").trim().split("\n").map(JSON.parse)
    : [];
const reviewCalls = (root) => calls(root).filter((c) => c.argv[0] === "exec");
const run = (root, o = {}, extra = []) => cli(root, ["review", "run", "--base", "main", ...extra], envFor(root, o));
const check = (root) => cli(root, ["review", "check"], envFor(root));

const BUILD_SKILL = ".claude/skills/build-task/SKILL.md";
const VERIFY_STEP = "Run `/verify`. No PR on FAIL.";
const REVIEW_STEP = "Commit, then run `npm run factory -- review run --base origin/<base> --out .factory/review.md`.";
const PR_STEP = "Open the PR against the milestone branch.";
const DRAFT_RULE =
  "If the latest review is blocking and unanswered, stale, not run or at the limit of three, the pull request is a draft.";
/** A build-task skill with the review step in its place; each AC-008 fault is one edit of it. */
const GOOD_SKILL = [
  "---",
  "name: build-task",
  "description: Builds one task. Use when a work order exists. Do not use without one.",
  "---",
  "",
  "# Build one task",
  "",
  "**Critical rules**",
  "",
  "1. Test first.",
  `2. ${DRAFT_RULE}`,
  "",
  "## Steps",
  "",
  "1. Read the work order.",
  `2. ${VERIFY_STEP}`,
  `3. ${REVIEW_STEP}`,
  `4. ${PR_STEP}`,
  "5. Deactivate.",
  "",
].join("\n");

/** A retro file in the numbers job's format. With no narrative and no actions it is what the numbers job publishes. */
function retroText(
  week,
  {
    narrative,
    actions,
    runs = 12,
    past = "- NOT DONE (2026-W48): Find why spec-gate failed (unassigned)",
    candidates = "- none (a surface needs 20 consecutive QA runs with no false failure)",
  } = {},
) {
  return [
    `# Retro ${week}`,
    "",
    "Generated by `npm run factory -- retro` from 40 metrics line(s).",
    "",
    "## Numbers",
    "",
    `- CI job runs this week: ${runs}`,
    "- Agent lanes skipped for missing credentials: 3",
    "",
    "## Past action items",
    "",
    past,
    "",
    "## Recurring problems",
    "",
    "- none (no job failed in more than one week)",
    "",
    "## QA promotion candidates",
    "",
    candidates,
    "",
    "## Narrative",
    "",
    narrative ?? "_Written by the retro agent: what changed in the numbers and why._",
    "",
    "## Action items",
    "",
    actions ?? "_The retro agent lists new items as `- [ ] item (owner)`._",
    "",
  ].join("\n");
}
const WRITTEN = {
  narrative: "CI was quiet; the agent lanes skipped again.",
  actions: "- [ ] Wire the scheduled retro (unassigned)",
};

/** A clone whose bare `origin` has a `factory-data` branch holding the given retros, fetched as origin/factory-data. */
function dataBranch(retros) {
  const root = makeRepo();
  const bare = mkdtempSync(path.join(tmpdir(), "retro-remote-"));
  execFileSync("git", ["init", "-q", "--bare", bare]);
  git(root, "remote", "add", "origin", bare);
  git(root, "checkout", "-q", "--orphan", "factory-data");
  git(root, "rm", "-rfq", ".");
  commit(root, Object.fromEntries(Object.entries(retros).map(([week, text]) => [`retros/${week}.md`, text])), "data");
  git(root, "push", "-q", "origin", "factory-data");
  git(root, "checkout", "-q", "-f", "main");
  git(root, "branch", "-q", "-D", "factory-data");
  git(root, "fetch", "-q", "origin", "factory-data:refs/remotes/origin/factory-data");
  const published = (week) =>
    execFileSync("git", ["--git-dir", bare, "show", `factory-data:retros/${week}.md`], { encoding: "utf8" });
  return { root, published };
}

const RETRO_PROMPT = "factory/prompts/scheduled-retro.md";
const RETRO_SKILL = ".claude/skills/retro/SKILL.md";
const ALLOWS = `Use when retro.yml invokes it, or when a scheduled local session runs ${RETRO_PROMPT}. Do not use otherwise.`;
const GOOD_RETRO_SKILL = [
  "---",
  "name: retro",
  `description: Writes the retro narrative. ${ALLOWS}`,
  "---",
  "",
  "# Retro",
  "",
].join("\n");
const GOOD_PROMPT = [
  "# Scheduled retro",
  "",
  "1. With `origin/main` checked out in `main/`, run `node main/factory/cli.mjs retro pending --out retro`.",
  `2. Follow \`${RETRO_SKILL}\`.`,
  "3. Run `node main/factory/cli.mjs retro publish retro/<week>.md`.",
  "",
].join("\n");

describe("spec 088: a Codex review before the pull request", () => {
  // @ac 088/AC-001
  it("AC-001 Codex is called once to review the change from the base to the head commit, with file writes denied", () => {
    const { root, base, head } = repo();
    const r = run(root, { output: COUNTS() });
    expect(r.out).toContain("review: PASSED");
    expect(r.code).toBe(0);
    const made = reviewCalls(root);
    expect(made).toHaveLength(1);
    const { argv, stdin } = made[0];
    expect(argv[argv.indexOf("-s") + 1]).toBe("read-only");
    expect(stdin).toContain(base);
    expect(stdin).toContain(head);
  });

  // @ac 088/AC-002
  it("AC-002 a change that edits REVIEW.md is reviewed under REVIEW.md as it is on the base", () => {
    const weakened = REVIEW_MD.replace(/## Always CRITICAL[\s\S]*?(?=## Output)/, "");
    const { root } = repo({ "REVIEW.md": weakened, "app/src/new.ts": "try {} catch {}\n" });
    const r = run(root, { output: COUNTS() });
    expect(r.out).toContain("review: PASSED");
    const { stdin } = reviewCalls(root)[0];
    expect(stdin).toContain("## Always CRITICAL");
    expect(stdin).toContain("- An empty `catch`.");
  });

  // @ac 088/AC-003
  it("AC-003 a completed review leaves an evidence block with version, model, both commits, the findings and the counts", () => {
    const { root, base, head } = repo();
    const one = finding("MEDIUM", "app/src/new.ts:1", "`added` is exported and nothing imports it.");
    const two = finding("LOW", "app/src/new.ts:1", "The name says nothing about what was added.");
    const r = run(root, { output: [one, "", two, "", COUNTS({ medium: 1, low: 1 })].join("\n") }, [
      "--out",
      ".factory/evidence.md",
    ]);
    expect(r.code).toBe(0);
    const block = readFileSync(path.join(root, ".factory/evidence.md"), "utf8");
    expect(block).toContain("codex-cli 9.9.9-fake");
    expect(block).toContain("fake-model-1");
    expect(block).toContain(base);
    expect(block).toContain(head);
    expect(block).toContain(one);
    expect(block).toContain(two);
    expect(block).toContain("critical=0 high=0 medium=1 low=1 info=0");
    expect(r.stdout).toContain(one);
  });

  // @ac 088/AC-004
  it.each([
    ["CRITICAL", { critical: 1 }, "review: BLOCKING", 1, true],
    ["HIGH", { high: 1 }, "review: BLOCKING", 1, true],
    ["MEDIUM", { medium: 1 }, "review: PASSED", 0, false],
    ["INFO", { info: 1 }, "review: PASSED", 0, false],
  ])("AC-004 one %s finding", (severity, counts, verdict, code, blocking) => {
    const { root } = repo();
    const one = finding(severity, "app/src/new.ts:1", "A fixture finding.");
    const r = run(root, { output: [one, "", COUNTS(counts)].join("\n") });
    expect(r.out).toContain(verdict);
    expect(r.code).toBe(code);
    const listed = r.out.split("blocking findings:")[1] ?? "";
    expect([r.out.includes("blocking findings:"), listed.includes(one)]).toEqual([blocking, blocking]);
  });

  // @ac 088/AC-006
  it.each([
    ["no codex on PATH", { installed: false }, "not installed"],
    ["a codex that is not signed in", { mode: "signed-out" }, "not signed in"],
    ["a codex whose sign-in check never answers", { mode: "slow-login" }, "timed out"],
    ["a codex that exits with status 1", { mode: "fail" }, "codex failed"],
    ["a codex that runs past the time limit", { mode: "slow" }, "timed out"],
    ["a codex whose output has no counts line", { output: "Looks fine to me." }, "no severity counts"],
  ])("AC-006 %s: the review is not run, never passed", (_name, o, reason) => {
    const { root } = repo();
    const r = run(root, o, ["--out", ".factory/evidence.md", "--timeout-ms", "1500"]);
    expect(r.out).toContain(`review: NOT RUN (${reason})`);
    expect(r.out).not.toContain("review: PASSED");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/fix: .+/);
    const block = readFileSync(path.join(root, ".factory/evidence.md"), "utf8");
    expect(block).toContain(`not run (${reason})`);
    expect(block).not.toContain("critical=");
  });

  // @ac 088/AC-005
  it("AC-005 a commit after the review makes it stale, and both commits are named", () => {
    const { root, head } = repo();
    expect(run(root, { output: COUNTS() }).code).toBe(0);
    expect(check(root).out).toContain(`review: PASSED at ${head}`);
    const later = commit(root, { "app/src/later.ts": "export const later = 2;\n" }, "later");
    const r = check(root);
    expect(r.out).toContain("review: STALE");
    expect(r.out).toContain(head);
    expect(r.out).toContain(later);
    expect(r.code).toBe(1);
  });

  // @ac 088/AC-008
  it("AC-008 doctor fails, naming the build-task skill and the missing rule, when the skill loses the review step", () => {
    const doctor = (skill) => {
      const root = makeRepo();
      write(root, { [BUILD_SKILL]: skill });
      return cli(root, ["doctor", "--skip-tests"]);
    };
    const about = (r) => r.out.split("\n").filter((l) => l.includes(BUILD_SKILL) && l.includes("review"));
    const swap = (a, b) => GOOD_SKILL.replace(a, "@@").replace(b, a).replace("@@", b);

    expect(GOOD_SKILL).toContain(REVIEW_STEP);
    expect(about(doctor(GOOD_SKILL))).toEqual([]);
    expect(doctor(GOOD_SKILL).out).toContain("ok build-review-step");

    const faults = [
      GOOD_SKILL.replace(REVIEW_STEP, "Tidy the branch."),
      swap(VERIFY_STEP, REVIEW_STEP),
      swap(REVIEW_STEP, PR_STEP),
      GOOD_SKILL.replace(DRAFT_RULE, "Be careful with the pull request."),
    ].map(doctor);
    expect(faults.map((r) => r.code)).toEqual([1, 1, 1, 1]);
    expect(faults.map((r) => about(r).join("\n"))).toEqual([
      expect.stringContaining("has no step that runs `npm run factory -- review run`"),
      expect.stringContaining("the review step must come after the step that runs /verify"),
      expect.stringContaining("the review step must come before the step that opens the pull request"),
      expect.stringContaining("does not say that a blocking, stale or not-run review makes the pull request a draft"),
    ]);
    expect(faults.map((r) => r.out.includes("x [build-review-step]"))).toEqual([true, true, true, true]);
  });

  // @ac 088/AC-009
  it("AC-009 the week whose retro has numbers and an empty narrative is named as pending", () => {
    const { root } = dataBranch({ "2026-W49": retroText("2026-W49", WRITTEN), "2026-W50": retroText("2026-W50") });
    const r = cli(root, ["retro", "pending", "--ref", "origin/factory-data"]);
    expect(r.out).toContain("retro: PENDING 2026-W50");
    expect(r.out).not.toContain("2026-W49");
    expect(r.code).toBe(0);
  });

  // @ac 088/AC-009
  it("AC-009 no week is named when every published retro has a narrative", () => {
    const { root } = dataBranch({ "2026-W49": retroText("2026-W49", WRITTEN), "2026-W50": retroText("2026-W50", WRITTEN) });
    const r = cli(root, ["retro", "pending", "--ref", "origin/factory-data"]);
    expect(r.out).toContain("retro: NOTHING PENDING (2 retros, each with a narrative)");
    expect(r.out).not.toMatch(/\d{4}-W\d{2}/);
    expect(r.code).toBe(0);
  });

  // @ac 088/AC-010
  it("AC-010 a finished retro is published when only its two written sections differ, and refused, naming the section, otherwise", () => {
    const week = "2026-W50";
    const numbers = retroText(week);
    const { root, published } = dataBranch({ [week]: numbers });
    const publish = (text) => {
      write(root, { [`retro/${week}.md`]: text });
      return cli(root, ["retro", "publish", `retro/${week}.md`]);
    };
    const refused = [
      retroText(week, { ...WRITTEN, runs: 13 }),
      retroText(week, { ...WRITTEN, past: "" }),
      retroText(week, {
        ...WRITTEN,
        candidates:
          "- room: 20 consecutive runs with no false failure. Proposal: make agent QA required for it (a human decides).",
      }),
    ].map(publish);
    expect(refused.map((r) => r.code)).toEqual([1, 1, 1]);
    expect(refused.map((r) => r.out)).toEqual([
      expect.stringContaining('retro: REFUSED\n  x section "Numbers" differs from the published numbers'),
      expect.stringContaining('retro: REFUSED\n  x section "Past action items" differs from the published numbers'),
      expect.stringContaining('retro: REFUSED\n  x section "QA promotion candidates" differs from the published numbers'),
    ]);
    expect(published(week)).toBe(numbers);

    const finished = retroText(week, WRITTEN);
    const ok = publish(finished);
    expect(ok.out).toContain(`retro: PUBLISHED retros/${week}.md`);
    expect(ok.code).toBe(0);
    expect(published(week)).toBe(finished);
  });

  // @ac 088/AC-011
  it("AC-011 doctor fails, naming the prompt file or the retro skill, when the scheduled retro has nothing to run", () => {
    const doctor = (files) => {
      const root = makeRepo();
      write(root, files);
      return cli(root, ["doctor", "--skip-tests"]);
    };
    const about = (r) => r.out.split("\n").filter((l) => l.includes("[scheduled-retro]"));
    const good = { [RETRO_PROMPT]: GOOD_PROMPT, [RETRO_SKILL]: GOOD_RETRO_SKILL };

    expect(about(doctor(good))).toEqual([]);
    expect(doctor(good).out).toContain("ok scheduled-retro");

    const noPrompt = doctor({ [RETRO_SKILL]: GOOD_RETRO_SKILL });
    expect(about(noPrompt).join("\n")).toContain(`${RETRO_PROMPT} is missing`);
    expect(noPrompt.code).toBe(1);

    const forbidden = doctor({ ...good, [RETRO_SKILL]: GOOD_RETRO_SKILL.replace(ALLOWS, "Do not use from a local session.") });
    expect(about(forbidden).join("\n")).toContain(`${RETRO_SKILL} does not allow a scheduled local session`);
    expect(forbidden.code).toBe(1);
  });

  // @ac 088/AC-007 094/AC-008
  // @feature OPS-108 A build goes on past a task it cannot finish, and fixes the rest itself
  it("AC-007 after six blocking reviews of the active task, a seventh does not call Codex and says the limit is reached", () => {
    // The limit was three until spec 094 raised it.
    const { root } = repo();
    write(root, { ".factory/active.json": { spec: "900", task: "T-001" } });
    const blockingOutput = (n) =>
      [finding("HIGH", `app/src/new.ts:${n}`, `Blocking finding number ${n}.`), "", COUNTS({ high: 1 })].join("\n");
    const codes = [1, 2, 3, 4, 5, 6].map((n) => run(root, { output: blockingOutput(n) }).code);
    expect(codes).toEqual([1, 1, 1, 1, 1, 1]);
    const r = run(root, { output: COUNTS() });
    expect(reviewCalls(root)).toHaveLength(6);
    expect(r.out).toContain("review: LIMIT REACHED");
    expect(r.out).toContain("limit of 6");
    expect(r.out).toContain("Blocking finding number 6.");
    expect(r.out).not.toContain("review: PASSED");
    expect(r.code).toBe(1);
  });
});
