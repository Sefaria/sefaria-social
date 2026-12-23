// Acceptance tests for spec 091 (the owner approves one plan page, the build runs to the end, one pull request to main).
// CLI only, so they load on the merge base and fail there on an assertion. Spec 900 is an invented fixture.
// @feature OPS-100 A plan page and a result page for every spec, rendered from its files
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { symlinkSync } from "node:fs";
import path from "node:path";
import { REPO, cli, commit, exists, git, makeRepo, read, specFiles, write } from "./helpers.mjs";
import { formatRecord } from "../approval.mjs";
import { contentHash } from "../lib/spec.mjs";

const DIR = "specs/900-fixture";
const PAGE = ".factory/pages/900/index.html";
const TITLE = "A page with <b>x</b> in its title";

const TASKS = [
  "- id: T-001",
  "  title: Render the first part",
  "  acs: [AC-001, AC-002]",
  '  files: ["app/src/one.ts", "app/src/one.test.ts"]',
  "  depends_on: []",
  '  verify: ["npm test"]',
  "- id: T-002",
  "  title: Render the second part",
  "  acs: [AC-003]",
  '  files: ["app/src/two.ts"]',
  "  depends_on: [T-001]",
  '  verify: ["npm test"]',
  "",
].join("\n");

const PLAN = [
  "# Plan: spec 900",
  "",
  "## Approach",
  "",
  "Two tasks.",
  "",
  "## Test strategy",
  "",
  "| Criterion | Test                          |",
  "| --------- | ----------------------------- |",
  "| AC-001    | Render a fixture and read it  |",
  "",
  "## Risks",
  "",
  "| Risk                         | What the plan does about it   |",
  "| ---------------------------- | ----------------------------- |",
  "| The page says something else | Facts come from the files     |",
  "",
].join("\n");

const FIGURE =
  '<figure><svg viewBox="0 0 10 10" role="img" aria-label="Flow of the build"><rect width="10" height="10"/></svg>' +
  "<figcaption>Flow of the build</figcaption></figure>\n";

/** A fixture repo with spec 900: three criteria, two tasks, a plan with both tables and one figure. Override any file. */
function repoWith(files = {}) {
  const root = makeRepo();
  write(root, {
    ...specFiles("900", { slug: "fixture", title: TITLE, acs: ["AC-001", "AC-002", "AC-003"], tasks: TASKS }),
    [`${DIR}/plan.md`]: PLAN,
    [`${DIR}/figures.html`]: FIGURE,
    "factory/owners.json": { owners: ["owner-one"] },
    ...files,
  });
  return root;
}

const hrefs = (html) => [...html.matchAll(/\b(?:href|src)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]);

const PLAN_SKILL = ".claude/skills/plan-spec/SKILL.md";
const EXAMPLE = ".claude/skills/plan-spec/references/plan-page-example.html";

