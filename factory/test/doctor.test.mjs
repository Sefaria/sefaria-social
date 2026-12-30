// `factory doctor`: each check has a fixture that breaks it (tagged @guard doctor/<check>), and the real repo passes.
import { cpSync, mkdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, cli, git, makeRepo, read, write } from "./helpers.mjs";
import {
  allGuards,
  checkAgents,
  checkBranches,
  checkClaudeMd,
  checkCodeowners,
  checkDocLinks,
  checkGuardTests,
  checkHooks,
  checkPinnedContract,
  checkRequiredChecks,
  checkResultNeeds,
  checkSkills,
} from "../doctor.mjs";

/** A fixture with copies of the real repo's factory-facing files, so each test can break one thing. */
function copyOfRepo() {
  const root = makeRepo();
  for (const rel of [
    ".claude",
    ".github",
    "factory/test",
    "docs",
    "CLAUDE.md",
    "README.md",
    "REVIEW.md",
    "AGENTS.md",
    "specs",
    "factory/README.md",
  ]) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    // Not .claude/worktrees: other sessions' checkouts of this repo, which are no part of what doctor reads.
    cpSync(path.join(REPO, rel), path.join(root, rel), {
      recursive: true,
      filter: (src) => src !== path.join(REPO, ".claude", "worktrees"),
    });
  }
  return root;
}

