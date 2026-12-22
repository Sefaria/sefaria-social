// Acceptance tests for spec 094 (one approval lasts for the build, the build goes on, one review at the end).
// CLI only, so they load on the merge base and fail there on an assertion, not on a missing import.
import { chmodSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planHash } from "../approval.mjs";
import { contentHash } from "../lib/spec.mjs";
import { REPO, cli, commit, exists, git, humanEnv, makeRepo, read, specFiles, write } from "./helpers.mjs";

const DIR = "specs/900-fixture";
const PULL = "https://github.com/o/r/pull/7";
const task = (id, ac, file, o = {}) =>
  `- id: ${id}\n  title: Build ${id}\n  acs: [${ac}]\n  files: [${[file, file.replace(".ts", ".test.ts"), ...(o.files ?? [])].map((f) => `"${f}"`).join(", ")}]\n  depends_on: [${(o.on ?? []).join(", ")}]\n  verify: ["npm test"]\n`;
const PLAN = task("T-001", "AC-001", "app/src/one.ts") + task("T-002", "AC-002", "app/src/two.ts");

const signal = (id, body, o = {}) => ({
  kind: "comment",
  id,
  url: `${PULL}#issuecomment-${id}`,
  login: "owner-one",
  type: "User",
  via_app: null,
  body,
  created_at: "2026-01-02T10:00:00Z",
  updated_at: "2026-01-02T10:00:00Z",
  ...o,
});
/** The owner's `approve spec 900` and the workflow's record of it, at the text and plan of `commit`, as evidence. */
function evidenceAt(root, at) {
  const show = (f) => git(root, "show", `${at}:${DIR}/${f}`);
  const record = {
    v: 1,
    spec: "900",
    hash: contentHash(show("spec.md"), show("acceptance.feature")),
    by: "owner-one",
    source: "comment",
    source_id: 11,
    commit: at,
    plan_hash: planHash(show("plan.md"), show("tasks.yaml")),
  };
  const comments = [
    signal(11, "approve spec 900"),
    signal(1011, `Recorded.\n<!-- factory:spec-approval ${JSON.stringify(record)} -->`, {
      login: "github-actions[bot]",
      type: "Bot",
      via_app: "github-actions",
    }),
  ];
  return { pulls: [{ number: 7, url: PULL, author: "owner-one", comments, reviews: [] }] };
}

/** Spec 900 (two criteria, a task each) approved on its pull request, and its build branch checked out at that commit. */
function sentOff({ tasks = PLAN, risk = "normal" } = {}) {
  const root = makeRepo({ "factory/owners.json": { owners: ["owner-one"] } });
  write(root, {
    ...specFiles("900", { slug: "fixture", acs: ["AC-001", "AC-002"], tasks, risk }),
    [`${DIR}/plan.md`]: "# Plan\n\n## Risks\n\n| Risk | Answer |\n| --- | --- |\n| None | None |\n",
  });
  expect(cli(root, ["compile", "900", "--draft"]).code).toBe(0);
  const approved = commit(root, {}, "spec 900 and its plan");
  write(root, { ".factory/evidence.json": evidenceAt(root, approved) });
  git(root, "checkout", "-q", "-b", "b/900-fixture");
  return { root, approved };
}
const edit = (root, file, from, to) => {
  const text = read(root, `${DIR}/${file}`);
  expect(text).toContain(from);
  write(root, { [`${DIR}/${file}`]: text.replace(from, to) });
};
const OLD = "AC-002 WHEN a reader opens the page THE SYSTEM SHALL say hello";
const NEW = "AC-002 WHEN a reader opens the page THE SYSTEM SHALL say good morning";
/** Reword AC-002, commit it with `message` (and any other `files`), then the recompiled work order; the change's commit. */
function reword(root, message, files = {}, [from, to] = [OLD, NEW]) {
  edit(root, "spec.md", from, to);
  const change = commit(root, files, message);
  cli(root, ["compile", "900", "--draft"]);
  commit(root, {}, "compile 900\n\nSpec: 900");
  return change;
}
const RECORDED = "spec(900): say good morning\n\nSpec: 900\nSpec-Change: 900 the page greets by the time of day";
const TEST = (n) => `// @ac 900/AC-00${n}\nit("says hello ${n}", () => {\n  expect(${n}).toBe(${n});\n});\n`;
const BUILT = {
  one: { "app/src/one.ts": "export const one = 1;\n", "app/src/one.test.ts": TEST(1) },
  two: { "app/src/two.ts": "export const two = 2;\n", "app/src/two.test.ts": TEST(2) },
};
const by = (id) => `build ${id}\n\nSpec: 900\nTask: 900/${id}`;

