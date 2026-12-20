// Acceptance tests for spec 092 (a finished build is merged into dev; a person promotes dev to main).
// CLI only, so they load on the merge base and fail there on an assertion, not on a missing import.
import { describe, expect, it } from "vitest";
import { REPO, cli, commit, git, makeRepo, read, specFiles, write } from "./helpers.mjs";

const BUILD_SPEC = ".claude/skills/build-spec/SKILL.md";
/**
 * Doctor's build-spec-steps lines, and its exit code, on a fixture whose orchestrating skill is the real one with every
 * `from` replaced by `to` (on a skill without that text, the real skill unchanged).
 */
function buildSpecLines(from, to) {
  const skill = read(REPO, BUILD_SPEC).replace(/\r\n/g, "\n").replaceAll(from, to);
  const r = cli(makeRepo({ [BUILD_SPEC]: skill }), ["doctor", "--skip-tests"]);
  return { code: r.code, lines: r.out.split("\n").filter((l) => /^ {2}(ok |x \[)build-spec-steps\b/.test(l)) };
}
const LANDING_CHECK =
  "`npm run factory -- landable --pr <pr>` (with each\n   `--review-root` step 4 used) for the build's pull request into the landing branch.";

describe("spec 092: doctor checks that the orchestrating skill lands the build and tells the owner", () => {
  // @ac 092/AC-005
  // @feature OPS-102 After approval the build runs task by task to one pull request for main
  it("passes the real skill, whose landable check for the build's pull request into the landing branch follows the result page", () => {
    const skill = read(REPO, BUILD_SPEC).replace(/\r\n/g, "\n");
    expect([buildSpecLines("", "").lines, skill.split(LANDING_CHECK).length]).toEqual([["  ok build-spec-steps"], 2]);
  });

  // @ac 092/AC-005
  // @feature OPS-102 After approval the build runs task by task to one pull request for main
  it("fails doctor and names the missing step when the landable check for the landing branch is removed", () => {
    expect(buildSpecLines(LANDING_CHECK, "a check of your own.")).toEqual({
      code: 1,
      lines: [
        `  x [build-spec-steps] ${BUILD_SPEC} has no step that runs \`npm run factory -- landable\` for the build's pull request into the landing branch, so a build could land unchecked`,
      ],
    });
  });

  // @ac 092/AC-005
  // @feature OPS-102 After approval the build runs task by task to one pull request for main
  it("fails doctor when the merge into the landing branch is not in a step after its landable check", () => {
    expect(buildSpecLines("printed and end.\n9. Only when step 8 printed", "printed and end. Only when step 8 printed")).toEqual({
      code: 1,
      lines: [
        `  x [build-spec-steps] ${BUILD_SPEC}: the merge into the landing branch (\`gh pr merge\`) must come in a step after the landable check for the landing branch`,
      ],
    });
  });

  // @ac 092/AC-005
  // @feature OPS-102 After approval the build runs task by task to one pull request for main
  it("fails doctor and names the missing step when the stop rule does not send the owner report --notify", () => {
    const atStop =
      "send the owner the lines of `npm run factory -- report NNN --notify` with the\n   session's notification tool";
    expect(buildSpecLines(atStop, "tell the owner with the\n   session's notification tool")).toEqual({
      code: 1,
      lines: [
        `  x [build-spec-steps] ${BUILD_SPEC}: the stop rule (\`factory -- stop\`) does not send the owner the lines of \`npm run factory -- report NNN --notify\``,
      ],
    });
  });

  // @ac 092/AC-005
  // @feature OPS-102 After approval the build runs task by task to one pull request for main
  it("fails doctor and names the missing step when nothing sends the owner report --notify after the landing", () => {
    const atLanding =
      "send the owner the lines of `npm run factory -- report NNN --notify` with the session's\n    notification tool";
    expect(buildSpecLines(atLanding, "tell the owner with the session's\n    notification tool")).toEqual({
      code: 1,
      lines: [
        `  x [build-spec-steps] ${BUILD_SPEC} has no step after the merge into the landing branch that sends the owner the lines of \`npm run factory -- report NNN --notify\``,
      ],
    });
  });
});

const PAGE_URL = "https://claude.ai/artifact/fixture-result-page";
/**
 * Spec 123 on its build branch b/123-fixture-notify, with its result page's address in page.json, and `dev` as origin has
 * it. `landed`: origin's dev holds the build branch's tip. `stop`: a stop recorded in the spec's folder.
 */
function notifyBuild({ landed = false, stop = null } = {}) {
  const dir = "specs/123-fixture-notify";
  const root = makeRepo({
    ...specFiles("123", { slug: "fixture-notify", title: "Notify fixture" }),
    [`${dir}/page.json`]: { url: PAGE_URL, slug: "fixture-result-page" },
  });
  git(root, "update-ref", "refs/remotes/origin/dev", "main");
  git(root, "checkout", "-q", "-b", "b/123-fixture-notify");
  commit(root, { "app/src/hello.ts": "export const hello = 1;\n" }, "build T-001\n\nSpec: 123\nTask: 123/T-001");
  if (landed) git(root, "update-ref", "refs/remotes/origin/dev", "HEAD");
  if (stop) write(root, { [`${dir}/stop.json`]: stop });
  const r = cli(root, ["report", "123", "--notify"]);
  return { code: r.code, lines: r.stdout.split("\n").filter(Boolean), stderr: r.stderr };
}

describe("spec 092: the message to the owner when a build lands or stops", () => {
  // @ac 092/AC-006
  // @feature OPS-102 After approval the build runs task by task to one pull request for main
  it("prints three plain lines for a landed build: the spec, 'landed on dev' and the result page's address", () => {
    expect(notifyBuild({ landed: true })).toEqual({
      code: 0,
      lines: ["spec 123: Notify fixture", "landed on dev", `result page: ${PAGE_URL}`],
      stderr: "",
    });
  });

  // @ac 092/AC-006
  // @feature OPS-102 After approval the build runs task by task to one pull request for main
  it("prints three plain lines for a stopped build: the spec, the stop with its reason and task, and the address", () => {
    const stop = { spec: "123", reason: "ci-red", task: "T-001", detail: "red twice", at: "2026-01-04T10:00:00.000Z" };
    expect(notifyBuild({ stop })).toEqual({
      code: 0,
      lines: ["spec 123: Notify fixture", "stopped: ci-red at T-001", `result page: ${PAGE_URL}`],
      stderr: "",
    });
  });
});

/**
 * A repository whose origin/main is at the base and whose origin/dev holds the commits `onDev` (each a message with
 * trailers), with CI's `result` on dev's head as `result`. `mainAhead`: main gets a commit dev does not contain.
 */
function promotionOf({ onDev, result = "success", mainAhead = false }) {
  const root = makeRepo();
  git(root, "checkout", "-q", "-b", "dev", "main");
  onDev.forEach((message, k) => commit(root, { [`app/src/dev${k}.ts`]: `export const dev${k} = ${k};\n` }, message));
  if (mainAhead) {
    git(root, "checkout", "-q", "main");
    commit(root, { "app/src/hotfix.ts": "export const hotfix = 1;\n" }, "fix: on main only");
  }
  git(root, "update-ref", "refs/remotes/origin/main", "main");
  git(root, "update-ref", "refs/remotes/origin/dev", "dev");
  const head = git(root, "rev-parse", "dev").trim();
  const main = git(root, "rev-parse", "main").trim();
  write(root, { ".factory/facts.json": { branch: "dev", head_sha: head, result } });
  const r = cli(root, ["promotion", "--facts", ".factory/facts.json"]);
  return { code: r.code, lines: r.out.split("\n").filter(Boolean), head, main };
}

describe("spec 092: factory promotion says what dev would carry to main", () => {
  // @ac 092/AC-007
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("prints specs 123 and 124 with their tasks and exits zero when result passed and dev contains main", () => {
    const r = promotionOf({
      onDev: ["build 123 T-001\n\nSpec: 123\nTask: 123/T-001", "build 124 T-001\n\nSpec: 124\nTask: T-001"],
    });
    expect([r.code, r.lines.filter((l) => l.startsWith("promotion") || l.startsWith("  spec "))]).toEqual([
      0,
      ["promotion: ready (dev to main)", "  spec 123: T-001", "  spec 124: T-001"],
    ]);
  });

  // @ac 092/AC-007
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("says main has a commit dev does not contain, with what to do, and exits non-zero", () => {
    const r = promotionOf({ onDev: ["build 123 T-001\n\nSpec: 123\nTask: 123/T-001"], mainAhead: true });
    expect([r.code, r.lines[0], r.lines.filter((l) => l.startsWith("  x "))]).toEqual([
      1,
      "promotion: not ready (dev to main)",
      [
        `  x dev does not contain main's head ${r.main.slice(0, 7)}: merge main into dev (the build skill does it at the start of the next build), then run promotion again`,
      ],
    ]);
  });

  // @ac 092/AC-007
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("says result did not pass on dev's head and exits non-zero", () => {
    const r = promotionOf({ onDev: ["build 123 T-001\n\nSpec: 123\nTask: 123/T-001"], result: "failure" });
    expect([r.code, r.lines.filter((l) => l.startsWith("  x "))]).toEqual([
      1,
      [
        `  x result did not pass on dev's head ${r.head.slice(0, 7)} ('failure'): fix dev until CI's result passes on its head, then run promotion again`,
      ],
    ]);
  });
});

/** Specs 123 and 124, approved and compiled on the pull request's branch, each with a T-001 that owns one file. */
function twoSpecs() {
  const root = makeRepo();
  for (const [id, file] of [
    ["123", "app/src/a.ts"],
    ["124", "app/src/b.ts"],
  ]) {
    const tasks = `- id: T-001\n  title: Build ${id}\n  acs: [AC-001]\n  files: ["${file}"]\n  depends_on: []\n  verify: ["npm test"]\n`;
    write(root, specFiles(id, { slug: `fixture-${id}`, features: [`HOST-${id}`], tasks }));
    expect(cli(root, ["approve", id, "--by", "owner@example.org"]).code).toBe(0);
    expect(cli(root, ["compile", id]).code).toBe(0);
  }
  return root;
}
const BOTH_FILES = { "app/src/a.ts": "export const a = 1;\n", "app/src/b.ts": "export const b = 1;\n" };

describe("spec 092: a task trailer names its spec", () => {
  // @ac 092/AC-008
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("passes a pull request naming 123/T-001 and 124/T-001, and says which task covers how many changed files", () => {
    const root = twoSpecs();
    commit(root, BOTH_FILES, "feat: both\n\nSpec: 123\nSpec: 124\nTask: 123/T-001\nTask: 124/T-001");
    const r = cli(root, ["gate", "--base", "main"]);
    // Passing is not new (the gate read NNN/T-xxx before); the coverage line, task by task, is.
    expect([r.code, r.stdout.split("\n").filter((l) => l.includes("covers"))]).toEqual([
      0,
      ["  notice: named tasks: 123/T-001 covers 1 changed file(s); 124/T-001 covers 1 changed file(s)"],
    ]);
  });

  // @ac 092/AC-008
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("fails 'Task: T-001' when both named specs have it, and the fix spells the trailer for each spec", () => {
    const root = twoSpecs();
    commit(root, BOTH_FILES, "feat: both\n\nSpec: 123\nSpec: 124\nTask: T-001");
    const r = cli(root, ["gate", "--base", "main"]);
    // Failing is not new; naming each qualified trailer in the fix is.
    expect([r.code, r.stderr.split("\n").filter((l) => l.includes("Write it as"))]).toEqual([
      1,
      ["    fix: Write it as Task: 123/T-001 or Task: 124/T-001, the spec whose task it is."],
    ]);
  });

  // @ac 092/AC-009
  // @feature OPS-104 A person promotes dev to main, and a pull request may carry several specs
  it("fails doctor and names the rule when the build skill's commit rule writes 'Task: T-xxx' without the spec number", () => {
    const skill = read(REPO, ".claude/skills/build-task/SKILL.md").replaceAll("Task: NNN/T-xxx", "Task: T-xxx");
    const root = makeRepo({ ".claude/skills/build-task/SKILL.md": skill });
    const r = cli(root, ["doctor", "--skip-tests"]);
    expect([r.code, r.out.split("\n").filter((l) => /^ {2}(ok |x \[)qualified-trailer\b/.test(l))]).toEqual([
      1,
      [
        "  x [qualified-trailer] .claude/skills/build-task/SKILL.md writes the task trailer without its spec number ('Task: T-xxx'); write it as --trailer \"Task: NNN/T-xxx\"",
      ],
    ]);
  });
});

const BRANCHES = "factory/branches.json";
const CI = ".github/workflows/ci.yml";

/** A ci.yml that runs on pull requests and on pushes to `branches`. */
const ciPushingTo = (branches) =>
  [
    "name: ci",
    "on:",
    "  pull_request:",
    "  push:",
    `    branches: [${branches.join(", ")}]`,
    "permissions:",
    "  contents: read",
    "jobs:",
    "  result:",
    "    name: result",
    "    runs-on: ubuntu-latest",
    "    timeout-minutes: 5",
    "    steps:",
    "      - run: echo ok",
    "",
  ].join("\n");

/** Doctor's lines for the landing-branch check, and its exit code, on a fixture with the given files. */
function landingLines(files) {
  const root = makeRepo(files);
  const r = cli(root, ["doctor", "--skip-tests"]);
  return { code: r.code, lines: r.out.split("\n").filter((l) => /^ {2}(ok |x \[)landing-branch\b/.test(l)) };
}

/** `landable` on a pull request into `base`, in a fixture whose branches file is `branches`. Refusal happens before git. */
function landableInto(base, branches) {
  const root = makeRepo({ [BRANCHES]: branches });
  const facts = { number: 7, base_ref: base, head_ref: "b/900-fixture", head_sha: "a".repeat(40), result: "success" };
  write(root, { ".factory/facts.json": facts });
  const r = cli(root, ["landable", "--pr", "7", "--facts", ".factory/facts.json"]);
  return { code: r.code, lines: r.out.trim().split("\n") };
}

// @feature OPS-103 A finished build is merged into dev when factory landable says yes
const DIR = "specs/900-fixture";
/** Spec 900's plan: T-001 owns one.ts and its test, T-002 owns two.ts. */
const TASKS = [
  "- id: T-001",
  "  title: Build the first part",
  "  acs: [AC-001, AC-002]",
  '  files: ["app/src/one.ts", "app/src/one.test.ts"]',
  "  depends_on: []",
  '  verify: ["npm test"]',
  "- id: T-002",
  "  title: Build the second part",
  "  acs: [AC-003]",
  '  files: ["app/src/two.ts"]',
  "  depends_on: [T-001]",
  '  verify: ["npm test"]',
  "",
].join("\n");
const OWNER_COMMENT = {
  kind: "comment",
  id: 4101,
  url: "https://github.com/fixture/repo/pull/7#issuecomment-4101",
  login: "owner-one",
  type: "User",
  via_app: null,
  body: "approve spec 900",
  created_at: "2026-01-02T10:00:00Z",
  updated_at: "2026-01-02T10:00:00Z",
};
/** The approval evidence: the owner's comment and the recorder's reply holding `recorded` (approval record's output). */
const evidenceOf = (recorded) => ({
  pulls: [
    {
      number: 7,
      url: "https://github.com/fixture/repo/pull/7",
      author: "owner-one",
      reviews: [],
      comments: [
        OWNER_COMMENT,
        {
          ...OWNER_COMMENT,
          id: 4999,
          url: "https://github.com/fixture/repo/pull/7#issuecomment-4999",
          login: "github-actions[bot]",
          type: "Bot",
          via_app: "github-actions",
          body: recorded.trim(),
        },
      ],
    },
  ],
});
/** Tests tagged for the criteria `acs` of spec 900. */
const tagged = (acs) => acs.map((ac) => ["// @ac", `900/${ac}`].join(" ") + `\nit("${ac}", () => {});\n`).join("") + "\n";
/** Spec 900 with its plan, approved by an owner at HEAD (the record covers the plan), on its build branch cut from there. */
function approvedBuild() {
  const root = makeRepo({
    ...specFiles("900", { slug: "fixture", acs: ["AC-001", "AC-002", "AC-003"], tasks: TASKS }),
    [`${DIR}/plan.md`]: "# Plan: spec 900\n",
    "factory/owners.json": { owners: ["owner-one"] },
  });
  write(root, { ".factory/signal.json": OWNER_COMMENT });
  const recorded = cli(root, [
    "approval",
    "record",
    "--signal",
    ".factory/signal.json",
    "--pull-author",
    "owner-one",
    "--head",
    "HEAD",
  ]);
  write(root, { ".factory/evidence.json": evidenceOf(recorded.stdout) });
  git(root, "checkout", "-q", "-b", "b/900-fixture");
  return root;
}
/** A merge of task `id` into the build branch that changes `files`: the review of base..head that 088 records. */
function mergeTask(root, id, files) {
  const base = git(root, "rev-parse", "HEAD").trim();
  commit(root, files, `build ${id}`);
  git(root, "commit", "-q", "--amend", "--no-edit", "--trailer", "Spec: 900", "--trailer", `Task: ${id}`);
  return { at: "2026-01-03T10:00:00.000Z", base, head: git(root, "rev-parse", "HEAD").trim(), result: "passed", blocking: [] };
}
/**
 * A build of spec 900 whose pull request into dev is ready, with `fault` applied: { root, facts }. `fault` may name
 * `files` for T-002's merge, `skip` T-002's merge, a `review` for T-002, `tests` (the criteria tagged), or `drop` T-002 from
 * the plan in a later commit.
 */
function readyBuild(fault = {}) {
  const root = approvedBuild();
  const one = mergeTask(root, "T-001", {
    "app/src/one.ts": "export const one = 1;\n",
    "app/src/one.test.ts": tagged(fault.tests ?? ["AC-001", "AC-002", "AC-003"]),
  });
  const two = fault.skip ? null : mergeTask(root, "T-002", fault.files ?? { "app/src/two.ts": "export const two = 2;\n" });
  if (fault.drop) commit(root, { [`${DIR}/tasks.yaml`]: TASKS.split("- id: T-002")[0] }, "drop T-002");
  const reviews = { "900/T-001": [one], ...(two ? { "900/T-002": [{ ...two, ...(fault.review ?? {}) }] } : {}) };
  write(root, { ".factory/review.json": reviews });
  const facts = {
    number: 20,
    base_ref: "dev",
    head_ref: "b/900-fixture",
    head_sha: git(root, "rev-parse", "HEAD").trim(),
    result: "success",
    default_protection: { pull_request: true },
  };
  return { root, facts };
}
/** `landable --pr 20` on the build's pull request into dev, with `facts` over the ready ones: its exit code and lines. */
function landOf({ root, facts }, over = {}) {
  write(root, { ".factory/facts.json": { ...facts, ...over } });
  const r = cli(root, ["landable", "--pr", "20", "--facts", ".factory/facts.json", "--evidence", ".factory/evidence.json"]);
  return { code: r.code, lines: r.out.trim().split("\n") };
}
/** The reasons a no prints, each up to its first colon: the scenario outline's reason. */
const whyNot = (r) => r.lines.filter((l) => l.startsWith("  x ")).map((l) => l.slice(4).split(":")[0]);

describe("spec 092: a finished build's pull request into dev may land", () => {
  // @ac 092/AC-002
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers yes for a finished build, prints the head commit to pin the merge to, and says who merges is not checked", () => {
    const b = readyBuild();
    const r = landOf(b);
    expect([
      r.code,
      r.lines[0],
      r.lines.filter((l) => l.startsWith("  x ")),
      r.lines.includes(`  head_sha: ${b.facts.head_sha}`),
    ]).toEqual([0, "landable: yes", [], true]);
    expect(r.lines.filter((l) => l.includes("not checked here"))).toEqual([
      "  note: who may merge to main is the owner's ruleset; it is not checked here",
    ]);
  });

  // @ac 092/AC-002
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers no and prints 'task not merged' when one task is not merged into the build branch", () => {
    const r = landOf(readyBuild({ skip: true }));
    expect([r.code, r.lines[0], whyNot(r)]).toEqual([1, "landable: no", ["task not merged"]]);
  });

  // @ac 092/AC-002
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers no and prints 'stopped' when a stop is recorded", () => {
    const b = readyBuild();
    write(b.root, {
      [`${DIR}/stop.json`]: { spec: "900", reason: "ci-red", task: "T-002", detail: "red twice", at: "2026-01-04T10:00:00.000Z" },
    });
    const r = landOf(b);
    expect([r.code, whyNot(r)]).toEqual([1, ["stopped"]]);
  });

  // @ac 092/AC-002
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers no and prints 'result did not pass' when result failed on the head commit", () => {
    const r = landOf(readyBuild(), { result: "failure" });
    expect([r.code, whyNot(r)]).toEqual([1, ["result did not pass"]]);
  });

  // @ac 092/AC-002
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers no and prints 'file outside every task' when a changed file is named by no task", () => {
    const files = { "app/src/two.ts": "export const two = 2;\n", "app/src/stray.ts": "export const stray = 1;\n" };
    const r = landOf(readyBuild({ files }));
    expect([r.code, whyNot(r), r.lines.some((l) => l.includes("app/src/stray.ts"))]).toEqual([
      1,
      ["file outside every task"],
      true,
    ]);
  });

  // @ac 092/AC-002
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers no and prints 'criterion without a test' when a criterion has no tagged test", () => {
    const r = landOf(readyBuild({ tests: ["AC-001", "AC-002"] }));
    expect([r.code, whyNot(r)]).toEqual([1, ["criterion without a test"]]);
  });

  // @ac 092/AC-002
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers no and prints 'review finding open' when a HIGH review finding is open", () => {
    const r = landOf(readyBuild({ review: { result: "blocking", blocking: ["[HIGH] a token is logged"] } }));
    expect([r.code, whyNot(r), r.lines.some((l) => l.includes("[HIGH] a token is logged"))]).toEqual([
      1,
      ["review finding open"],
      true,
    ]);
  });

  // @ac 092/AC-002
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers no and prints 'task dropped' when a task of the approved plan was dropped, the changed plan only a notice", () => {
    const r = landOf(readyBuild({ skip: true, drop: true }));
    expect([r.code, whyNot(r), r.lines.filter((l) => l.startsWith("  notice: ")).map((l) => l.split(":")[1])]).toEqual([
      1,
      ["task dropped"],
      [" plan-changed"],
    ]);
  });
});