describe("doctor", () => {
  it("passes on this repository (guard tests are run by the factory project itself)", () => {
    const r = cli(REPO, ["doctor", "--skip-tests"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
  });

  it("passes on an unbroken copy of the repo", () => {
    const root = copyOfRepo();
    const problems = [
      checkHooks,
      checkGuardTests,
      checkRequiredChecks,
      checkResultNeeds,
      checkSkills,
      checkAgents,
      checkCodeowners,
      checkClaudeMd,
      checkDocLinks,
    ].flatMap((f) => f(root));
    expect(problems).toEqual([]);
  });

  // @guard doctor/hooks-registered
  it("fails when a registered hook is missing or a hook script is unregistered", () => {
    const root = copyOfRepo();
    write(root, { ".claude/hooks/stop-verify.mjs": null, ".claude/hooks/rogue.mjs": "// not registered\n" });
    expect(checkHooks(root)).toEqual([
      "hook .claude/hooks/stop-verify.mjs is registered in .claude/settings.json but missing",
      "hook .claude/hooks/rogue.mjs exists but is not registered in .claude/settings.json",
    ]);
  });

  // @guard doctor/guard-tests
  it("fails when a guard has no negative test", () => {
    const root = copyOfRepo();
    const check = read(root, "factory/test/check.test.mjs").replaceAll("@guard check/scenario", "(tag removed)");
    write(root, { "factory/test/check.test.mjs": check });
    expect(checkGuardTests(root)).toEqual([
      "guard 'check/scenario' has no negative test (tag one with '@guard check/scenario' in factory/test/)",
    ]);
    expect(checkGuardTests(root, [...allGuards(), "check/brand-new-rule"])).toContain(
      "guard 'check/brand-new-rule' has no negative test (tag one with '@guard check/brand-new-rule' in factory/test/)",
    );
  });

  // @guard doctor/guard-tests
  it("fails when a guard's negative test does not pass (the guard did not go red)", () => {
    const root = copyOfRepo();
    // A negative test that expects a refusal the code does not give: doctor's test run must fail.
    write(root, {
      "factory/test/fake.test.mjs": `// @guard check/scenario\nimport { it, expect } from "vitest";\nit("expects red", () => expect(0).toBe(1));\n`,
    });
    for (const f of ["atlas", "prove-red", "promotion", "check", "risk-files", "hooks", "doctor"])
      write(root, { [`factory/test/${f}.test.mjs`]: null });
    const r = cli(root, ["doctor"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("guard negative tests failed (a guard did not turn red when its fault was injected)");
  });

  // @guard doctor/required-checks
  it("fails when the docs name a required check that is not a job", () => {
    const root = copyOfRepo();
    write(root, { "docs/runbooks/extra.md": "# Extra\n\n## Required checks\n\n- `e2e-reader` — required from P1.\n" });
    expect(checkRequiredChecks(root)).toEqual([
      "required check 'e2e-reader' (named in docs/runbooks/extra.md) is not a job in .github/workflows/",
    ]);
  });

  // @guard doctor/result-needs
  it("fails when a CI job is not aggregated by result", () => {
    const root = copyOfRepo();
    write(root, {
      // Drop container from result's needs.
      ".github/workflows/ci.yml": read(root, ".github/workflows/ci.yml").replace(
        "needs: [static, unit, integration, build, contract, container, e2e-harness]",
        "needs: [static, unit, integration, build, contract, e2e-harness]",
      ),
    });
    expect(checkResultNeeds(root)).toContain(
      "ci.yml job 'container' is not in result.needs, so its failure would not block a merge",
    );
  });

  // @guard doctor/skills
  it("fails on a skill with bad frontmatter, no when-not, or a $<digit> in SKILL.md", () => {
    const root = copyOfRepo();
    write(root, {
      ".claude/skills/broken/SKILL.md":
        "---\nname: Broken Skill\ndescription: Does things. Use when needed.\n---\n\nRun `echo $1`.\n",
    });
    const p = checkSkills(root);
    expect(p).toContain(".claude/skills/broken/SKILL.md frontmatter name 'Broken Skill' must equal the folder name 'broken'");
    expect(p).toContain(`.claude/skills/broken/SKILL.md description must say when not to use it ("Do not use …")`);
    expect(p).toContain(
      ".claude/skills/broken/SKILL.md:6 contains '$' followed by a digit, which skill arguments replace; move the snippet to a script",
    );
  });

  // @guard doctor/agents
  it("fails when a read-only agent is given write tools, or an agent lists no tools", () => {
    const root = copyOfRepo();
    write(root, {
      ".claude/agents/reviewer.md": read(root, ".claude/agents/reviewer.md").replace(
        "tools: Read, Grep, Glob",
        "tools: Read, Grep, Glob, Edit",
      ),
      ".claude/agents/loose.md": "---\nname: loose\ndescription: x\n---\n",
    });
    expect(checkAgents(root)).toEqual([
      ".claude/agents/loose.md must list its tools (least privilege)",
      ".claude/agents/reviewer.md may use only Read, Grep, Glob; it lists Edit",
    ]);
  });

  // @guard doctor/codeowners
  it("fails when a protected path has no code owner", () => {
    const root = copyOfRepo();
    write(root, {
      ".github/CODEOWNERS": read(root, ".github/CODEOWNERS")
        .replace(/^\/factory\/.*$/m, "")
        .replace(/^\/specs\/.*$/m, ""),
    });
    expect(checkCodeowners(root)).toEqual([
      "protected path 'factory/**' has no code owner in .github/CODEOWNERS",
      "protected path 'specs/**' has no code owner in .github/CODEOWNERS",
    ]);
  });

  // @guard doctor/claude-md-lines
  it("fails when CLAUDE.md is over 150 lines", () => {
    const root = copyOfRepo();
    write(root, { "CLAUDE.md": Array.from({ length: 151 }, (_, i) => `line ${i}`).join("\n") + "\n" });
    expect(checkClaudeMd(root)).toEqual(["CLAUDE.md has 151 lines (limit 150); move procedures into skills"]);
  });

  // @guard doctor/doc-links
  it("fails on a broken relative docs link, and ignores links in code", () => {
    const root = copyOfRepo();
    write(root, {
      "docs/broken.md":
        "See [the plan](PLAN.md), [gone](./nope.md#x) and `[code](missing.md)`.\n\n```\n[block](missing.md)\n```\n",
    });
    expect(checkDocLinks(root)).toEqual(["docs/broken.md:1 links to './nope.md#x', which does not exist"]);
  });

  // @guard doctor/pinned-contract
  it("fails when the pinned contract differs from its recorded hash", () => {
    const root = makeRepo({
      "packages/host-contract/pinned/surface-host.v1.ts": "export type X = 1;\n",
      "packages/host-contract/pinned/contract.sha256": `sha256:${"0".repeat(64)}\n`,
    });
    expect(checkPinnedContract(root)[0]).toMatch(
      /^pinned contract hash sha256:[0-9a-f]{64} differs from the recorded sha256:0{64}/,
    );
  });
});

describe("doctor: nothing names a part that was removed (spec 095)", () => {
  /** The `removed-names` lines in the output of `factory doctor`, each as "file:line name". */
  const staleLines = (r) =>
    r.stderr.split("\n").flatMap((l) => /\[removed-names\] (\S+) names '(.+)', which/.exec(l)?.slice(1, 3).join(" ") ?? []);
  const staleIn = (root) => staleLines(cli(root, ["doctor", "--skip-tests"]));
  /** Write the files and track them: the rule reads only what git tracks. */
  const track = (root, files) => {
    write(root, files);
    // Not a person's own settings, which the copy of .claude/ may hold.
    git(root, "add", "-A", "--", ".", ":(exclude).claude/settings.local.json");
  };

  /**
   * One line for each form the rule matches, with the name it reports. A form is one only the removed parts had: a
   * command after `factory` or `factory/cli.mjs` or with its argument, a tool's own name, a file at its old path.
   */
  const RED = [
    // every removed command, as it was run
    ["npm run factory -- approval", "factory -- approval"],
    ["npm run factory -- approve", "factory -- approve"],
    ["npm run factory -- aside", "factory -- aside"],
    ["npm run factory -- collection", "factory -- collection"],
    ["npm run factory -- compile", "factory -- compile"],
    ["npm run factory -- flake", "factory -- flake"],
    ["npm run factory -- gate", "factory -- gate"],
    ["npm run factory -- holdout", "factory -- holdout"],
    ["npm run factory -- landable", "factory -- landable"],
    ["npm run factory -- metrics", "factory -- metrics"],
    ["npm run factory -- next", "factory -- next"],
    ["npm run factory -- preflight", "factory -- preflight"],
    ["npm run factory -- present", "factory -- present"],
    ["npm run factory -- qa-recount", "factory -- qa-recount"],
    ["npm run factory -- quality-score", "factory -- quality-score"],
    ["npm run factory -- quarantine", "factory -- quarantine"],
    ["npm run factory -- report", "factory -- report"],
    ["npm run factory -- retro", "factory -- retro"],
    ["npm run factory -- review", "factory -- review"],
    ["npm run factory -- since-approval", "factory -- since-approval"],
    ["npm run factory -- stop", "factory -- stop"],
    ["npm run factory -- surfaces", "factory -- surfaces"],
    ["Merge only on `factory landable`.", "factory landable"],
    ["node factory/cli.mjs gate", "factory/cli.mjs gate"],
    // in backticks, with no `factory` in front
    ["`approve NNN`", "approve"],
    ["`compile 012 --draft`", "compile"],
    ["`aside NNN`", "aside"],
    ["`present NNN`", "present"],
    ["`gate 012`", "gate"],
    ["`preflight NNN`", "preflight"],
    ["`quarantine --list`", "quarantine"],
    ["`holdout 012`", "holdout"],
    ["`quality-score`", "quality-score"],
    ["`since-approval 012`", "since-approval"],
    ["`landable`", "landable"],
    ["`review run`", "review run"],
    ["`review check`", "review check"],
    ["`approval check`", "approval check"],
    ["`report --json`", "report --json"],
    ["`report --notify`", "report --notify"],
    ["`next NNN`", "next NNN"],
    ["`stop 012`", "stop 012"],
    ["`report NNN`", "report NNN"],
    ["`retro --publish`", "retro --"],
    ["`metrics append`", "metrics append"],
    ["Use stop --reason to end it.", "stop --reason"],
    ["Use aside --reason to drop it.", "aside --reason"],
    ["Run /retro weekly.", "/retro"],
    // the reviewer tool of the old flow
    ["The Codex CLI reads it.", "Codex CLI"],
    ["Then codex exec runs.", "codex exec"],
    ["See codex-review for the prompt.", "codex-review"],
    ["It is reviewed by Codex.", "reviewed by Codex"],
    // hooks, jobs, skills, agents
    ["Guard-paths blocks it.", "Guard-paths"],
    ["the spec-gate job", "spec-gate"],
    ["the agent-review job", "agent-review"],
    ["the agent-qa job", "agent-qa"],
    ["the spec-approval workflow", "spec-approval"],
    ["the agent-lanes runbook", "agent-lanes"],
    ["the `qa-plan` skill", "qa-plan"],
    ["the qa-run skill", "qa-run"],
    ["the qa-runner agent", "qa-runner"],
    ["a qa-recount", "qa-recount"],
    [".claude/skills/retro", "skills/retro"],
    ["the `retro` skill", "`retro` skill"],
    ["the `skeptic` agent", "`skeptic` agent"],
    ["a skeptic agent", "skeptic agent"],
    [".claude/agents/skeptic.md", "agents/skeptic"],
    // what the old flow wrote, and the comment it waited for
    ["The workorder names it.", "workorder"],
    ["Delete workorder.json.", "workorder.json"],
    ["a Work-order task", "Work-order task"],
    ["Comment `approve spec NNN`.", "approve spec NNN"],
    ["Comment approve spec 012.", "approve spec 012"],
    // files, at their old paths
    ["factory/approval-github.mjs", "factory/approval-github.mjs"],
    ["factory/approval.mjs", "factory/approval.mjs"],
    ["factory/approve.mjs", "factory/approve.mjs"],
    ["factory/build.mjs", "factory/build.mjs"],
    ["factory/compile.mjs", "factory/compile.mjs"],
    ["factory/gate.mjs", "factory/gate.mjs"],
    ["factory/holdout.mjs", "factory/holdout.mjs"],
    ["factory/metrics.mjs", "factory/metrics.mjs"],
    ["factory/preflight.mjs", "factory/preflight.mjs"],
    ["factory/present.mjs", "factory/present.mjs"],
    ["factory/qa.mjs", "factory/qa.mjs"],
    ["factory/quality-score.mjs", "factory/quality-score.mjs"],
    ["factory/retro.mjs", "factory/retro.mjs"],
    ["factory/review.mjs", "factory/review.mjs"],
    ["factory/since-approval.mjs", "factory/since-approval.mjs"],
    ["factory/surfaces.mjs", "factory/surfaces.mjs"],
    ["factory/test-health.mjs", "factory/test-health.mjs"],
    ["factory/owners.json", "factory/owners.json"],
    ["factory/surface-map.yaml", "factory/surface-map.yaml"],
    ["factory/quarantine.yaml", "factory/quarantine.yaml"],
    ["factory/prompts/scheduled-retro.md", "factory/prompts"],
    ["factory/schemas/approvals.schema.json", "factory/schemas/approvals.schema.json"],
    ["factory/schemas/tasks.schema.json", "factory/schemas/tasks.schema.json"],
    ["factory/schemas/workorder.schema.json", "factory/schemas/workorder.schema.json"],
    ["specs/approvals.json", "specs/approvals.json"],
    ["specs/001-x/tasks.yaml", "specs/001-x/tasks.yaml"],
    ["specs/NNN-slug/page.json", "specs/NNN-slug/page.json"],
    ["specs/<dir>/aside.json", "specs/<dir>/aside.json"],
    ["specs/**/stop.json", "specs/**/stop.json"],
    ["specs/001-x/figures.html", "specs/001-x/figures.html"],
    [".factory/active.json", ".factory/active.json"],
    [".claude/skills/build-task/scripts/activate.mjs", "build-task/scripts/activate.mjs"],
    ["docs/runbooks/holdout.md", "runbooks/holdout.md"],
    ["holdout-failure.yml", "holdout-failure.yml"],
    ["stryker.config.json", "stryker.config.json"],
    [".github/workflows/security-review.yml", "workflows/security-review.yml"],
    [".github/workflows/nightly.yml", "workflows/nightly.yml"],
    [".github/workflows/retro.yml", "workflows/retro.yml"],
    [".github/actions/metrics", ".github/actions/metrics"],
    ["docs/QUALITY_SCORE.md", "docs/QUALITY_SCORE.md"],
  ];

  // @ac 095/AC-014
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("passes on this repository: both hooks registered, every rule with a negative test, no stale name", () => {
    const r = cli(REPO, ["doctor", "--skip-tests"]);
    expect(r.stdout.split("\n").map((l) => l.trim())).toEqual(
      expect.arrayContaining(["ok hooks-registered", "ok guard-tests", "ok removed-names"]),
    );
    expect(r.code).toBe(0);
  });

  // @guard doctor/removed-names
  // @ac 095/AC-014
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("fails when a document, a skill, a rule, CLAUDE.md or REVIEW.md names a removed command, hook, workflow, skill or file", () => {
    const root = copyOfRepo();
    track(root, {
      "CLAUDE.md": "Merge only on `factory landable`.\n",
      "REVIEW.md": "The `guard-paths` hook blocks it.\n",
      ".claude/rules/extra.md": "Flaky tests go into `factory/quarantine.yaml`.\n",
      ".claude/skills/extra/SKILL.md": "Then run the `qa-plan` skill.\n",
      "docs/features/extra.json": '{ "description": "factory/preflight.mjs runs first" }\n',
      "docs/runbooks/forms.md": `${RED.map(([line]) => line).join("\n")}\n`,
    });
    const r = cli(root, ["doctor", "--skip-tests"]);
    expect(r.code).toBe(1);
    expect(staleLines(r)).toEqual([
      ".claude/rules/extra.md:1 factory/quarantine.yaml",
      ".claude/skills/extra/SKILL.md:1 qa-plan",
      "CLAUDE.md:1 factory landable",
      "REVIEW.md:1 guard-paths",
      "docs/features/extra.json:1 factory/preflight.mjs",
      ...RED.map(([, name], i) => `docs/runbooks/forms.md:${i + 1} ${name}`),
    ]);
  });

  // @ac 095/AC-014
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("lets the plain words and the commands that remain pass, and still refuses a stale one beside them", () => {
    const root = copyOfRepo();
    track(root, {
      "docs/runbooks/plain.md": [
        "The next task: stop, report and review it, then present the result.",
        "The `review` skill, the `Stop` hook, `stop-verify`, `prove-red`, `check NNN` and `surfaces`.",
        "`npm run factory -- prove-red --base origin/dev`, then `node factory/cli.mjs doctor`.",
        "The Aleppo Codex and the Leningrad Codex; a codex is a bound manuscript. A Codex review of a codex.",
        "Be a skeptic. The page is in work order, and the editor does not approve spec changes.",
        "An HTML `aside`, a `present` flag, a `compile` step, a `gate`, a `preflight` request, a landable site.",
        "`scripts/build.mjs`, `app/src/metrics.mjs`, `scripts/cli.mjs review`, `node scripts/approve.mjs`.",
        "Another tool reads tasks.yaml, page.json, stop.json, figures.html, nightly.yml and reports/quality_score.md.",
        "The /retros/ route, `docs/retro-notes` and the metrics append to the log.",
        "Then `factory landable`.",
        "",
      ].join("\n"),
    });
    expect(staleIn(root)).toEqual(["docs/runbooks/plain.md:10 factory landable"]);
  });

  // @ac 095/AC-014
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("leaves history, the permission settings and untracked files alone, and lets the setup checklist name the files left to delete", () => {
    const root = copyOfRepo();
    const stale = "Run `factory landable`.\n";
    track(root, {
      "docs/decisions/0999-old.md": stale,
      "docs/retros/2026-W01.md": stale,
      "docs/PLAN.md": stale,
      "docs/plans/old.md": stale,
      "docs/features/CHANGELOG.md": stale,
      "docs/features/tools/old.mjs": stale,
      "docs/runbooks/morning-summary.md": stale,
      "docs/retros/README.md": stale,
      // The deny rules are the owner's permission settings; the rest of the file is read.
      ".claude/settings.json":
        '{\n  "permissions": { "deny": ["Edit(specs/approvals.json)", "Bash(node factory/cli.mjs approve:*)"] },\n  "note": "`factory landable`"\n}\n',
      "docs/runbooks/setup-checklist.md": [
        "Delete `specs/approvals.json`, every `workorder.json`, `specs/001-x/tasks.yaml` and `specs/001-x/page.json`.",
        "Run `factory landable`.",
        "Delete `Workorder.json`.",
        "",
      ].join("\n"),
      "docs/runbooks/extra.md": "Delete `specs/001-x/tasks.yaml`.\n",
    });
    // Untracked: another session's checkout and a person's own settings are no part of the repository.
    write(root, {
      ".claude/worktrees/other/CLAUDE.md": stale,
      ".claude/settings.local.json": '{ "note": "`factory landable`" }\n',
    });
    expect(staleIn(root)).toEqual([
      ".claude/settings.json:3 factory landable",
      "docs/retros/README.md:1 factory landable",
      "docs/runbooks/extra.md:1 specs/001-x/tasks.yaml",
      "docs/runbooks/setup-checklist.md:2 factory landable",
      "docs/runbooks/setup-checklist.md:3 Workorder.json",
    ]);
  });
});

describe("doctor: the branches file and CI on the landing branch (spec 092)", () => {
  const CI = ".github/workflows/ci.yml";
  const BRANCHES = "factory/branches.json";
  /** The real ci.yml with its push branches replaced by `branches`. */
  const ciWith = (branches) =>
    read(REPO, CI).replace(/^( {2}push:\n(?: {4}#.*\n)*) {4}branches: \[[^\]]*\]$/m, `$1    branches: [${branches.join(", ")}]`);

  it("passes on the real branches file and ci.yml", () => {
    const root = copyOfRepo();
    write(root, { [BRANCHES]: read(REPO, BRANCHES) });
    expect(checkBranches(root)).toEqual([]);
  });

  it("passes when ci.yml runs on pushes to every branch", () => {
    const root = copyOfRepo();
    write(root, { [BRANCHES]: { default: "main", landing: "dev" }, [CI]: "on: [push, pull_request]\njobs: {}\n" });
    expect(checkBranches(root)).toEqual([]);
  });

  // @guard doctor/landing-branch
  it("fails when ci.yml does not run on pushes to the landing branch", () => {
    const root = copyOfRepo();
    write(root, { [BRANCHES]: { default: "main", landing: "dev" }, [CI]: ciWith(["main"]) });
    expect(checkBranches(root)).toEqual([`${CI} does not run on pushes to the landing branch 'dev' (on.push.branches: main)`]);
  });

  // @guard doctor/landing-branch
  it("fails when ci.yml does not run on pushes to the default branch", () => {
    const root = copyOfRepo();
    write(root, { [BRANCHES]: { default: "trunk", landing: "dev" }, [CI]: ciWith(["main", "dev"]) });
    expect(checkBranches(root)).toEqual([
      `${CI} does not run on pushes to the default branch 'trunk' (on.push.branches: main, dev)`,
    ]);
  });

  // @guard doctor/landing-branch
  it("fails when ci.yml filters pushes with branches-ignore", () => {
    const root = copyOfRepo();
    write(root, {
      [BRANCHES]: { default: "main", landing: "dev" },
      [CI]: "on:\n  push:\n    branches-ignore: [wip]\njobs: {}\n",
    });
    expect(checkBranches(root)).toEqual([
      `${CI} does not run on pushes to the default branch 'main' (on.push.branches: none)`,
      `${CI} does not run on pushes to the landing branch 'dev' (on.push.branches: none)`,
    ]);
  });

  // @guard doctor/landing-branch
  it("fails when ci.yml's push runs on tags only, only for some paths, or excludes a branch with '!'", () => {
    const problems = [
      "tags: ['v*']",
      "paths: ['app/**']",
      "branches: [main, dev]\n    paths-ignore: ['docs/**']",
      "branches: [main, dev, '!dev']",
    ].map((filter) => {
      const root = copyOfRepo();
      write(root, {
        [BRANCHES]: { default: "main", landing: "dev" },
        [CI]: `on:\n  push:\n    ${filter}\njobs: {}\n`,
      });
      return checkBranches(root).length;
    });
    expect(problems).toEqual([2, 2, 2, 2]);
  });

  // @guard doctor/landing-branch
  it("fails when ci.yml is missing", () => {
    const root = copyOfRepo();
    write(root, { [BRANCHES]: { default: "main", landing: "dev" }, [CI]: null });
    expect(checkBranches(root)).toEqual([`${CI} is missing, so CI runs on neither the default nor the landing branch`]);
  });

  // @guard doctor/landing-branch
  it("fails and names the file when it is missing, not JSON, or names a branch with origin/", () => {
    const problems = [null, "{ default: main", { default: "origin/main", landing: "dev" }].map((body) => {
      const root = copyOfRepo();
      write(root, { [BRANCHES]: body });
      return checkBranches(root).map((p) => p.split(":")[0]);
    });
    expect(problems).toEqual([[`${BRANCHES} is missing`], [`${BRANCHES} is not valid JSON`], [`${BRANCHES} is malformed`]]);
  });
});
