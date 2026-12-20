// `factory doctor`: each check has a fixture that breaks it (tagged @guard doctor/<check>), and the real repo passes.
import { cpSync, mkdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, cli, makeRepo, read, write } from "./helpers.mjs";
import {
  allGuards,
  checkAgents,
  checkApprovalWorkflow,
  checkBuildReview,
  checkClaudeMd,
  checkCodeowners,
  checkDocLinks,
  checkGuardTests,
  checkHooks,
  checkPinnedContract,
  checkPlanPage,
  checkRequiredChecks,
  checkResultNeeds,
  checkScheduledRetro,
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
    const gate = read(root, "factory/test/gate.test.mjs").replaceAll("@guard gate/spec-and-code", "(tag removed)");
    write(root, { "factory/test/gate.test.mjs": gate });
    expect(checkGuardTests(root)).toEqual([
      "guard 'gate/spec-and-code' has no negative test (tag one with '@guard gate/spec-and-code' in factory/test/)",
    ]);
    expect(checkGuardTests(root, [...allGuards(), "gate/brand-new-rule"])).toContain(
      "guard 'gate/brand-new-rule' has no negative test (tag one with '@guard gate/brand-new-rule' in factory/test/)",
    );
  });

  // @guard doctor/guard-tests
  it("fails when a guard's negative test does not pass (the guard did not go red)", () => {
    const root = copyOfRepo();
    // A negative test that expects a refusal the code does not give: doctor's test run must fail.
    write(root, {
      "factory/test/fake.test.mjs": `// @guard gate/housekeeping\nimport { it, expect } from "vitest";\nit("expects red", () => expect(0).toBe(1));\n`,
      "factory/test/gate.test.mjs": null,
    });
    for (const f of ["compile", "approve", "atlas", "prove-red", "hooks", "doctor"])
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
      // Drop prove-red from result's needs, whatever other jobs later milestones add to that list.
      ".github/workflows/ci.yml": read(root, ".github/workflows/ci.yml").replace(
        /(needs: \[changes, static[^\]\n]*), prove-red([^\]\n]*\])/,
        "$1$2",
      ),
    });
    expect(checkResultNeeds(root)).toContain(
      "ci.yml job 'prove-red' is not in result.needs, so its failure would not block a merge",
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
      "protected path 'specs/approvals.json' has no code owner in .github/CODEOWNERS",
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

describe("doctor: approval on the pull request is wired (spec 087)", () => {
  const WF = ".github/workflows/spec-approval.yml";
  const edit = (root, rel, from, to) => {
    const before = read(root, rel);
    expect(before).toContain(from);
    write(root, { [rel]: before.replace(from, to) });
  };

  it("the real repository passes", () => {
    expect(checkApprovalWorkflow(REPO)).toEqual([]);
  });

  // @guard doctor/approval-workflow
  it.each([
    ["no issue_comment trigger", WF, "  issue_comment:\n    types: [created]\n", "", "does not run on issue_comment (created)"],
    [
      "no review trigger",
      WF,
      "  pull_request_review:\n    types: [submitted]\n",
      "",
      "does not run on pull_request_review (submitted)",
    ],
    [
      "a checkout of the pull request's head",
      WF,
      "ref: ${{ github.event.repository.default_branch }}",
      "ref: ${{ github.event.pull_request.head.sha }}",
      "it must check out the default branch, never pull request code",
    ],
    [
      "the comment's text in a shell command",
      WF,
      "run: node factory/cli.mjs approval on-event",
      'run: node factory/cli.mjs approval on-event "${{ github.event.comment.body }}"',
      "puts the comment's text into a shell command",
    ],
    ["no on-event step", WF, "approval on-event", "approval help", "has no step that runs 'approval on-event'"],
    [
      "no evidence step in the gate job",
      ".github/workflows/ci.yml",
      "npm run factory -- approval evidence",
      "echo skipped",
      "job 'spec-gate' has no step that runs 'approval evidence'",
    ],
  ])("fails on %s", (_name, rel, from, to, problem) => {
    const root = copyOfRepo();
    edit(root, rel, from, to);
    expect(checkApprovalWorkflow(root).join("\n")).toContain(problem);
  });

  // @guard doctor/approval-workflow
  it("fails when the workflow is missing or runs on pull_request_target", () => {
    const root = copyOfRepo();
    edit(root, WF, "on:\n", "on:\n  pull_request_target:\n");
    expect(checkApprovalWorkflow(root)).toContain(`${WF} must not run on pull_request_target`);
    write(root, { [WF]: null });
    expect(checkApprovalWorkflow(root)).toEqual([
      `${WF} is missing: an owner's 'approve spec NNN' comment would never be recorded`,
    ]);
  });
});

describe("doctor: the build skill runs the independent review (spec 088)", () => {
  const SKILL = ".claude/skills/build-task/SKILL.md";
  const RULE = "A blocking, stale or not run review means the pull request is a draft.";
  const VERIFY = "Run `/verify`.";
  const REVIEW = "Run `npm run factory -- review run --base origin/<base>`.";
  const PR = "Open the PR.";
  const steps = (...lines) => ["# Build", "", RULE, "", "## Steps", "", ...lines.map((l, i) => `${i + 1}. ${l}`), ""].join("\n");
  const problemsOf = (skill) => {
    const root = makeRepo();
    write(root, { [SKILL]: skill });
    return checkBuildReview(root);
  };
  const AFTER = "must come after the step that runs /verify";
  const BEFORE = "must come before the step that opens the pull request";
  const DRAFT = "does not say that a blocking, stale or not-run review makes";

  it("the real repository's build-task skill passes, and so does the smallest skill with the step in place", () => {
    expect(checkBuildReview(REPO)).toEqual([]);
    expect(problemsOf(steps(VERIFY, REVIEW, PR))).toEqual([]);
  });

  // @guard doctor/build-review-step
  it.each([
    ["no review step", steps(VERIFY, PR), "has no step that runs `npm run factory -- review run`"],
    ["the review before /verify", steps(REVIEW, VERIFY, PR), AFTER],
    ["the review in the /verify step itself", steps(`${VERIFY} ${REVIEW}`, PR), AFTER],
    ["the review after the pull request", steps(VERIFY, PR, REVIEW), BEFORE],
    ["the review in the step that opens the pull request", steps(VERIFY, `${REVIEW} ${PR}`), BEFORE],
    ["no step that opens the pull request", steps(VERIFY, REVIEW), BEFORE],
    ["the review named only outside the steps", steps(VERIFY, PR).replace(RULE, `${RULE} ${REVIEW}`), "has no step that runs"],
    ["no draft rule", steps(VERIFY, REVIEW, PR).replace(RULE, "Be careful."), DRAFT],
    ["a draft rule that leaves out stale", steps(VERIFY, REVIEW, PR).replace("stale", "old"), DRAFT],
    [
      "the four words spread over separate rules",
      steps(VERIFY, REVIEW, PR).replace(RULE, "Blocking is bad.\n\nStale, not run: a draft."),
      DRAFT,
    ],
  ])("fails on %s", (_name, skill, problem) => {
    const problems = problemsOf(skill).join("\n");
    expect(problems).toContain(SKILL);
    expect(problems).toContain(problem);
  });

  // @guard doctor/build-review-step
  it("fails when the skill file is missing", () => {
    expect(checkBuildReview(makeRepo())).toEqual([`${SKILL} is missing, so no build runs the independent review`]);
  });
});

describe("doctor: the planning skill ends with the page (spec 091)", () => {
  const SKILL = ".claude/skills/plan-spec/SKILL.md";
  const COMPILE = "Compile: `npm run factory -- compile NNN`.";
  const PRESENT = "Render the page: `npm run factory -- present NNN`.";
  const PUBLISH = "Publish `.factory/pages/NNN/index.html` as a private artifact.";
  const RECORD = "Write `specs/NNN-slug/page.json` with its address and commit it.";
  const steps = (...lines) =>
    ["# Plan", "", "## Steps", "", ...lines.map((l, i) => `${i + 1}. ${l}`), "", "## After", ""].join("\n");
  const problemsOf = (skill) => {
    const root = makeRepo();
    write(root, { [SKILL]: skill });
    return checkPlanPage(root);
  };
  const NO_PRESENT = `${SKILL} has no step that renders the plan page with \`npm run factory -- present\`, so no plan gets a page`;
  const NO_PUBLISH = `${SKILL} has no step that publishes the rendered page, so the owner has no page to approve from`;
  const NO_RECORD = `${SKILL} has no step that records the page's address in \`specs/NNN-slug/page.json\`, so nobody can find the page`;
  const PRESENT_ORDER = `${SKILL}: the step that renders the page (\`factory -- present\`) must come after the compile step`;
  const PUBLISH_ORDER = `${SKILL}: the step that publishes the page must come after the step that renders it (\`factory -- present\`)`;
  const RECORD_ORDER = `${SKILL}: the step that writes page.json must come after the step that publishes the page`;

  it("the real repository's plan-spec skill passes, and so does the smallest skill with the steps in place", () => {
    expect(checkPlanPage(REPO)).toEqual([]);
    expect(problemsOf(steps(COMPILE, PRESENT, PUBLISH, RECORD))).toEqual([]);
  });

  // @guard doctor/plan-page-step
  it.each([
    [
      "no compile step",
      steps(PRESENT, PUBLISH, RECORD),
      [`${SKILL} has no step that compiles the work order (\`factory -- compile\`)`],
    ],
    ["no present step", steps(COMPILE, PUBLISH, RECORD), [NO_PRESENT]],
    ["no publish step", steps(COMPILE, PRESENT, RECORD), [NO_PUBLISH]],
    ["no page.json step", steps(COMPILE, PRESENT, PUBLISH), [NO_RECORD]],
    ["none of the three", steps(COMPILE), [NO_PRESENT, NO_PUBLISH, NO_RECORD]],
    ["present before compile", steps(PRESENT, COMPILE, PUBLISH, RECORD), [PRESENT_ORDER]],
    ["present in the compile step itself", steps(`${COMPILE} ${PRESENT}`, PUBLISH, RECORD), [PRESENT_ORDER]],
    ["publish before present", steps(COMPILE, PUBLISH, PRESENT, RECORD), [PUBLISH_ORDER]],
    ["publish in the present step itself", steps(COMPILE, `${PRESENT} ${PUBLISH}`, RECORD), [PUBLISH_ORDER]],
    ["page.json before publish", steps(COMPILE, PRESENT, RECORD, PUBLISH), [RECORD_ORDER]],
    ["page.json in the publish step itself", steps(COMPILE, PRESENT, `${PUBLISH} ${RECORD}`), [RECORD_ORDER]],
    [
      "the steps named only outside the Steps list",
      steps(COMPILE).replace("# Plan", `# Plan\n\n${PRESENT} ${PUBLISH} ${RECORD}`),
      [NO_PRESENT, NO_PUBLISH, NO_RECORD],
    ],
  ])("fails on %s", (_name, skill, problems) => {
    expect(problemsOf(skill)).toEqual(problems);
  });

  // @guard doctor/plan-page-step
  it("fails when the skill file is missing", () => {
    expect(checkPlanPage(makeRepo())).toEqual([`${SKILL} is missing, so no plan ends with a page`]);
  });
});

describe("doctor: every module's guards are required", () => {
  it("requires a negative test for each of the plan page's rules", () => {
    expect(allGuards()).toEqual(
      expect.arrayContaining(["present/page-complete", "present/figures-safe", "present/report-valid", "present/evidence-valid"]),
    );
  });
});

describe("doctor: the scheduled retro has something to run (spec 088)", () => {
  const PROMPT = "factory/prompts/scheduled-retro.md";
  const SKILL = ".claude/skills/retro/SKILL.md";
  const skill = (description) => ["---", "name: retro", `description: ${description}`, "---", "", "# Retro", ""].join("\n");
  const USE = `Use when retro.yml invokes it, or when a scheduled local session runs ${PROMPT}.`;
  const GOOD_SKILL = skill(`Writes the narrative. ${USE} Do not use from a hook.`);
  const GOOD_PROMPT = [
    "0. `git worktree add --detach .factory/retro-main origin/main`",
    "1. `node .factory/retro-main/factory/cli.mjs retro pending --out .factory/retro`",
    `2. Follow \`${SKILL}\`.`,
    "3. `node .factory/retro-main/factory/cli.mjs retro publish .factory/retro/<week>.md`",
    "",
  ].join("\n");
  const problemsOf = (files) => {
    const root = makeRepo();
    write(root, files);
    return checkScheduledRetro(root);
  };
  const NOT_ALLOWED = `${SKILL} does not allow a scheduled local session`;
  const both = (prompt, skillText) => ({ [PROMPT]: prompt, [SKILL]: skillText });

  it("the real repository passes, and so do the smallest prompt and skill that say what is needed", () => {
    expect(checkScheduledRetro(REPO)).toEqual([]);
    expect(problemsOf(both(GOOD_PROMPT, GOOD_SKILL))).toEqual([]);
  });

  // @guard doctor/scheduled-retro
  it.each([
    ["no prompt file", { [SKILL]: GOOD_SKILL }, `${PROMPT} is missing`],
    [
      "a prompt that never asks for the pending week",
      both(GOOD_PROMPT.replace("retro pending", "retro"), GOOD_SKILL),
      `${PROMPT} does not name 'cli.mjs retro pending'`,
    ],
    [
      "a prompt that publishes some other way",
      both(GOOD_PROMPT.replace("cli.mjs retro publish", "metrics.mjs publish"), GOOD_SKILL),
      `${PROMPT} does not name 'cli.mjs retro publish'`,
    ],
    [
      "a prompt that runs whatever is checked out",
      both(GOOD_PROMPT.replace("origin/main", "HEAD"), GOOD_SKILL),
      `${PROMPT} does not name 'origin/main'`,
    ],
    [
      "a prompt that does not name the skill",
      both(GOOD_PROMPT.replace(SKILL, "the rules"), GOOD_SKILL),
      `${PROMPT} does not name '${SKILL}'`,
    ],
    ["no retro skill", { [PROMPT]: GOOD_PROMPT }, `${SKILL} is missing`],
    [
      "a skill that forbids a local session",
      both(GOOD_PROMPT, skill("Use when retro.yml invokes it. Do not use from a local session or a hook.")),
      NOT_ALLOWED,
    ],
    [
      "a skill that names the prompt and still forbids a local session",
      both(GOOD_PROMPT, skill(`${USE} Do not use from a local session.`)),
      NOT_ALLOWED,
    ],
    [
      "a skill that names the prompt only in its body",
      both(GOOD_PROMPT, `${skill("Use when retro.yml invokes it. Never elsewhere.")}\nSee ${PROMPT}.\n`),
      NOT_ALLOWED,
    ],
  ])("fails on %s", (_name, files, problem) => {
    expect(problemsOf(files).join("\n")).toContain(problem);
  });
});