describe("spec 092: no landing while the default branch does not require a pull request", () => {
  // @ac 092/AC-003
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("answers no and names the missing setting when main has no pull request rule, or its rules were not read", () => {
    const b = readyBuild();
    const off = landOf(b, { default_protection: { pull_request: false } });
    const unread = landOf(b, { default_protection: null });
    write(b.root, { ".factory/facts.json": { ...b.facts, default_protection: undefined } });
    const absent = cli(b.root, [
      "landable",
      "--pr",
      "20",
      "--facts",
      ".factory/facts.json",
      "--evidence",
      ".factory/evidence.json",
    ]);
    const missing =
      "  x main does not require a pull request: add a rule that requires a pull request before merging to main (a ruleset or branch protection; docs/runbooks/setup-checklist.md)";
    const unknown =
      "  x main is not known to require a pull request (its rules were not read): add a rule that requires a pull request before merging to main (a ruleset or branch protection; docs/runbooks/setup-checklist.md)";
    expect([
      [off.code, off.lines.filter((l) => l.startsWith("  x "))],
      [unread.code, unread.lines.filter((l) => l.startsWith("  x "))],
      [
        absent.code,
        absent.out
          .trim()
          .split("\n")
          .filter((l) => l.startsWith("  x ")),
      ],
    ]).toEqual([
      [1, [missing]],
      [1, [unknown]],
      [1, [unknown]],
    ]);
  });
});