const gate = (root, base = "main") =>
  cli(root, ["gate", "--base", base, "--approval-evidence", ".factory/evidence.json"], humanEnv({ CI: "true" }));
const next = (root) => cli(root, ["next", "900", "--evidence", ".factory/evidence.json", "--json"]);
const failures = (r) => r.stderr.split("\n").filter((l) => l.startsWith("  x "));

describe("spec 094: one approval lasts for the whole build", () => {
  // @ac 094/AC-001
  // @feature OPS-107 One approval lasts for the whole build, and every change to the spec is recorded
  it("keeps the approval when a recorded change rewords a criterion, with product code in the same pull request", () => {
    const { root } = sentOff();
    const change = reword(root, RECORDED);
    commit(root, BUILT.one, by("T-001"));
    const g = gate(root);
    expect([g.code, failures(g)]).toEqual([0, []]);
    expect(g.stdout).toContain(
      `spec 900 changed since the approval in ${change.slice(0, 7)}: the page greets by the time of day`,
    );
    expect([next(root).code, JSON.parse(next(root).stdout || "null")]).toEqual([
      0,
      { spec: "900", state: "next", tasks: ["T-002"], merged: ["T-001"] },
    ]);
    const check = cli(root, ["approval", "check", "900", "--evidence", ".factory/evidence.json"]);
    expect([check.code, check.stdout.includes("APPROVED by owner-one")]).toEqual([0, true]);
  });

  // @ac 094/AC-002
  // @feature OPS-107 One approval lasts for the whole build, and every change to the spec is recorded
  // @guard since-approval/recorded-change
  it("refuses a change with no Spec-Change trailer, naming the commit and how to record it", () => {
    const { root } = sentOff();
    const change = reword(root, "spec(900): quietly\n\nSpec: 900");
    commit(root, BUILT.one, by("T-001"));
    const g = gate(root);
    expect(g.code).toBe(1);
    expect(g.stderr).toContain(`commit ${change.slice(0, 7)} changes the spec and has no 'Spec-Change: 900 <why>' trailer`);
    expect(g.stderr).toContain('--trailer "Spec-Change: 900 <why>"');
  });

  // @ac 094/AC-002
  // @feature OPS-107 One approval lasts for the whole build, and every change to the spec is recorded
  // @guard since-approval/recorded-change
  it("refuses a recorded change that carries product code in the same commit", () => {
    const { root } = sentOff();
    const change = reword(root, `${RECORDED}\nTask: 900/T-001`, BUILT.one);
    const g = gate(root);
    expect(g.code).toBe(1);
    expect(g.stderr).toContain(
      `commit ${change.slice(0, 7)} changes the spec together with app/src/one.test.ts, app/src/one.ts; a spec change is a commit of its own`,
    );
  });

  // @ac 094/AC-002
  // @feature OPS-107 One approval lasts for the whole build, and every change to the spec is recorded
  it("accepts a plain git revert of a recorded change, among others that stay", () => {
    const { root } = sentOff();
    const first = reword(root, RECORDED);
    reword(root, "spec(900): title\n\nSpec: 900\nSpec-Change: 900 a clearer problem", {}, ["A fixture.", "A clearer fixture."]);
    git(root, "revert", "--no-edit", first);
    const check = cli(root, ["approval", "check", "900", "--evidence", ".factory/evidence.json"]);
    expect([check.code, check.stdout.includes(`reverts ${first.slice(0, 7)}`)]).toEqual([0, true]);
    expect(read(root, `${DIR}/spec.md`)).toContain(OLD);
  });

  // @ac 094/AC-003
  // @feature OPS-107 One approval lasts for the whole build, and every change to the spec is recorded
  // @guard since-approval/keeps-criteria
  // @guard since-approval/keeps-risk
  it("refuses a recorded change that removes a criterion the owner approved, or raises the risk", () => {
    const gone = sentOff().root;
    reword(gone, "spec(900): drop\n\nSpec: 900\nSpec-Change: 900 too hard", {}, [`- ${OLD}\n`, ""]);
    expect(next(gone).stdout).toContain("AC-002 was approved and is no longer in the spec");
    const risky = sentOff().root;
    reword(risky, "spec(900): risk\n\nSpec: 900\nSpec-Change: 900 needs the workflows", {}, ["risk: normal", "risk: high"]);
    expect(next(risky).stdout).toContain("risk was approved as 'normal' and is now 'high'; only an owner changes it");
  });

  // @ac 094/AC-004
  // @feature OPS-107 One approval lasts for the whole build, and every change to the spec is recorded
  // @guard gate/protected-widened
  it("refuses a protected path that only a widened file list names, and passes the one the approved plan names", () => {
    const { root } = sentOff({
      risk: "high",
      tasks: task("T-001", "AC-001, AC-002", "app/src/one.ts", { files: ["CLAUDE.md"] }),
    });
    const files = { ...BUILT.one, "CLAUDE.md": "# Rules\n" };
    commit(root, files, by("T-001"));
    const before = gate(root);
    edit(root, "tasks.yaml", '"CLAUDE.md"', '"CLAUDE.md", "REVIEW.md"');
    expect(cli(root, ["compile", "900", "--draft"]).code).toBe(0);
    commit(root, { "REVIEW.md": "# Weaker\n" }, by("T-001"));
    const after = gate(root);
    expect([before.code, after.code, failures(after)]).toEqual([
      0,
      1,
      ["  x spec 900 changes protected path(s) its approved plan does not name: REVIEW.md"],
    ]);
  });

  // @ac 094/AC-005
  // @feature OPS-107 One approval lasts for the whole build, and every change to the spec is recorded
  // @guard gate/finished-spec
  it("asks for a new approval when a pull request changes a spec whose build is already in the base", () => {
    const { root } = sentOff();
    commit(root, BUILT.one, by("T-001"));
    commit(root, BUILT.two, by("T-002"));
    git(root, "branch", "dev");
    git(root, "checkout", "-q", "-b", "later");
    reword(root, RECORDED);
    commit(root, { "app/src/two.ts": "export const two = 'morning';\n" }, by("T-002"));
    expect(failures(gate(root, "dev"))).toEqual(["  x spec 900 is already built on the base, and this PR changes it"]);
  });
});