/** The real plan-spec skill with its numbered Steps passed through `edit` (an array of step texts in, one out), renumbered. */
function editedSkill(edit) {
  const text = read(REPO, PLAN_SKILL).replace(/\r\n/g, "\n");
  const [head, rest] = text.split(/^## Steps[ \t]*\n/m);
  const [body, ...tail] = rest.split(/\n(?=## )/);
  const items = body
    .trim()
    .split(/\n(?=\d+\. )/)
    .filter((s) => /^\d+\. /.test(s));
  const steps = edit(items).map((s, i) => s.replace(/^\d+\./, `${i + 1}.`));
  return [`${head}## Steps\n\n${steps.join("\n")}\n`, ...tail].join("\n");
}
const without = (re) => (items) => items.filter((s) => !re.test(s));
/** Move the first step matching `moved` to just before the first step matching `before` (unchanged when either is absent). */
const moveBefore = (moved, before) => (items) => {
  const m = items.findIndex((s) => moved.test(s));
  const rest = items.filter((_, i) => i !== m);
  const b = rest.findIndex((s) => before.test(s));
  return m < 0 || b < 0 ? items : [...rest.slice(0, b), items[m], ...rest.slice(b)];
};

/** Doctor's lines for the plan-page check, on a fixture repository holding the given plan-spec skill. */
function planPageLines(skill) {
  const root = makeRepo({ [PLAN_SKILL]: skill });
  const r = cli(root, ["doctor", "--skip-tests"]);
  return { code: r.code, lines: r.out.split("\n").filter((l) => l.includes("[plan-page-step]")) };
}

// @feature OPS-101 One approval covers the spec, its plan and its tasks
/** The plan hash's recipe, written out here so the test does not take it from the code it checks. */
const planHashOf = (plan, tasks) => {
  const h = createHash("sha256");
  for (const [name, text] of [
    ["plan.md", plan],
    ["tasks.yaml", tasks],
  ]) {
    const body = Buffer.from(text.replace(/\r\n/g, "\n"), "utf8");
    h.update(`${name}\0${body.length}\0`).update(body);
  }
  return `sha256:${h.digest("hex")}`;
};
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
/** `approval record` of the owner's comment at the fixture's HEAD, as the recording workflow runs it. */
function recordApproval(root) {
  write(root, { ".factory/signal.json": OWNER_COMMENT });
  return cli(root, ["approval", "record", "--signal", ".factory/signal.json", "--pull-author", "owner-one", "--head", "HEAD"]);
}
/** The JSON of every record marker in a reply. */
const markers = (text) => [...text.matchAll(/<!-- factory:spec-approval (\{[^\n]*?\}) -->/g)].map((m) => JSON.parse(m[1]));
/** Evidence: the owner's comment and the recorder's reply holding `recorded` (the record command's output). */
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

// @feature OPS-102 After approval the build runs task by task to one pull request for main
/** Tasks for the parallel cases: T-002 and T-003 both wait on T-001; `two` and `three` override them. */
const PARALLEL_TASKS = (two = {}, three = {}) =>
  [
    ["T-001", ["AC-001"], ["app/src/one.ts"], [], false],
    ["T-002", ["AC-002"], two.files ?? ["app/src/two.ts"], ["T-001"], two.parallel ?? true],
    ["T-003", ["AC-003"], three.files ?? ["app/src/three.ts"], ["T-001"], three.parallel ?? true],
  ]
    .map(
      ([id, acs, files, deps, parallel]) =>
        `- id: ${id}\n  title: Build ${id}\n  acs: [${acs.join(", ")}]\n  files: [${files.map((f) => `"${f}"`).join(", ")}]\n  depends_on: [${deps.join(", ")}]\n  parallel: ${parallel}\n  verify: ["npm test"]\n`,
    )
    .join("");

/** Spec 900 with its plan, approved by an owner at HEAD (the record covers the plan), on its build branch cut from there. */
function approvedBuild(files = {}) {
  const root = repoWith(files);
  commit(root, {}, "spec 900 with its plan");
  write(root, { ".factory/evidence.json": evidenceOf(recordApproval(root).stdout) });
  git(root, "checkout", "-q", "-b", "b/900-fixture");
  return root;
}
/** A commit on the build branch that merges a task, with the trailers a task's pull request carries. */
const mergeTask = (root, id) =>
  git(root, "commit", "-q", "--allow-empty", "-m", `build ${id}`, "--trailer", "Spec: 900", "--trailer", `Task: ${id}`);
const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
/** `factory next 900 --json` with the fixture's evidence: [exit code, the JSON it printed (null when none)]. */
const nextOf = (root) => {
  const r = cli(root, ["next", "900", "--evidence", ".factory/evidence.json", "--json"]);
  return [r.code, parsed(r.stdout)];
};
const answer = (state, tasks, merged) => ({ spec: "900", state, tasks, merged });

/** A review state as 088's `review run` keeps it: one review of base..head for the key, with the given result and findings. */
const reviewState = (entries) =>
  Object.fromEntries(
    Object.entries(entries).map(([key, { base = "a".repeat(40), head, result, blocking = [] }]) => [
      key,
      [{ at: "2026-01-03T10:00:00.000Z", base, head, result, blocking }],
    ]),
  );
/** A task's pull request: a branch cut from the build branch with one commit carrying the task's trailers; its head. */
function taskPull(root, id) {
  git(root, "checkout", "-q", "-b", `t/900-${id}`);
  commit(root, { [`app/src/${id}.ts`]: `export const t = "${id}";\n` }, `build ${id}`);
  git(root, "commit", "-q", "--amend", "--no-edit", "--trailer", "Spec: 900", "--trailer", `Task: ${id}`);
  return git(root, "rev-parse", "HEAD").trim();
}
/**
 * `factory landable --pr 12 --facts <file>` on a task pull request. `o.facts` overrides facts; `o.review(head)` answers the
 * review state's entries (null: no review state at all); by default the review passed on the head.
 */
function landableOf(o = {}) {
  const root = approvedBuild();
  const head = taskPull(root, "T-001");
  const facts = { number: 12, base_ref: "b/900-fixture", head_ref: "t/900-T-001", head_sha: head, result: "success" };
  write(root, { ".factory/facts.json": { ...facts, ...(o.facts ?? {}) } });
  const tip = git(root, "rev-parse", "b/900-fixture").trim();
  const review = (o.review ?? ((h) => ({ "900/T-001": { base: tip, head: h, result: "passed" } })))(head);
  if (review !== null) write(root, { ".factory/review.json": reviewState(review) });
  const r = cli(root, ["landable", "--pr", "12", "--facts", ".factory/facts.json"]);
  return { code: r.code, first: r.out.split("\n")[0], out: r.out, head };
}

const BUILD_SKILL = ".claude/skills/build-spec/SKILL.md";
/** The real build-spec skill with its numbered Steps passed through `edit`, renumbered (as editedSkill does for plan-spec). */
function editedBuildSkill(edit) {
  const text = read(REPO, BUILD_SKILL).replace(/\r\n/g, "\n");
  const [head, rest] = text.split(/^## Steps[ \t]*\n/m);
  const [body, ...tail] = rest.split(/\n(?=## )/);
  const items = body
    .trim()
    .split(/\n(?=\d+\. )/)
    .filter((s) => /^\d+\. /.test(s));
  const steps = edit(items).map((s, i) => s.replace(/^\d+\./, `${i + 1}.`));
  return [`${head}## Steps\n\n${steps.join("\n")}\n`, ...tail].join("\n");
}
/** Move the first step matching `moved` to just after the first step matching `after`. */
const moveAfter = (moved, after) => (items) => {
  const m = items.findIndex((s) => moved.test(s));
  const rest = items.filter((_, i) => i !== m);
  const a = rest.findIndex((s) => after.test(s));
  return [...rest.slice(0, a + 1), items[m], ...rest.slice(a + 1)];
};
/** Doctor's lines for the build-spec check, on a fixture repository holding the given build-spec skill. */
function buildSpecLines(skill) {
  const root = makeRepo({ [BUILD_SKILL]: skill });
  const r = cli(root, ["doctor", "--skip-tests"]);
  return { code: r.code, lines: r.out.split("\n").filter((l) => l.includes("[build-spec-steps]")) };
}

describe("spec 091: the build reads the build branch, and reports only what it can show", () => {
  /** A clean build of both tasks with each review passed on its merged commit; the review state of each, by key. */
  function cleanBuild() {
    const root = approvedBuild();
    const one = mergeWith(root, "T-001", { "app/src/one.ts": "export const one = 1;\n", "app/src/one.test.ts": TAGGED });
    const two = mergeWith(root, "T-002", { "app/src/two.ts": "export const two = 2;\n" });
    const states = { "900/T-001": { ...one, result: "passed" }, "900/T-002": { ...two, result: "passed" } };
    write(root, { ".factory/review.json": reviewState(states) });
    return { root, one, two, states };
  }
  const kinds = (json) => json?.differences.map((d) => [d.kind, d.detail]);

  it("reports a change to specs/approvals.json or to another spec's folder as a file no task names, but not its own folder", () => {
    const { root } = cleanBuild();
    commit(root, {
      "specs/approvals.json": {},
      "specs/901-other/spec.md": "# Other\n",
      [`${DIR}/notes.md`]: "Notes on the build.\n",
    });
    const [code, json] = reportOf(root);
    expect([code, kinds(json)]).toEqual([
      1,
      [
        ["file-outside-tasks", "specs/901-other/spec.md changed on b/900-fixture since the approval and no task names it"],
        ["file-outside-tasks", "specs/approvals.json changed on b/900-fixture since the approval and no task names it"],
      ],
    ]);
  });

  it("reports a passed review whose head is not on the build branch as open, not as nothing open", () => {
    const { root, two, states } = cleanBuild();
    git(root, "checkout", "-q", "-b", "t/900-T-001-again", two.base);
    const elsewhere = commit(root, { "app/src/one.ts": "export const one = 11;\n" }, "a review of another commit");
    git(root, "checkout", "-q", "b/900-fixture");
    write(root, {
      ".factory/review.json": reviewState({ ...states, "900/T-001": { base: two.base, head: elsewhere, result: "passed" } }),
    });
    const [code, json] = reportOf(root);
    expect([code, kinds(json)]).toEqual([
      1,
      [
        [
          "finding-open",
          `T-001: the review on record (${elsewhere.slice(0, 7)}) is not of the merged commit, so its open findings are not known`,
        ],
      ],
    ]);
  });

  it("reports a passed review of another task's commits under this task's key as open", () => {
    const { root, two, states } = cleanBuild();
    write(root, { ".factory/review.json": reviewState({ ...states, "900/T-001": { ...two, result: "passed" } }) });
    const [code, json] = reportOf(root);
    expect([code, kinds(json)]).toEqual([
      1,
      [
        [
          "finding-open",
          `T-001: the review on record (${two.head.slice(0, 7)}) is not of the merged commit, so its open findings are not known`,
        ],
      ],
    ]);
  });

  it("reads each --review-root given, so a task reviewed in another worktree counts", () => {
    const { root, states } = cleanBuild();
    const [a, b] = [makeRepo(), makeRepo()];
    write(a, { ".factory/review.json": reviewState({ "900/T-001": states["900/T-001"] }) });
    write(b, { ".factory/review.json": reviewState({ "900/T-002": states["900/T-002"] }) });
    const both = reportOf(root, ["--review-root", a, "--review-root", b]);
    const one = reportOf(root, ["--review-root", a]);
    expect([both[0], kinds(both[1]), one[0], kinds(one[1])]).toEqual([
      0,
      [],
      1,
      [
        [
          "finding-open",
          `T-002: its review state was not found (no review of 900/T-002 in ${a}), so its open findings are not known`,
        ],
      ],
    ]);
  });

  it("reads the plan from the build branch, not from an edit left uncommitted in the checkout", () => {
    const { root } = cleanBuild();
    write(root, { [`${DIR}/tasks.yaml`]: TASKS.split("- id: T-002")[0] });
    const [code, json] = reportOf(root);
    expect([code, kinds(json)]).toEqual([0, []]);
  });

  it("refuses when the checkout is not the build branch's tip, so it never reports on another tree", () => {
    const { root } = cleanBuild();
    git(root, "checkout", "-q", "pr");
    const r = cli(root, ["report", "900", "--evidence", ".factory/evidence.json", "--json"]);
    expect([r.code, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toContain("the checkout (HEAD ");
    expect(r.stderr).toContain("is not the tip of the build branch b/900-fixture (");
    expect(r.stderr).toContain("fix: git switch b/900-fixture");
  });

  it("gives a stop committed on the build branch in its JSON, and the result page shows it first", () => {
    const { root } = cleanBuild();
    const stop = {
      spec: "900",
      reason: "ci-red",
      task: "T-002",
      detail: "CI is red after two fixes",
      at: "2026-01-04T10:00:00.000Z",
    };
    commit(root, { [`${DIR}/stop.json`]: stop }, "stop the build");
    const [code, json] = reportOf(root);
    expect([code, json?.stop, kinds(json)]).toEqual([1, stop, []]);
    write(root, { ".factory/report.json": json });
    const p = page(root, ["--result", "--report", ".factory/report.json"]);
    const band = p.html.slice(p.html.indexOf('<section id="band"'));
    const stopAt = band.indexOf("The build stopped: <b>ci-red</b> at <b>T-002</b>: CI is red after two fixes");
    expect([p.code, stopAt > 0, stopAt < band.indexOf('<ul class="states">')]).toEqual([0, true, true]);
  });
});

describe("spec 091: the orchestrating skill names its steps in order and its stops", () => {
  // @ac 091/AC-011
  it("passes doctor on this repository, with the build-spec check among the checks that pass", () => {
    const r = cli(REPO, ["doctor", "--skip-tests"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("  ok build-spec-steps\n");
  });

  // @ac 091/AC-011
  it("fails doctor when the landable step is removed", () => {
    expect(exists(REPO, BUILD_SKILL)).toBe(true);
    const r = buildSpecLines(editedBuildSkill(without(/factory -- landable\b/)));
    expect(r.code).toBe(1);
    expect(r.lines).toEqual([
      `  x [build-spec-steps] ${BUILD_SKILL} has no step that runs \`npm run factory -- landable\` before a merge, so a task's pull request could merge unchecked`,
    ]);
  });

  // @ac 091/AC-011
  it("fails doctor when the landable step is moved after the step that merges", () => {
    expect(exists(REPO, BUILD_SKILL)).toBe(true);
    const r = buildSpecLines(editedBuildSkill(moveAfter(/factory -- landable\b/, /\bgh pr merge\b/)));
    expect(r.code).toBe(1);
    expect(r.lines).toEqual([
      `  x [build-spec-steps] ${BUILD_SKILL}: the landable check (\`factory -- landable\`) must come before the step that merges (\`gh pr merge\`)`,
    ]);
  });

  // @ac 091/AC-011
  it("fails doctor when the report step is moved before the step that builds a task", () => {
    expect(exists(REPO, BUILD_SKILL)).toBe(true);
    const r = buildSpecLines(editedBuildSkill(moveBefore(/factory -- report\b/, /`build-task`/)));
    expect(r.code).toBe(1);
    expect(r.lines).toEqual([
      `  x [build-spec-steps] ${BUILD_SKILL}: the report step (\`factory -- report\`) must come after the step that merges (\`gh pr merge\`)`,
    ]);
  });

  // @ac 091/AC-011
  it("fails doctor when one stop reason is not named", () => {
    expect(exists(REPO, BUILD_SKILL)).toBe(true);
    const r = buildSpecLines(read(REPO, BUILD_SKILL).replaceAll("file-outside-task", "a file outside the task"));
    expect(r.code).toBe(1);
    expect(r.lines).toEqual([
      `  x [build-spec-steps] ${BUILD_SKILL} does not name the stop reason \`file-outside-task\`, so the build cannot stop for it`,
    ]);
  });
});

describe("spec 091: factory landable says whether a task's pull request may merge into the build branch", () => {
  // @ac 091/AC-009
  it("answers yes when the base is the build branch, result passed on the head and the review passed on the head", () => {
    const r = landableOf();
    expect([r.code, r.first]).toEqual([0, "landable: yes"]);
  });

  // @ac 091/AC-009
  it("answers no when the base is not the spec's build branch", () => {
    const r = landableOf({ facts: { base_ref: "b/901-other" } });
    expect([
      r.code,
      r.first,
      r.out.includes("the base 'b/901-other' names spec 901, which this repository does not have"),
    ]).toEqual([1, "landable: no", true]);
  });

  // @ac 091/AC-009
  it("answers no when CI's result failed on the head", () => {
    const r = landableOf({ facts: { result: "failure" } });
    expect([r.code, r.first, r.out.includes("CI's result check is 'failure'")]).toEqual([1, "landable: no", true]);
  });

  // @ac 091/AC-009
  it("answers no when CI's result is missing or still running on the head", () => {
    const r = landableOf({ facts: { result: null } });
    expect([r.code, r.first, r.out.includes("missing or still running")]).toEqual([1, "landable: no", true]);
  });

  // @ac 091/AC-009
  it("answers no when the review that passed read another commit", () => {
    const r = landableOf({ review: () => ({ "900/T-001": { head: "b".repeat(40), result: "passed" } }) });
    expect([r.code, r.first, r.out.includes("the latest review of 900/T-001 is stale")]).toEqual([1, "landable: no", true]);
  });

  // @ac 091/AC-009
  it("answers no when the review of the head is blocking", () => {
    const r = landableOf({
      review: (head) => ({ "900/T-001": { head, result: "blocking", blocking: ["[HIGH] a token is logged"] } }),
    });
    expect([r.code, r.first, r.out.includes("is blocking: [HIGH] a token is logged")]).toEqual([1, "landable: no", true]);
  });

  // @ac 091/AC-009
  it("answers no when there is no review state at all", () => {
    const r = landableOf({ review: () => null });
    expect([r.code, r.first, r.out.includes("no review state")]).toEqual([1, "landable: no", true]);
  });

  // @ac 091/AC-009
  it("refuses a pull request into main, saying a human merges to main, even when everything else holds", () => {
    const r = landableOf({ facts: { base_ref: "main" } });
    expect([r.code, r.first, r.out.includes("a human merges to main")]).toEqual([1, "landable: no (refused)", true]);
  });
});

/** Tests tagged for each criterion of spec 900, in T-001's test file. */
const TAGGED =
  ["AC-001", "AC-002", "AC-003"].map((ac) => ["// @ac", `900/${ac}`].join(" ") + `\nit("${ac}", () => {});\n`).join("") + "\n";
/** A merge of a task into the build branch that changes `files`: { base, head }, the commits a review of it reads. */
const mergeWith = (root, id, files) => {
  const base = git(root, "rev-parse", "HEAD").trim();
  commit(root, files, `build ${id}`);
  git(root, "commit", "-q", "--amend", "--no-edit", "--trailer", "Spec: 900", "--trailer", `Task: ${id}`);
  return { base, head: git(root, "rev-parse", "HEAD").trim() };
};
/** `factory report 900 --json` with the fixture's evidence: [exit code, the JSON it printed (null when none), all output]. */
const reportOf = (root, extra = []) => {
  const r = cli(root, ["report", "900", "--evidence", ".factory/evidence.json", "--json", ...extra]);
  return [r.code, parsed(r.stdout)];
};

describe("spec 091: factory report lists each task's state and the differences from the approved plan", () => {
  // @ac 091/AC-010
  it("lists a dropped task, a changed file no task names and an open review finding, and exits 1", () => {
    const root = approvedBuild();
    mergeWith(root, "T-001", {
      "app/src/one.ts": "export const one = 1;\n",
      "app/src/one.test.ts": TAGGED,
      "app/src/stray.ts": "export const stray = 1;\n",
      [`${DIR}/tasks.yaml`]: TASKS.split("- id: T-002")[0],
    });
    write(root, {
      ".factory/review.json": reviewState({
        "900/T-001": { head: "c".repeat(40), result: "blocking", blocking: ["[HIGH] a token is logged"] },
      }),
    });
    const [code, json] = reportOf(root);
    expect([code, json?.tasks, json?.differences.map((d) => d.kind)]).toEqual([
      1,
      [{ id: "T-001", state: "merged" }],
      ["task-dropped", "plan-changed", "file-outside-tasks", "finding-open"],
    ]);
    expect(json.differences.map((d) => d.detail).join("\n")).toContain("T-002");
    expect(json.differences[2].detail).toContain("app/src/stray.ts");
    expect(json.differences[3].detail).toContain("[HIGH] a token is logged");
  });

  // @ac 091/AC-010
  it("prints each task's state and no difference for a clean build, exits 0, and its JSON renders as the result page", () => {
    const root = approvedBuild();
    const one = mergeWith(root, "T-001", { "app/src/one.ts": "export const one = 1;\n", "app/src/one.test.ts": TAGGED });
    const two = mergeWith(root, "T-002", { "app/src/two.ts": "export const two = 2;\n" });
    write(root, {
      ".factory/review.json": reviewState({
        "900/T-001": { ...one, result: "passed" },
        "900/T-002": { ...two, result: "passed" },
      }),
    });
    const human = cli(root, ["report", "900", "--evidence", ".factory/evidence.json"]);
    expect([human.code, human.stdout.split("\n").slice(1, 4)]).toEqual([
      0,
      ["  T-001 merged", "  T-002 merged", "  no differences from the approved plan"],
    ]);
    const [code, json] = reportOf(root, ["--pull-url", "https://github.com/fixture/repo/pull/9"]);
    expect([code, json]).toEqual([
      0,
      {
        spec: "900",
        tasks: [
          { id: "T-001", state: "merged" },
          { id: "T-002", state: "merged" },
        ],
        differences: [],
        pull_url: "https://github.com/fixture/repo/pull/9",
        stop: null,
      },
    ]);
    write(root, { ".factory/report.json": json });
    const p = page(root, ["--result", "--report", ".factory/report.json"]);
    expect([p.code, p.html.includes("built as planned")]).toEqual([0, true]);
  });

  // @ac 091/AC-010
  it("lists a plan.md changed since the approval as plan-changed", () => {
    const root = approvedBuild();
    const one = mergeWith(root, "T-001", {
      "app/src/one.ts": "export const one = 1;\n",
      "app/src/one.test.ts": TAGGED,
      [`${DIR}/plan.md`]: `${PLAN}\nOne more line.\n`,
    });
    write(root, { ".factory/review.json": reviewState({ "900/T-001": { ...one, result: "passed" } }) });
    const [code, json] = reportOf(root);
    expect([code, json?.tasks, json?.differences]).toEqual([
      1,
      [
        { id: "T-001", state: "merged" },
        { id: "T-002", state: "ready" },
      ],
      [{ kind: "plan-changed", detail: expect.stringContaining(`${DIR}/plan.md`) }],
    ]);
  });
});

describe("spec 091: factory next prints the task to build next", () => {
  // @ac 091/AC-008
  it("prints T-001 when nothing is merged", () => {
    expect(nextOf(approvedBuild())).toEqual([0, answer("next", ["T-001"], [])]);
  });

  // @ac 091/AC-008
  it("prints T-002 once T-001 is merged into the build branch", () => {
    const root = approvedBuild();
    mergeTask(root, "T-001");
    expect(nextOf(root)).toEqual([0, answer("next", ["T-002"], ["T-001"])]);
  });

  // @ac 091/AC-008
  it("prints both ready tasks when each is parallel and they share no file", () => {
    const root = approvedBuild({ [`${DIR}/tasks.yaml`]: PARALLEL_TASKS() });
    mergeTask(root, "T-001");
    expect(nextOf(root)).toEqual([0, answer("next", ["T-002", "T-003"], ["T-001"])]);
  });

  // @ac 091/AC-008
  it("prints only the first of two parallel tasks that share a file", () => {
    const root = approvedBuild({ [`${DIR}/tasks.yaml`]: PARALLEL_TASKS({}, { files: ["app/src/two.ts"] }) });
    mergeTask(root, "T-001");
    expect(nextOf(root)).toEqual([0, answer("next", ["T-002"], ["T-001"])]);
  });

  // @ac 091/AC-008
  it("prints only the first ready task when the other is not marked parallel", () => {
    const root = approvedBuild({ [`${DIR}/tasks.yaml`]: PARALLEL_TASKS({}, { parallel: false }) });
    mergeTask(root, "T-001");
    expect(nextOf(root)).toEqual([0, answer("next", ["T-002"], ["T-001"])]);
  });

  // @ac 091/AC-008
  it("prints done when every task is merged", () => {
    const root = approvedBuild();
    mergeTask(root, "T-001");
    mergeTask(root, "T-002");
    expect(nextOf(root)).toEqual([0, answer("done", [], ["T-001", "T-002"])]);
  });

  // @ac 091/AC-008
  it("refuses when the approval's record has no plan hash, saying how an owner fixes it", () => {
    const root = approvedBuild({ [`${DIR}/tasks.yaml`]: null });
    write(root, { [`${DIR}/tasks.yaml`]: TASKS });
    const r = cli(root, ["next", "900", "--evidence", ".factory/evidence.json"]);
    expect([r.code, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toContain("the approval of spec 900 does not cover a plan (its record has no plan_hash)");
    expect(r.stderr).toContain("comments 'approve spec 900' on the pull request that holds the plan");
  });

  // @ac 091/AC-008
  it("refuses when the spec is not approved", () => {
    const root = approvedBuild({ "factory/owners.json": { owners: ["someone-else"] } });
    const [code, json] = nextOf(root);
    expect([code, json?.state, json?.tasks, json?.reason?.startsWith("spec 900 is not approved")]).toEqual([
      1,
      "refused",
      [],
      true,
    ]);
  });
});

describe("spec 091: a stop is recorded, shown first and blocks the build until a person clears it", () => {
  // @ac 091/AC-012
  it("records the stop, prints it instead of a task, shows it first on the result page, and prints the task again once cleared", () => {
    const root = approvedBuild();
    const stopped = cli(root, ["stop", "900", "--reason", "ci-red", "--task", "T-001", "--detail", "CI is red after two fixes"]);
    expect(stopped.code).toBe(0);
    const stop = parsed(read(root, `${DIR}/stop.json`));
    expect({ ...stop, at: typeof stop?.at }).toEqual({
      spec: "900",
      reason: "ci-red",
      task: "T-001",
      detail: "CI is red after two fixes",
      at: "string",
    });

    const blocked = cli(root, ["next", "900", "--evidence", ".factory/evidence.json"]);
    expect([blocked.code, blocked.stdout]).toEqual([1, ""]);
    expect(blocked.stderr.split("\n").slice(0, 2)).toEqual([
      "next 900: STOPPED (ci-red) at T-001",
      "  detail: CI is red after two fixes",
    ]);
    expect(blocked.stderr).toContain(`a person clears it by deleting ${DIR}/stop.json`);
    expect(nextOf(root)).toEqual([1, { ...answer("stopped", [], []), stop }]);

    const { spec: _spec, ...reported } = stop;
    write(root, {
      ".factory/report.json": {
        spec: "900",
        tasks: [
          { id: "T-001", state: "ready" },
          { id: "T-002", state: "waiting" },
        ],
        differences: [],
        pull_url: null,
        stop: reported,
      },
    });
    const p = page(root, ["--result", "--report", ".factory/report.json"]);
    const band = p.html.slice(p.html.indexOf('<section id="band"'));
    const stopAt = band.indexOf("The build stopped: <b>ci-red</b> at <b>T-001</b>: CI is red after two fixes");
    expect([p.code, stopAt > 0, stopAt < band.indexOf('<ul class="states">')]).toEqual([0, true, true]);
    expect(band.slice(0, stopAt).replace(/\s+/g, " ")).toBe(
      '<section id="band" class="band result stopped"><h2>Result</h2> <div class="stop"><p>',
    );
    expect(p.html.includes("built as planned")).toBe(false);

    write(root, { [`${DIR}/stop.json`]: null });
    expect(nextOf(root)).toEqual([0, answer("next", ["T-001"], [])]);
  });

  // @ac 091/AC-012
  it("refuses a stop reason that is not on the fixed list, writing nothing", () => {
    const root = approvedBuild();
    const r = cli(root, ["stop", "900", "--reason", "tired", "--task", "T-001", "--detail", "x"]);
    expect([r.code, r.out.split("\n")[0], exists(root, `${DIR}/stop.json`)]).toEqual([
      2,
      "stop: --reason must be one of review-limit, ci-red, file-outside-task, spec-change, owner-asked",
      false,
    ]);
  });
});

describe("spec 091: one approval covers the spec, its plan and its tasks", () => {
  // @ac 091/AC-006
  it("records a hash of the plan and tasks next to the spec's hash when the head holds both, and none when it does not", () => {
    const root = repoWith();
    const head = commit(root, {}, "spec 900 with its plan");
    const specHash = contentHash(read(root, `${DIR}/spec.md`), read(root, `${DIR}/acceptance.feature`));
    const r = recordApproval(root);
    expect(r.code).toBe(0);
    expect(markers(r.stdout)).toEqual([
      {
        v: 1,
        spec: "900",
        hash: specHash,
        by: "owner-one",
        source: "comment",
        source_id: 4101,
        commit: head,
        plan_hash: planHashOf(PLAN, TASKS),
      },
    ]);
    const bare = repoWith({ [`${DIR}/tasks.yaml`]: null });
    const bareHead = commit(bare, {}, "spec 900 with a plan but no tasks");
    const b = recordApproval(bare);
    expect([b.code, markers(b.stdout)]).toEqual([
      0,
      [{ v: 1, spec: "900", hash: specHash, by: "owner-one", source: "comment", source_id: 4101, commit: bareHead }],
    ]);
  });

  // @ac 091/AC-007
  it("keeps the spec approved and names tasks.yaml when the tasks change after the approval; a changed spec.md ends it", () => {
    const root = repoWith();
    const head = commit(root, {}, "spec 900 with its plan");
    const recorded = recordApproval(root);
    write(root, { ".factory/evidence.json": evidenceOf(recorded.stdout), [`${DIR}/tasks.yaml`]: `${TASKS}# one more line\n` });
    const check = () => cli(root, ["approval", "check", "900", "--evidence", ".factory/evidence.json"]);
    const planChanged = check();
    expect(planChanged.code).toBe(0);
    expect(planChanged.stdout.split("\n").filter((l) => l.includes("differs from the approved plan"))).toEqual([
      `  notice: ${DIR}/tasks.yaml differs from the approved plan (commit ${head.slice(0, 7)})`,
    ]);
    write(root, { [`${DIR}/spec.md`]: `${read(root, `${DIR}/spec.md`)}\nA line added after the approval.\n` });
    const specChanged = check();
    expect([specChanged.code, specChanged.stderr.split("\n")[0]]).toEqual([
      1,
      "approval 900: NOT APPROVED at " + contentHash(read(root, `${DIR}/spec.md`), read(root, `${DIR}/acceptance.feature`)),
    ]);
  });
});

describe("spec 091: the planning skill ends with the page", () => {
  // @ac 091/AC-004
  it("passes doctor on this repository, with the plan-page check among the checks that pass", () => {
    const r = cli(REPO, ["doctor", "--skip-tests"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("  ok plan-page-step\n");
  });

  // @ac 091/AC-004
  it("fails doctor when the step that renders the page is removed", () => {
    const r = planPageLines(editedSkill(without(/factory -- present\b/)));
    expect(r.code).toBe(1);
    expect(r.lines).toEqual([
      `  x [plan-page-step] ${PLAN_SKILL} has no step that renders the plan page with \`npm run factory -- present\`, so no plan gets a page`,
    ]);
  });

  // @ac 091/AC-004
  it("fails doctor when the step that publishes the page is moved before the step that renders it", () => {
    const r = planPageLines(editedSkill(moveBefore(/\bpublish/i, /factory -- present\b/)));
    expect(r.code).toBe(1);
    expect(r.lines).toEqual([
      `  x [plan-page-step] ${PLAN_SKILL}: the step that publishes the page must come after the step that renders it (\`factory -- present\`)`,
    ]);
  });

  // @ac 091/AC-004
  it("fails doctor when no step records the page's address in page.json", () => {
    const r = planPageLines(editedSkill(without(/\bpage\.json\b/)));
    expect(r.code).toBe(1);
    expect(r.lines).toEqual([
      `  x [plan-page-step] ${PLAN_SKILL} has no step that records the page's address in \`specs/NNN-slug/page.json\`, so nobody can find the page`,
    ]);
  });
});

describe("spec 091: the planning skill's worked example of a figures file", () => {
  it("is accepted by factory present and appears in the page", () => {
    const root = repoWith({ [`${DIR}/figures.html`]: read(REPO, EXAMPLE) });
    const r = cli(root, ["present", "900"]);
    expect(r.out).toBe(`present: wrote ${PAGE}\n`);
    expect(r.code).toBe(0);
    expect(read(root, PAGE)).toContain('<marker id="arrow"');
  });
});

describe("spec 091: the plan page", () => {
  // @ac 091/AC-001
  it("writes one self-contained page that names every criterion, every task with its criteria and files, the risks and the figure", () => {
    const root = repoWith();
    const r = cli(root, ["present", "900"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(PAGE);
    const html = read(root, PAGE);
    expect(["AC-001", "AC-002", "AC-003"].filter((id) => !html.includes(id))).toEqual([]);
    expect(["T-001", "T-002", "Render the first part", "Render the second part"].filter((s) => !html.includes(s))).toEqual([]);
    expect(["app/src/one.ts", "app/src/one.test.ts", "app/src/two.ts"].filter((f) => !html.includes(f))).toEqual([]);
    expect(html).toContain("The page says something else");
    expect(html).toContain("Facts come from the files");
    expect(html).toContain("Render a fixture and read it");
    expect(html).toContain(FIGURE.trim());
  });

  // @ac 091/AC-001
  it("loads nothing from outside itself: one script (the copy button's), no stylesheet link, no import, every link a fragment", () => {
    const root = repoWith();
    expect(cli(root, ["present", "900"]).code).toBe(0);
    const html = read(root, PAGE);
    expect(html.match(/<script/gi)).toEqual(["<script"]);
    expect(html.match(/<link|@import|<iframe|url\(/gi)).toBe(null);
    expect(hrefs(html).filter((h) => !h.startsWith("#"))).toEqual([]);
    expect(html.match(/<style>/g)).toEqual(["<style>"]);
  });

  // @ac 091/AC-001
  it("escapes a value taken from a file: markup in the spec's title is shown, not rendered", () => {
    const root = repoWith();
    expect(cli(root, ["present", "900"]).code).toBe(0);
    const html = read(root, PAGE);
    expect(html).toContain("A page with &lt;b&gt;x&lt;/b&gt; in its title");
    expect(html.includes("<b>x</b>")).toBe(false);
  });

  // @ac 091/AC-001
  it("writes to --out when it is given", () => {
    const root = repoWith();
    const r = cli(root, ["present", "900", "--out", "out/page.html"]);
    expect(r.code).toBe(0);
    expect(read(root, "out/page.html")).toContain("T-002");
    expect(exists(root, PAGE)).toBe(false);
  });
});

describe("spec 091: a spec the page cannot show is refused", () => {
  /** Run present with --out and return what a refusal must show: the code, the output and whether the file exists. */
  const refused = (root) => {
    const r = cli(root, ["present", "900", "--out", "out/page.html"]);
    return { code: r.code, out: r.out, written: exists(root, "out/page.html") || exists(root, PAGE) };
  };

  // @ac 091/AC-003
  it("refuses a spec with no plan", () => {
    const r = refused(repoWith({ [`${DIR}/plan.md`]: null }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${DIR}/plan.md`);
    expect(r.out).toContain("no plan");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a spec with no tasks", () => {
    const r = refused(repoWith({ [`${DIR}/tasks.yaml`]: null }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${DIR}/tasks.yaml`);
    expect(r.out).toContain("no tasks");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a plan without a Risks table", () => {
    const r = refused(
      repoWith({ [`${DIR}/plan.md`]: "# Plan\n\n## Approach\n\nTwo tasks.\n\n## Risks\n\nNone worth a table.\n" }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toContain("Risks");
    expect(r.out).toContain(`${DIR}/plan.md`);
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a task that names a criterion the spec does not have", () => {
    const r = refused(repoWith({ [`${DIR}/tasks.yaml`]: TASKS.replace("acs: [AC-003]", "acs: [AC-003, AC-009]") }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("T-002");
    expect(r.out).toContain("AC-009");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a criterion that no task names", () => {
    const r = refused(repoWith({ [`${DIR}/tasks.yaml`]: TASKS.replace("acs: [AC-001, AC-002]", "acs: [AC-001]") }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("AC-002");
    expect(r.out).toContain("no task");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a figure that contains a script", () => {
    const r = refused(repoWith({ [`${DIR}/figures.html`]: `${FIGURE}<script>alert(1)</script>\n` }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${DIR}/figures.html`);
    expect(r.out).toContain("<script");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("removes the page an earlier run wrote when the spec can no longer be shown", () => {
    const root = repoWith();
    expect(cli(root, ["present", "900"]).code).toBe(0);
    expect(exists(root, PAGE)).toBe(true);
    write(root, { [`${DIR}/tasks.yaml`]: TASKS.replace("acs: [AC-003]", "acs: [AC-003, AC-009]") });
    const r = cli(root, ["present", "900"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("AC-009");
    expect(exists(root, PAGE)).toBe(false);
  });
});

describe("spec 091: present's arguments", () => {
  // @ac 091/AC-003
  it.each([
    ["an --out outside the repository", ["--out", "../outside.html"], "--out must name a file inside the repository"],
    ["an --out under specs/", ["--out", "specs/900-fixture/page.html"], "--out must name a file outside specs/"],
    ["an --out with no file", ["--out"], "--out needs a file"],
    ["an --out=file form", ["--out=page.html"], "unknown argument '--out=page.html'"],
    ["an unknown flag", ["--results"], "unknown argument '--results'"],
    ["a second spec number", ["901"], "give one spec number"],
  ])("refuses %s as a usage error, writing nothing", (_name, extra, named) => {
    const root = repoWith();
    const r = cli(root, ["present", "900", ...extra]);
    expect(r.code).toBe(2);
    expect(r.out).toContain(`present: ${named}`);
    expect(exists(root, PAGE)).toBe(false);
    expect(exists(root, "specs/900-fixture/page.html")).toBe(false);
  });
});

describe("spec 091: --out never deletes or writes what is not the spec's page", () => {
  const BROKEN = { [`${DIR}/tasks.yaml`]: TASKS.replace("acs: [AC-003]", "acs: [AC-003, AC-009]") };

  // @ac 091/AC-003
  it("leaves an existing file that the renderer did not write untouched when the spec is refused", () => {
    const root = repoWith({ ...BROKEN, "out/notes.html": "<p>keep me</p>\n" });
    const r = cli(root, ["present", "900", "--out", "out/notes.html"]);
    expect(r.code).toBe(1);
    expect(exists(root, "out/notes.html")).toBe(true);
    expect(read(root, "out/notes.html")).toBe("<p>keep me</p>\n");
  });

  // @ac 091/AC-003
  it("leaves another spec's page untouched when the spec is refused", () => {
    const root = repoWith();
    expect(cli(root, ["present", "900", "--out", "out/page.html"]).code).toBe(0);
    const other = read(root, "out/page.html").replace("factory:present 900", "factory:present 901");
    write(root, { ...BROKEN, "out/page.html": other });
    expect(cli(root, ["present", "900", "--out", "out/page.html"]).code).toBe(1);
    expect(exists(root, "out/page.html")).toBe(true);
    expect(read(root, "out/page.html")).toBe(other);
  });

  // @ac 091/AC-003
  it("removes the spec's own stale page at --out when the spec is refused", () => {
    const root = repoWith();
    expect(cli(root, ["present", "900", "--out", "out/page.html"]).code).toBe(0);
    expect(read(root, "out/page.html").startsWith("<!doctype html>\n<!-- factory:present 900 -->\n")).toBe(true);
    write(root, BROKEN);
    expect(cli(root, ["present", "900", "--out", "out/page.html"]).code).toBe(1);
    expect(exists(root, "out/page.html")).toBe(false);
  });

  // @ac 091/AC-003
  it("does not touch --out when the spec number is not a number", () => {
    const root = repoWith();
    const before = read(root, "package.json");
    const r = cli(root, ["present", "not-a-number", "--out", "package.json"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("present: 'not-a-number' is not a spec number");
    expect(read(root, "package.json")).toBe(before);
  });

  // @ac 091/AC-003
  it("refuses an --out through a symlinked directory that points into specs/", () => {
    const root = repoWith();
    symlinkSync(path.join(root, "specs"), path.join(root, "linked"), "dir");
    const r = cli(root, ["present", "900", "--out", "linked/900-fixture/page.html"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("--out must name a file outside specs/");
    expect(exists(root, "specs/900-fixture/page.html")).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses an --out that is itself a symlink", () => {
    const root = repoWith({ "out/real.html": "<p>keep me</p>\n" });
    symlinkSync(path.join(root, "out/real.html"), path.join(root, "out/link.html"));
    const r = cli(root, ["present", "900", "--out", "out/link.html"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("--out must not be a symlink");
    expect(read(root, "out/real.html")).toBe("<p>keep me</p>\n");
  });

  // @ac 091/AC-003
  it("refuses an --out that does not end in .html", () => {
    const root = repoWith();
    const before = read(root, "package.json");
    const r = cli(root, ["present", "900", "--out", "package.json"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("--out must name an .html file");
    expect(read(root, "package.json")).toBe(before);
  });
});

const PULL = "https://github.com/fixture/repo/pull/7";
const COMMIT = "abcdef0123456789abcdef0123456789abcdef01";
const BOT = "github-actions[bot]";
const hashOf = (root) => contentHash(read(root, `${DIR}/spec.md`), read(root, `${DIR}/acceptance.feature`));

/** Evidence as `approval evidence` writes it: one pull, an approval comment by `login` and the recorder's record of it. */
const evidence = (root, { login = "owner-one", hash = hashOf(root) } = {}) => ({
  pulls: [
    {
      number: 7,
      url: PULL,
      author: login,
      reviews: [],
      comments: [
        {
          kind: "comment",
          id: 4101,
          url: `${PULL}#issuecomment-4101`,
          login,
          type: "User",
          via_app: null,
          body: "approve spec 900",
          created_at: "2026-01-02T10:00:00Z",
          updated_at: "2026-01-02T10:00:00Z",
        },
        {
          kind: "comment",
          id: 4999,
          url: `${PULL}#issuecomment-4999`,
          login: BOT,
          type: "Bot",
          via_app: "github-actions",
          body: formatRecord({ spec: "900", hash, by: login, source: "comment", source_id: 4101, commit: COMMIT }),
          created_at: "2026-01-02T10:00:05Z",
          updated_at: "2026-01-02T10:00:05Z",
        },
      ],
    },
  ],
});

/** Render the page with the given extra arguments; return the exit code and the page (or "" when none was written). */
function page(root, extra) {
  const r = cli(root, ["present", "900", ...extra]);
  return { code: r.code, out: r.out, html: exists(root, PAGE) ? read(root, PAGE) : "" };
}

/** What the approval band shows: the copy text, the button, the script count, the approver and the commit. */
const approvalBand = (html) => ({
  button: /<button[^>]*data-copy="approve spec 900"/.test(html),
  textShown: html.includes("<code>approve spec 900</code>"),
  scripts: (html.match(/<script/gi) ?? []).length,
  approver: html.includes("@owner-one"),
  commit: html.includes(COMMIT.slice(0, 7)),
});

describe("spec 091: the approval band", () => {
  // @ac 091/AC-002
  it("shows a spec with no evidence as not approved: the copy button, the text itself and the pull request link", () => {
    const root = repoWith();
    const p = page(root, ["--pull-url", PULL]);
    expect(p.code).toBe(0);
    expect(approvalBand(p.html)).toEqual({ button: true, textShown: true, scripts: 1, approver: false, commit: false });
    expect(hrefs(p.html).filter((h) => !h.startsWith("#"))).toEqual([PULL]);
    expect(p.html).toContain("not approved");
  });

  // @ac 091/AC-002
  it("shows who approved the spec and the short commit, with no button and no script, when an owner's approval is recorded", () => {
    const root = repoWith();
    write(root, { ".factory/evidence.json": evidence(root) });
    const p = page(root, ["--evidence", ".factory/evidence.json"]);
    expect(p.code).toBe(0);
    expect(approvalBand(p.html)).toEqual({ button: false, textShown: false, scripts: 0, approver: true, commit: true });
    expect(hrefs(p.html).filter((h) => !h.startsWith("#"))).toEqual([`${PULL}#issuecomment-4101`]);
  });

  // @ac 091/AC-002
  it("shows the spec as not approved when the recorded approval is of other content", () => {
    const root = repoWith();
    write(root, { ".factory/evidence.json": evidence(root, { hash: `sha256:${"0".repeat(64)}` }) });
    const p = page(root, ["--evidence", ".factory/evidence.json"]);
    expect(p.code).toBe(0);
    expect(approvalBand(p.html)).toEqual({ button: true, textShown: true, scripts: 1, approver: false, commit: false });
  });

  // @ac 091/AC-002
  it("shows the spec as not approved when the approval is by someone who is not a code owner", () => {
    const root = repoWith();
    write(root, { ".factory/evidence.json": evidence(root, { login: "someone-else" }) });
    const p = page(root, ["--evidence", ".factory/evidence.json"]);
    expect(p.code).toBe(0);
    expect(approvalBand(p.html)).toEqual({ button: true, textShown: true, scripts: 1, approver: false, commit: false });
  });

  // @ac 091/AC-002
  it("keeps the script a fixed string: no value from a file is written into it", () => {
    const a = page(repoWith(), []).html;
    const other = specFiles("900", {
      slug: "fixture",
      title: "Other</script>",
      acs: ["AC-001", "AC-002", "AC-003"],
      tasks: TASKS,
    });
    const b = page(repoWith(other), []).html;
    const script = (html) => html.slice(html.indexOf("<script"), html.indexOf("</script>"));
    expect(script(a)).toBe(script(b));
    expect(script(a).length).toBeGreaterThan(20);
  });
});

const REPORT = {
  spec: "900",
  tasks: [
    { id: "T-001", state: "merged" },
    { id: "T-002", state: "merged" },
  ],
  differences: [],
  pull_url: "https://github.com/fixture/repo/pull/12",
};

describe("spec 091: the result band", () => {
  const result = (report) => {
    const root = repoWith({ ".factory/report.json": report });
    return page(root, ["--result", "--report", ".factory/report.json"]);
  };

  // @ac 091/AC-005
  it("says the build went as planned, lists each task's state and links to the pull request to main", () => {
    const p = result(REPORT);
    expect(p.code).toBe(0);
    expect(p.html).toContain("built as planned");
    expect(p.html.match(/<li><b>T-00\d<\/b> merged<\/li>/g)).toEqual([
      "<li><b>T-001</b> merged</li>",
      "<li><b>T-002</b> merged</li>",
    ]);
    expect(hrefs(p.html).filter((h) => !h.startsWith("#"))).toEqual([REPORT.pull_url]);
    expect(approvalBand(p.html)).toEqual({ button: false, textShown: false, scripts: 0, approver: false, commit: false });
  });

  // @ac 091/AC-005
  it("lists every difference from the plan, escaped, and does not say the build went as planned", () => {
    const p = result({
      ...REPORT,
      differences: [
        { kind: "file-outside-tasks", detail: "app/src/extra.ts is changed and no task names it" },
        { kind: "task-added", detail: "T-003 <img src=x>" },
      ],
    });
    expect(p.code).toBe(0);
    expect(p.html).toContain("app/src/extra.ts is changed and no task names it");
    expect(p.html).toContain("file-outside-tasks");
    expect(p.html).toContain("task-added");
    expect(p.html).toContain("T-003 &lt;img src=x&gt;");
    expect(p.html.includes("<img")).toBe(false);
    expect(p.html.includes("built as planned")).toBe(false);
  });

  // @ac 091/AC-005
  it("shows the rest of the page exactly as the plan page does", () => {
    const root = repoWith({ ".factory/report.json": REPORT });
    const plan = page(root, []).html;
    const res = page(root, ["--result", "--report", ".factory/report.json"]);
    const rest = (html) => html.slice(html.indexOf('<section id="criteria"'));
    expect(res.code).toBe(0);
    expect(res.html).toContain('<section id="band" class="band result">');
    expect(rest(res.html)).toBe(rest(plan));
    expect(rest(plan).length).toBeGreaterThan(1000);
  });

  // @ac 091/AC-005
  it("refuses a report for another spec, naming the field, and writes nothing", () => {
    const p = result({ ...REPORT, spec: "901" });
    expect(p.code).toBe(1);
    expect(p.out).toContain("spec");
    expect(p.out).toContain("901");
    expect(p.html).toBe("");
  });

  // @ac 091/AC-005
  it("refuses a report whose task state is not one it knows, naming the field", () => {
    const p = result({ ...REPORT, tasks: [{ id: "T-001", state: "done" }] });
    expect(p.code).toBe(1);
    expect(p.out).toContain("tasks[0].state");
    expect(p.html).toBe("");
  });
});

describe("spec 091: the bands' arguments", () => {
  // @ac 091/AC-002
  // @ac 091/AC-005
  it.each([
    ["--result without --report", ["--result"], "--result needs --report"],
    ["--report without --result", ["--report", "r.json"], "--report needs --result"],
    ["--result with --evidence", ["--result", "--report", "r.json", "--evidence", "e.json"], "--result and --evidence"],
    ["--result with --pull-url", ["--result", "--report", "r.json", "--pull-url", PULL], "--result and --pull-url"],
    ["a --pull-url that is not a GitHub pull request", ["--pull-url", "https://example.test/pull/7"], "--pull-url must be"],
    ["a --pull-url with a script scheme", ["--pull-url", "javascript:alert(1)"], "--pull-url must be"],
    ["--evidence with no file", ["--evidence"], "--evidence needs a file"],
  ])("refuses %s as a usage error, writing nothing", (_name, extra, named) => {
    const root = repoWith();
    const r = cli(root, ["present", "900", ...extra]);
    expect(r.code).toBe(2);
    expect(r.out).toContain(`present: ${named}`);
    expect(exists(root, PAGE)).toBe(false);
  });
});