describe("spec 092: nothing lands on main through the factory", () => {
  // @ac 092/AC-004
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("refuses a pull request from dev into main with a green result, naming the head, before reading anything else", () => {
    const root = makeRepo();
    const facts = { number: 30, base_ref: "main", head_ref: "dev", head_sha: "d".repeat(40), result: "success" };
    write(root, { ".factory/facts.json": { ...facts, default_protection: { pull_request: true } } });
    const r = cli(root, ["landable", "--pr", "30", "--facts", ".factory/facts.json"]);
    expect([
      r.code,
      r.out
        .trim()
        .split("\n")
        .filter((l) => l.startsWith("  x ")),
    ]).toEqual([
      1,
      [
        "  x the base is main: a human merges to main, never the agent, whatever the head ('dev'); open the pull request and stop",
      ],
    ]);
  });
});

describe("spec 092: the branch names come from one file", () => {
  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("refuses a pull request into the default branch the file names, and names that branch", () => {
    const r = landableInto("trunk", { default: "trunk", landing: "dev" });
    expect([r.code, r.lines[0], r.lines.at(-1)]).toEqual([
      1,
      "landable: no (refused)",
      "  x the base is trunk: a human merges to trunk, never the agent, whatever the head ('b/900-fixture'); open the pull request and stop",
    ]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("does not treat main as the default branch when the file names another", () => {
    const r = landableInto("main", { default: "trunk", landing: "dev" });
    expect([r.code, r.lines[0]]).toEqual([1, "landable: no"]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("stops a command with the file's name when the file is malformed", () => {
    const r = landableInto("main", { default: "main" });
    expect([r.code, r.lines.slice(0, 2)]).toEqual([
      1,
      ["landable: FAIL", `  x ${BRANCHES} is malformed: (top level) must have required property 'landing'`],
    ]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("gate's default base is origin/ and the default branch the file names", () => {
    const root = makeRepo({ [BRANCHES]: { default: "trunk", landing: "dev" } });
    const r = cli(root, ["gate"]);
    expect([r.code, r.out.includes("git ref 'origin/trunk' does not exist")]).toEqual([1, true]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("prove-red's default base is origin/ and the default branch the file names", () => {
    const root = makeRepo({ [BRANCHES]: { default: "trunk", landing: "dev" } });
    const r = cli(root, ["prove-red"]);
    expect([r.code, r.out.includes("origin/trunk")]).toEqual([1, true]);
  });
});

describe("spec 092: doctor checks the branches file and that CI runs on the landing branch", () => {
  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("passes doctor on this repository, with the landing-branch check among the checks that pass", () => {
    const r = cli(REPO, ["doctor", "--skip-tests"]);
    expect([r.code, r.stderr, r.stdout.includes("  ok landing-branch\n")]).toEqual([0, "", true]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("passes the check when the file is well formed and CI runs on pushes to both branches", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "dev" }, [CI]: ciPushingTo(["main", "dev"]) });
    expect(r.lines).toEqual(["  ok landing-branch"]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("fails doctor and names the landing branch and ci.yml when CI runs on pushes to main only", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "dev" }, [CI]: ciPushingTo(["main"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${CI} does not run on pushes to the landing branch 'dev' (on.push.branches: main)`],
    ]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("fails doctor and names the file when it has no landing entry", () => {
    const r = landingLines({ [BRANCHES]: { default: "main" }, [CI]: ciPushingTo(["main", "dev"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${BRANCHES} is malformed: (top level) must have required property 'landing'`],
    ]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("fails doctor and names the file when it is missing", () => {
    const r = landingLines({ [CI]: ciPushingTo(["main", "dev"]) });
    expect([r.code, r.lines]).toEqual([1, [`  x [landing-branch] ${BRANCHES} is missing`]]);
  });

  // @ac 092/AC-001
  // @feature OPS-103 A finished build is merged into dev when factory landable says yes
  it("fails doctor when the file names one branch as both the default and the landing branch", () => {
    const r = landingLines({ [BRANCHES]: { default: "main", landing: "main" }, [CI]: ciPushingTo(["main"]) });
    expect([r.code, r.lines]).toEqual([
      1,
      [`  x [landing-branch] ${BRANCHES} is malformed: the default and the landing branch are both 'main'; they must differ`],
    ]);
  });
});