/** A `gh` that answers `gh api <path>` from the file FAKE_GH names, as GitHub does once spec 900's pull request is merged. */
const GH = `#!/usr/bin/env node
const { readFileSync } = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "repo") process.stdout.write("o/r");
else {
  const routes = JSON.parse(readFileSync(process.env.FAKE_GH, "utf8"));
  const key = args.at(-1).replace("repos/{owner}/{repo}", "");
  const list = args.includes("--slurp");
  const answer = routes[key] ?? [];
  process.stdout.write(JSON.stringify(list ? [answer] : answer));
}
`;

describe("spec 094: an approval is found wherever its pull request went", () => {
  // @ac 094/AC-014
  // @feature OPS-107 One approval lasts for the whole build, and every change to the spec is recorded
  it("finds the approval on a spec's pull request that was merged into the landing branch", () => {
    const { root } = sentOff();
    const [pull] = JSON.parse(read(root, ".factory/evidence.json")).pulls;
    const comments = pull.comments.map((c) => ({
      id: c.id,
      html_url: c.url,
      user: { login: c.login, type: c.type },
      performed_via_github_app: c.via_app ? { slug: c.via_app } : null,
      body: c.body,
      created_at: c.created_at,
      updated_at: c.updated_at,
    }));
    write(root, {
      ".factory/bin/gh": GH,
      ".factory/bin/package.json": { type: "commonjs" },
      // Asked by commit, GitHub leaves the merged pull request out: the commit is not on the default branch.
      ".factory/routes.json": {
        "/pulls?state=all&per_page=10&head=o:s/900-fixture": [{ number: 7, state: "closed" }],
        "/pulls/7": { number: 7, html_url: PULL, user: { login: "owner-one" }, state: "closed" },
        "/issues/7/comments": comments,
      },
    });
    chmodSync(path.join(root, ".factory/bin/gh"), 0o755);
    const env = humanEnv({
      PATH: `${path.join(root, ".factory/bin")}${path.delimiter}${process.env.PATH}`,
      FAKE_GH: path.join(root, ".factory/routes.json"),
    });
    const r = cli(root, ["next", "900", "--json"], env);
    expect([r.code, JSON.parse(r.stdout || "null")?.tasks]).toEqual([0, ["T-001"]]);
  });
});

