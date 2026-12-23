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
  checkBuildTrailer,
  checkBranches,
  checkBuildSpec,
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

describe("doctor: the build skill writes the task trailer with its spec number (spec 092)", () => {
  const SKILL = ".claude/skills/build-task/SKILL.md";
  const rule = (trailer) =>
    `3. Every commit carries trailers: \`git commit -m "x" --trailer "Spec: NNN" --trailer "${trailer}"\`.\n`;
  const problemsOf = (skill) => {
    const root = makeRepo();
    write(root, { [SKILL]: skill });
    return checkBuildTrailer(root);
  };

  it("the real repository's build-task skill passes, and so does a rule that writes Task: NNN/T-xxx", () => {
    expect(checkBuildTrailer(REPO)).toEqual([]);
    expect(problemsOf(rule("Task: NNN/T-xxx"))).toEqual([]);
  });

  // @guard doctor/qualified-trailer
  it("fails a commit rule that writes Task: T-xxx without the spec number, naming what it found", () => {
    expect(problemsOf(rule("Task: T-xxx"))).toEqual([
      `${SKILL} writes the task trailer without its spec number ('Task: T-xxx'); write it as --trailer "Task: NNN/T-xxx"`,
    ]);
  });

  // @guard doctor/qualified-trailer
  it("fails a bare Task: T-003 in an example even when the rule itself is qualified", () => {
    expect(problemsOf(`${rule("Task: NNN/T-xxx")}For example --trailer "Task: T-003".\n`)).toEqual([
      `${SKILL} writes the task trailer without its spec number ('Task: T-003'); write it as --trailer "Task: NNN/T-xxx"`,
    ]);
  });

  // @guard doctor/qualified-trailer
  it("fails a skill with no task trailer at all, and a missing skill", () => {
    expect(problemsOf("3. Commit your work.\n")).toEqual([`${SKILL} has no commit rule that writes --trailer "Task: NNN/T-xxx"`]);
    expect(checkBuildTrailer(makeRepo())).toEqual([`${SKILL} is missing, so no build is told how to write the task trailer`]);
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

describe("doctor: the orchestrating skill names its steps in order and its stops (spec 091)", () => {
  const SKILL = ".claude/skills/build-spec/SKILL.md";
  const STOPS =
    "**Critical rules**: never merge into the default branch; a builder's report is never proof. Stops: `npm run factory -- stop NNN --reason <id>` with review-limit, ci-red, file-outside-task, spec-change or owner-asked, then `npm run factory -- report NNN --notify`.";
  const NEXT = "Run `git fetch origin`, then `npm run factory -- next NNN --json`.";
  const BUILD = "Start one builder that runs the `build-task` skill for one task.";
  const LANDABLE = "Run `npm run factory -- landable --pr <n>`.";
  const MERGE = "Only on `landable: yes`, `gh pr merge <n> --merge --match-head-commit <head_sha>`.";
  const REPORT = "Run `npm run factory -- report NNN --json`, then `npm run factory -- present NNN --result --report <file>`.";
  // Spec 092: the landing steps every skill now ends with; these cases are about the steps before them.
  const LANDING = [
    "Run `npm run factory -- landable --pr <n>` for the build's pull request into the landing branch.",
    "Only on `landable: yes`, `gh pr merge <n> --merge --match-head-commit <head_sha>` into the landing branch.",
    "Send the owner `npm run factory -- report NNN --notify`.",
  ];
  const steps = (...lines) =>
    ["# Build a spec", "", STOPS, "", "## Steps", "", ...[...lines, ...LANDING].map((l, i) => `${i + 1}. ${l}`), ""].join("\n");
  const problemsOf = (skill) => {
    const root = makeRepo();
    write(root, { [SKILL]: skill });
    return checkBuildSpec(root);
  };
  const NO_NEXT = `${SKILL} has no step that asks for the next task (\`npm run factory -- next\`)`;
  const NO_BUILD = `${SKILL} has no step that builds one task with the \`build-task\` skill`;
  const NO_LANDABLE = `${SKILL} has no step that runs \`npm run factory -- landable\` before a merge, so a task's pull request could merge unchecked`;
  const NO_MERGE = `${SKILL} has no step that merges a task's pull request into the build branch (\`gh pr merge\`)`;
  const NO_REPORT = `${SKILL} has no step at the end that runs \`npm run factory -- report\``;
  const NO_PRESENT = `${SKILL} has no step at the end that renders the result page (\`npm run factory -- present\` with \`--result\`)`;
  const BUILD_ORDER = `${SKILL}: the step that builds one task must come after the step that asks for it (\`factory -- next\`)`;
  const LANDABLE_AFTER = `${SKILL}: the landable check (\`factory -- landable\`) must come after the step that builds the task`;
  const LANDABLE_BEFORE = `${SKILL}: the landable check (\`factory -- landable\`) must come before the step that merges (\`gh pr merge\`)`;
  const REPORT_ORDER = `${SKILL}: the report step (\`factory -- report\`) must come after the step that merges (\`gh pr merge\`)`;
  const PRESENT_ORDER = `${SKILL}: the result page (\`factory -- present --result\`) must come after the report it renders (\`factory -- report\`)`;
  const stopMissing = (id) => `${SKILL} does not name the stop reason \`${id}\`, so the build cannot stop for it`;

  it("the real repository's build-spec skill passes, and so does the smallest skill with every step in place", () => {
    expect(checkBuildSpec(REPO)).toEqual([]);
    expect(problemsOf(steps(NEXT, BUILD, LANDABLE, MERGE, REPORT))).toEqual([]);
  });

  // @guard doctor/build-spec-steps
  it.each([
    ["no next step", steps(BUILD, LANDABLE, MERGE, REPORT), [NO_NEXT]],
    ["no build step", steps(NEXT, LANDABLE, MERGE, REPORT), [NO_BUILD]],
    ["no landable step", steps(NEXT, BUILD, MERGE, REPORT), [NO_LANDABLE]],
    ["no merge step", steps(NEXT, BUILD, LANDABLE, REPORT), [NO_MERGE]],
    ["no report step", steps(NEXT, BUILD, LANDABLE, MERGE, REPORT.split(", then")[1]), [NO_REPORT]],
    ["no result page", steps(NEXT, BUILD, LANDABLE, MERGE, REPORT.split(", then")[0]), [NO_PRESENT]],
    ["a present step without --result", steps(NEXT, BUILD, LANDABLE, MERGE, REPORT.replace("--result ", "")), [NO_PRESENT]],
    ["build before next", steps(BUILD, NEXT, LANDABLE, MERGE, REPORT), [BUILD_ORDER]],
    ["landable before the build", steps(NEXT, LANDABLE, BUILD, MERGE, REPORT), [LANDABLE_AFTER]],
    ["landable after the merge", steps(NEXT, BUILD, MERGE, LANDABLE, REPORT), [LANDABLE_BEFORE]],
    ["landable in the merge step itself", steps(NEXT, BUILD, `${LANDABLE} ${MERGE}`, REPORT), [LANDABLE_BEFORE]],
    ["the report before the build", steps(NEXT, REPORT, BUILD, LANDABLE, MERGE), [REPORT_ORDER]],
    [
      "the result page before the report",
      steps(
        NEXT,
        BUILD,
        LANDABLE,
        MERGE,
        "Run `npm run factory -- present NNN --result`.",
        "Run `npm run factory -- report NNN`.",
      ),
      [PRESENT_ORDER],
    ],
    [
      "the steps named only outside the Steps list",
      steps(NEXT).replace(STOPS, `${STOPS} ${BUILD} ${LANDABLE} ${MERGE} ${REPORT}`),
      [NO_BUILD, NO_LANDABLE, NO_MERGE, NO_REPORT, NO_PRESENT],
    ],
    ["a stop reason left out", steps(NEXT, BUILD, LANDABLE, MERGE, REPORT).replace("ci-red, ", ""), [stopMissing("ci-red")]],
    [
      "no way to record a stop",
      steps(NEXT, BUILD, LANDABLE, MERGE, REPORT).replace("`npm run factory -- stop NNN --reason <id>` with ", ""),
      [`${SKILL} does not say how to record a stop (\`npm run factory -- stop\`)`],
    ],
  ])("fails on %s", (_name, skill, problems) => {
    expect(problemsOf(skill)).toEqual(problems);
  });

  // @guard doctor/build-spec-steps
  it("fails when the skill file is missing", () => {
    expect(checkBuildSpec(makeRepo())).toEqual([`${SKILL} is missing, so no session can build an approved spec to the end`]);
  });
});

describe("doctor: the orchestrating skill keeps its protections (spec 091)", () => {
  const SKILL = ".claude/skills/build-spec/SKILL.md";
  const real = () => read(REPO, SKILL).replace(/\r\n/g, "\n");
  /** The real skill with `from` replaced by `to` (it must be there exactly once): the problems doctor finds in it. */
  const edited = (from, to) => {
    const text = real();
    expect(text.split(from).length).toBe(2);
    const root = makeRepo();
    write(root, { [SKILL]: text.replace(from, to) });
    return checkBuildSpec(root);
  };
  const MERGE_STEP = "`gh pr merge <n> --merge --match-head-commit <head_sha>`";

  it("the real skill passes, though its critical rules name --facts and --evidence in a never-pass rule", () => {
    expect(real()).toContain("never pass `--facts` or `--evidence`");
    expect(checkBuildSpec(REPO)).toEqual([]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the merge drops --match-head-commit", () => {
    expect(edited(MERGE_STEP, "`gh pr merge <n> --merge`")).toEqual([
      `${SKILL}: the step that merges (\`gh pr merge\`) does not pass \`--match-head-commit <head_sha>\`, so a commit pushed after the landable check could merge unchecked`,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the merge step no longer says it runs only on landable: yes", () => {
    expect(edited("Only when step 4 printed `landable: yes`:", "After step 4:")).toEqual([
      `${SKILL}: the step that merges (\`gh pr merge\`) does not say it runs only when landable printed \`landable: yes\``,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when a second step merges", () => {
    expect(edited("6. Go back to step 1.", "6. If in doubt, `gh pr merge <n> --merge`, then go back to step 1.")).toEqual([
      `${SKILL}: 2 steps run \`gh pr merge\`; exactly one may, so every merge is the one checked by landable`,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the file names gh's admin override", () => {
    expect(edited(MERGE_STEP, "`gh pr merge <n> --merge --admin --match-head-commit <head_sha>`")).toEqual([
      `${SKILL} names \`--admin\`, which merges past branch protection; the build never uses it`,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when a step's command passes --facts", () => {
    expect(
      edited("`npm run factory -- landable --pr <n>`", "`npm run factory -- landable --pr <n> --facts .factory/facts.json`"),
    ).toEqual([`${SKILL}: a step's command passes \`--facts\`, which exists for tests; the build reads it from GitHub`]);
  });

  // @guard doctor/build-spec-steps
  it("fails when a step's command passes --evidence", () => {
    expect(edited("`npm run factory -- next NNN --json`", "`npm run factory -- next NNN --json --evidence e.json`")).toEqual([
      `${SKILL}: a step's command passes \`--evidence\`, which exists for tests; the build reads it from GitHub`,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the critical rules no longer say never merge into the default branch", () => {
    expect(edited("never merge into the default branch", "do not merge into main")).toEqual([
      `${SKILL}: the critical rules do not say "never merge into the default branch"`,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the critical rules no longer say a builder's report is never proof", () => {
    expect(edited("never proof", "not proof")).toEqual([`${SKILL}: the critical rules do not say "never proof"`]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the step that asks for the next task no longer fetches origin first", () => {
    expect(edited("Run `git fetch origin`, then `npm run factory -- next", "Run `npm run factory -- next")).toEqual([
      `${SKILL}: the step that asks for the next task does not first run \`git fetch origin\`, so it could read a stale build branch`,
    ]);
  });
});

describe("doctor: the orchestrating skill lands the build on the landing branch and tells the owner (spec 092)", () => {
  const SKILL = ".claude/skills/build-spec/SKILL.md";
  const real = () => read(REPO, SKILL).replace(/\r\n/g, "\n");
  /** The problems doctor finds in `text` as the build-spec skill. */
  const problemsOf = (text) => {
    const root = makeRepo();
    write(root, { [SKILL]: text });
    return checkBuildSpec(root);
  };
  /** The real skill with `from` replaced by `to` (it must be there exactly once): the problems doctor finds in it. */
  const edited = (from, to) => {
    const text = real();
    expect(text.split(from).length).toBe(2);
    return problemsOf(text.replace(from, to));
  };
  /** The real skill with its numbered steps `a` and `b` (1-based) swapped, numbers kept in place. */
  const swapped = (a, b) => {
    const [head, rest] = real().split(/^## Steps[ \t]*$/m);
    const [section, ...tail] = rest.split(/^## /m);
    const items = section.split(/\n(?=\d+\. )/);
    const at = (n) => items.findIndex((s) => s.startsWith(`${n}. `));
    const [i, j] = [at(a), at(b)];
    const body = (k) => items[k].replace(/^\d+\. /, "");
    const out = [...items];
    out[i] = `${a}. ${body(j)}`;
    out[j] = `${b}. ${body(i)}`;
    return problemsOf([head, "## Steps", out.join("\n"), ...tail.map((t) => `## ${t}`)].join(""));
  };
  const LANDING_LANDABLE =
    "`npm run factory -- landable --pr <pr>` (with each\n   `--review-root` step 4 used) for the build's pull request into the landing branch.";
  const LANDING_MERGE = "`gh pr merge <pr> --merge --match-head-commit <head_sha>`, with the `head_sha`\n   step 8 printed";
  const NOTIFY_AT_LANDING =
    "send the owner the lines of `npm run factory -- report NNN --notify` with the session's\n    notification tool";
  const NOTIFY_AT_STOP =
    "send the owner the lines of `npm run factory -- report NNN --notify` with the\n   session's notification tool";
  const NO_LANDING_LANDABLE = `${SKILL} has no step that runs \`npm run factory -- landable\` for the build's pull request into the landing branch, so a build could land unchecked`;
  const LANDING_AFTER_PAGE = `${SKILL}: the landable check for the landing branch must come after the report (\`factory -- report\`) and the result page (\`factory -- present --result\`)`;
  const NO_LANDING_MERGE = `${SKILL} has no step that merges the build's pull request into the landing branch (\`gh pr merge\`)`;
  const MERGE_BEFORE_CHECK = `${SKILL}: the merge into the landing branch (\`gh pr merge\`) must come in a step after the landable check for the landing branch`;
  const NO_NOTIFY_AT_LANDING = `${SKILL} has no step after the merge into the landing branch that sends the owner the lines of \`npm run factory -- report NNN --notify\``;
  const NO_NOTIFY_AT_STOP = `${SKILL}: the stop rule (\`factory -- stop\`) does not send the owner the lines of \`npm run factory -- report NNN --notify\``;

  it("the real skill passes, and names the landing branch's landable check, its merge and the message to the owner", () => {
    const text = real();
    expect([
      checkBuildSpec(REPO),
      text.split(LANDING_LANDABLE).length,
      text.split(LANDING_MERGE).length,
      text.split(NOTIFY_AT_LANDING).length,
      text.split(NOTIFY_AT_STOP).length,
    ]).toEqual([[], 2, 2, 2, 2]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the landable check for the landing branch is removed", () => {
    expect(edited(LANDING_LANDABLE, "a check of your own.")).toEqual([NO_LANDING_LANDABLE]);
  });

  // @guard doctor/build-spec-steps
  it("names a skill with no landable step at all once, by its task step", () => {
    const text = real();
    expect(text.split(LANDING_LANDABLE).length).toBe(2);
    expect(
      problemsOf(
        text.replace(LANDING_LANDABLE, "a check of your own.").replace("`npm run factory -- landable --pr <n>`", "a check"),
      ),
    ).toEqual([
      `${SKILL} has no step that runs \`npm run factory -- landable\` before a merge, so a task's pull request could merge unchecked`,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the landable check for the landing branch comes before the report and the result page", () => {
    expect(swapped(7, 8)).toEqual([LANDING_AFTER_PAGE]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the merge into the landing branch comes before its landable check", () => {
    expect(swapped(8, 9)).toEqual([MERGE_BEFORE_CHECK]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the merge into the landing branch sits in the step of its landable check", () => {
    expect(edited("printed and end.\n9. Only when step 8 printed", "printed and end. Only when step 8 printed")).toEqual([
      MERGE_BEFORE_CHECK,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when no step merges the build's pull request into the landing branch", () => {
    expect(edited(LANDING_MERGE, "nothing, step 8 printed")).toEqual([NO_LANDING_MERGE]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the merge into the landing branch no longer says it runs only on landable: yes", () => {
    expect(edited("9. Only when step 8 printed `landable: yes`:", "9. After step 8:")).toEqual([
      `${SKILL}: the step that merges into the landing branch (\`gh pr merge\`) does not say it runs only when landable printed \`landable: yes\``,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the merge into the landing branch drops --match-head-commit", () => {
    expect(edited(LANDING_MERGE, "`gh pr merge <pr> --merge`, step 8 printed")).toEqual([
      `${SKILL}: the step that merges into the landing branch (\`gh pr merge\`) does not pass \`--match-head-commit <head_sha>\`, so a commit pushed after the landable check could land unchecked`,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when a second step merges into the landing branch", () => {
    expect(
      edited(
        "10. Run `git fetch origin`, then",
        "10. Only on `landable: yes`, `gh pr merge <n> --merge --match-head-commit <head_sha>` into the landing branch again. Run `git fetch origin`, then",
      ),
    ).toEqual([
      `${SKILL}: 2 steps run \`gh pr merge\` into the landing branch; exactly one may, so every landing is the one checked by landable`,
    ]);
  });

  // @guard doctor/build-spec-steps
  it("fails when no step after the landing tells the owner with report --notify", () => {
    expect(edited(NOTIFY_AT_LANDING, "tell the owner with the session's\n    notification tool")).toEqual([NO_NOTIFY_AT_LANDING]);
  });

  // @guard doctor/build-spec-steps
  it("fails when the stop rule no longer tells the owner with report --notify", () => {
    expect(edited(NOTIFY_AT_STOP, "tell the owner with the\n   session's notification tool")).toEqual([NO_NOTIFY_AT_STOP]);
  });

  // @guard doctor/build-spec-steps
  it("does not take the message to the owner (report --notify) for the report the result page renders", () => {
    expect(edited("`npm run factory -- report NNN --json --pull-url <its url>`", "the report")).toEqual([
      `${SKILL} has no step at the end that runs \`npm run factory -- report\``,
    ]);
  });
});

describe("doctor: every module's guards are required", () => {
  it("requires a negative test for each of the plan page's rules", () => {
    expect(allGuards()).toEqual(
      expect.arrayContaining(["present/page-complete", "present/figures-safe", "present/report-valid", "present/evidence-valid"]),
    );
  });

  it("requires a negative test for each of the build's rules and the build-spec check", () => {
    expect(allGuards()).toEqual(
      expect.arrayContaining([
        "build/plan-covered",
        "build/stop-blocks",
        "build/main-is-human",
        "build/landable",
        "doctor/build-spec-steps",
      ]),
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