const ASIDE = ["aside", "900", "--reason", "review-limit", "--task", "T-001", "--detail", "the clock cannot be read there"];
/** T-001 set aside and recorded on the build branch. */
function setAside(root) {
  const r = cli(root, ASIDE);
  commit(root, {}, "set T-001 aside\n\nSpec: 900");
  return r;
}
/** Merge a task into the build branch as GitHub does, with its review passed on the head; the review state's entry. */
function mergeTask(root, id, files) {
  const base = git(root, "rev-parse", "HEAD").trim();
  git(root, "checkout", "-q", "-b", `t/${id}`);
  const head = commit(root, files, by(id));
  git(root, "checkout", "-q", "b/900-fixture");
  git(root, "merge", "-q", "--no-ff", "--no-edit", `t/${id}`);
  return { [`900/${id}`]: [{ at: "2026-01-03T10:00:00.000Z", base, head, result: "passed", blocking: [] }] };
}
/** `landable` for the build's pull request into dev, with CI green and main protected. */
function landing(root) {
  const facts = {
    number: 12,
    base_ref: "dev",
    head_ref: "b/900-fixture",
    head_sha: git(root, "rev-parse", "HEAD").trim(),
    result: "success",
    default_protection: { pull_request: true },
  };
  write(root, { ".factory/facts.json": facts });
  return cli(root, ["landable", "--pr", "12", "--facts", ".factory/facts.json", "--evidence", ".factory/evidence.json"]);
}
const report = (root) =>
  JSON.parse(cli(root, ["report", "900", "--evidence", ".factory/evidence.json", "--json"]).stdout || "null");

describe("spec 094: a build goes on instead of stopping", () => {
  // @ac 094/AC-006
  // @feature OPS-108 A build goes on past a task it cannot finish, and fixes the rest itself
  it("records a task set aside, hands out the tasks that do not wait on it, and is done when none is left", () => {
    const { root } = sentOff({ tasks: `${PLAN}${task("T-003", "AC-001", "app/src/three.ts", { on: ["T-001"] })}` });
    expect([setAside(root).code, exists(root, `${DIR}/aside.json`)]).toEqual([0, true]);
    const left = { aside: ["T-001"], waiting: [{ id: "T-003", on: ["T-001"] }] };
    expect(JSON.parse(next(root).stdout)).toEqual({
      spec: "900",
      state: "next",
      tasks: ["T-002"],
      merged: [],
      not_built: left,
    });
    commit(root, BUILT.two, by("T-002"));
    expect(JSON.parse(next(root).stdout)).toEqual({
      spec: "900",
      state: "done",
      tasks: [],
      merged: ["T-002"],
      not_built: left,
    });
  });

  // @ac 094/AC-007
  // @feature OPS-108 A build goes on past a task it cannot finish, and fixes the rest itself
  // @guard build/aside-is-told
  it("lets a build with a task set aside land, naming the task and the criterion that were not built", () => {
    const { root } = sentOff();
    setAside(root);
    write(root, { ".factory/review.json": mergeTask(root, "T-002", BUILT.two) });
    const r = landing(root);
    expect([r.code, r.out.split("\n")[0]]).toEqual([0, "landable: yes"]);
    expect(r.out).toContain("notice: task-set-aside: T-001 was not built (review-limit): the clock cannot be read there");
    expect(r.out).toContain("notice: criterion-not-built: 900/AC-001: ");
  });

  // @ac 094/AC-007
  // @feature OPS-108 A build goes on past a task it cannot finish, and fixes the rest itself
  // @guard build/aside-is-told
  it("does not let a build land when every task was set aside", () => {
    const { root } = sentOff({ tasks: task("T-001", "AC-001, AC-002", "app/src/one.ts") });
    setAside(root);
    const r = landing(root);
    expect([r.code, r.out.includes("x nothing was built: every task is set aside, or waits on one that is")]).toEqual([1, true]);
  });

  // @ac 094/AC-009
  // @feature OPS-108 A build goes on past a task it cannot finish, and fixes the rest itself
  // @guard doctor/build-goes-on
  it("fails doctor when a build skill loses an instruction that keeps a build going or honest, and passes them as they are", () => {
    const [SPEC, TASK] = ["build-spec", "build-task"].map((n) => `.claude/skills/${n}/SKILL.md`);
    const run = (file, text) => cli(makeRepo({ [file]: text }), ["doctor", "--skip-tests"]).out.split("\n");
    for (const file of [SPEC, TASK]) expect(run(file, read(REPO, file))).toContain("  ok build-goes-on");
    for (const [file, words, named] of [
      [SPEC, "Never weaken a test to pass", "never weaken a test to pass"],
      [TASK, "Never weaken a test to pass", "never weaken a test to pass"],
      [TASK, "Never remove a criterion", "never remove a criterion"],
      [SPEC, "Spec-Change: NNN <", "record a spec change"],
      [SPEC, "factory -- compile NNN --draft", "add a file the task needs"],
      [SPEC, "factory -- aside", "how to set a task aside"],
      [SPEC, "`cannot-build`", "does not name the reason `cannot-build`"],
    ]) {
      const lost = run(file, read(REPO, file).replaceAll(words, "(gone)")).filter((l) => l.startsWith("  x [build-goes-on]"));
      expect([words, lost.length, lost[0]?.includes(named)]).toEqual([words, 1, true]);
    }
  });
});

const GRILL = ".claude/skills/grill-architecture/SKILL.md";
describe("spec 094: the questions come first", () => {
  /** Doctor's lines about the grilling skill, on a repository that holds `text` as that skill. */
  const grill = (text) =>
    cli(makeRepo(text === null ? {} : { [GRILL]: text }), ["doctor", "--skip-tests"])
      .out.split("\n")
      .filter((l) => /^ {2}(ok |x \[)grill-steps\b/.test(l));

  // @ac 094/AC-010
  // @feature OPS-109 An architecture document is questioned first, and approved once
  // @guard doctor/grill-steps
  it("passes the real skill, and fails one that writes the specs before it asks, or that is missing", () => {
    const skill = exists(REPO, GRILL) ? read(REPO, GRILL) : "";
    expect(grill(skill)).toEqual(["  ok grill-steps"]);
    const late = skill
      .replace(/^2\. Question the owner/m, "2. Write each spec with the `shape-spec` skill.\n3. Question the owner")
      .replace(/^4\. Write each spec with the `shape-spec` skill/m, "4. Go on");
    expect(grill(late)).toEqual([
      `  x [grill-steps] ${GRILL}: the step that writes the specs (\`shape-spec\`) must come after the step that questions the owner`,
    ]);
    expect(grill(null)[0]).toContain(`${GRILL} is missing`);
  });

  /** What `approval record` answers to the comment `body` on a pull request that holds specs 111 and 112. */
  function comment(body) {
    const root = makeRepo({ "factory/owners.json": { owners: ["owner-one"] } });
    commit(root, { ...specFiles("111", { slug: "one" }), ...specFiles("112", { slug: "two", features: ["HOST-002"] }) });
    write(root, { ".factory/signal.json": signal(5, body) });
    return cli(root, ["approval", "record", "--signal", ".factory/signal.json", "--pull-author", "owner-one", "--base", "main"]);
  }

  // @ac 094/AC-011
  // @feature OPS-109 An architecture document is questioned first, and approved once
  it("records an approval of each spec one comment names", () => {
    for (const body of ["approve spec 111 112", "approve specs 111, 112"]) {
      const r = comment(body);
      const named = [...r.out.matchAll(/Recorded: spec (\d{3}) approved by @owner-one/g)].map((m) => m[1]);
      expect([body, r.code, named]).toEqual([body, 0, ["111", "112"]]);
    }
  });

  // @ac 094/AC-011
  // @feature OPS-109 An architecture document is questioned first, and approved once
  it("records none when one of the named specs is not in the pull request", () => {
    const r = comment("approve spec 111 113");
    expect([r.code, r.out.includes("Recorded:"), r.out.includes("this pull request does not contain spec 113")]).toEqual([
      1,
      false,
      true,
    ]);
  });
});

describe("spec 094: one review at the end", () => {
  /** A build with a recorded change, T-001 set aside, and T-002 merged after cutting a line of a test main has. */
  function finished() {
    const { root } = sentOff({ tasks: PLAN.replace('"app/src/two.test.ts"', '"app/src/two.test.ts", "app/src/old.test.ts"') });
    git(root, "update-ref", "refs/remotes/origin/main", "main");
    const change = reword(root, RECORDED);
    setAside(root);
    commit(root, { "app/src/old.test.ts": "a();\nb();\n" }, "test: an older test\n\nSpec: 900");
    git(root, "update-ref", "refs/remotes/origin/main", "HEAD~3");
    write(root, {
      ".factory/review.json": mergeTask(root, "T-002", { ...BUILT.two, "app/src/old.test.ts": "a();\n" }),
      [`${DIR}/page.json`]: { url: "https://claude.ai/artifact/fixture", slug: "fixture" },
    });
    commit(root, {}, "page");
    return { root, change };
  }

  // @ac 094/AC-012
  // @feature OPS-110 One review at the end lists everything that differs from what was approved
  it("lists the spec change with its text before and after, the task and criterion not built, and the test that lost lines", () => {
    const { root, change } = finished();
    const r = report(root);
    const say = (id) => `WHEN a reader opens the page THE SYSTEM SHALL say ${id}`;
    expect(r?.differences).toEqual([
      {
        kind: "spec-changed",
        detail: `AC-002 was "${say("hello")}", is now "${say("good morning")}". Why: the page greets by the time of day. Undo it with git revert ${change.slice(0, 7)}, then compile 900 --draft`,
      },
      { kind: "task-set-aside", detail: "T-001 was not built (review-limit): the clock cannot be read there" },
      { kind: "criterion-not-built", detail: `900/AC-001: ${say("hello")}` },
      { kind: "test-changed", detail: "app/src/old.test.ts: 1 line(s) removed or changed by T-002" },
    ]);
    write(root, { ".factory/report.json": r });
    const p = cli(root, ["present", "900", "--result", "--report", ".factory/report.json"]);
    const html = p.code === 0 ? read(root, ".factory/pages/900/index.html") : p.out;
    for (const d of r.differences) expect(html).toContain(`<b>${d.kind}</b>`);
    expect(html).toContain("<b>T-001</b> set-aside");
  });

  // @ac 094/AC-013
  // @feature OPS-110 One review at the end lists everything that differs from what was approved
  it("lists the same for each spec when a person asks what a promotion would carry", () => {
    const { root, change } = finished();
    const home = git(root, "rev-list", "--grep", "an older test", "HEAD").trim();
    // main has the older test, so cutting it is a change to a test of main; the spec's change is older and stays on dev.
    git(root, "checkout", "-q", "main");
    commit(root, { "app/src/old.test.ts": git(root, "show", `${home}:app/src/old.test.ts`) }, "test: an older test");
    git(root, "checkout", "-q", "-b", "dev", "b/900-fixture");
    git(root, "merge", "-q", "--no-edit", "-s", "ours", "main");
    git(root, "update-ref", "refs/remotes/origin/main", "main");
    git(root, "update-ref", "refs/remotes/origin/dev", "dev");
    write(root, {
      ".factory/facts.json": { branch: "dev", head_sha: git(root, "rev-parse", "dev").trim(), result: "success" },
    });
    const r = cli(root, ["promotion", "--facts", ".factory/facts.json"]);
    expect(r.stdout.split("\n").slice(0, 6)).toEqual([
      "promotion: ready (dev to main)",
      "  spec 900: T-002",
      `    changed since the approval (${change.slice(0, 7)}): the page greets by the time of day`,
      "    not built: T-001 (review-limit): the clock cannot be read there",
      "    result page: https://claude.ai/artifact/fixture",
      "  test of main changed: app/src/old.test.ts: 1 line(s) removed or changed",
    ]);
  });
});
