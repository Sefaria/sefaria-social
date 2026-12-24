// Unit and guard tests for factory/build.mjs (`factory next`, `stop`, `landable`, `report`) and factory/lib/gh.mjs. Guards are tagged
// @guard build/<rule>; the end-to-end cases through the CLI are in acceptance-091.test.mjs. No test reaches the network:
// the `gh` runner is a fake that answers the real `gh api` arguments.
import { describe, expect, it } from "vitest";
import path from "node:path";
import { cli, commit, exists, git, makeRepo, read, specFiles, write } from "./helpers.mjs";
import {
  NOT_CHECKED,
  RULES,
  STOP_REASONS,
  buildBranch,
  factsProblems,
  globsShare,
  landable,
  landing,
  mergedTasks,
  nextTasks,
  notifyLines,
  oneLine,
  pageAddress,
  protectionOf,
  pullFacts,
  readStop,
  resultOf,
  runLandable,
  runReport,
  runStop,
  specPulls,
} from "../build.mjs";
import { STOP_REASONS as PRESENT_STOP_REASONS } from "../present.mjs";
import { ghClient } from "../lib/gh.mjs";
import { fetchEvidence } from "../approval-github.mjs";
import { formatRecord } from "../approval.mjs";
import { contentHash } from "../lib/spec.mjs";
import { FactoryError } from "../lib/repo.mjs";

const DIR = "specs/900-fixture";
const SPEC = { id: "900", dir: DIR };
const task = (id, o = {}) => ({ id, title: `Task ${id}`, acs: ["AC-001"], files: [`app/src/${id}.ts`], depends_on: [], ...o });

describe("build: rules and names", () => {
  it("exports its rule ids and the stop reasons from one place", () => {
    expect(RULES).toEqual([
      "plan-covered",
      "stop-blocks",
      "aside-is-told",
      "main-is-human",
      "landable",
      "lands-when-finished",
      "main-needs-pull-request",
      "promotion-ready",
    ]);
    expect(STOP_REASONS).toBe(PRESENT_STOP_REASONS);
  });

  it("names the build branch after the spec's folder", () => {
    expect(buildBranch({ id: "091", dir: "specs/091-plan-page-one-approval-one-merge" })).toBe(
      "b/091-plan-page-one-approval-one-merge",
    );
  });
});

describe("build: nextTasks", () => {
  const t1 = task("T-001");
  const t2 = task("T-002", { depends_on: ["T-001"], parallel: true });
  const t3 = task("T-003", { depends_on: ["T-001"], parallel: true });
  const t4 = task("T-004", { depends_on: ["T-002", "T-003"] });

  it("answers the first unmerged task whose dependencies are merged", () => {
    expect(nextTasks([t1, t2, t3, t4], [])).toEqual({ state: "next", tasks: ["T-001"] });
  });

  it("adds further ready tasks only when each is parallel and no two share a file", () => {
    expect(nextTasks([t1, t2, t3, t4], ["T-001"])).toEqual({ state: "next", tasks: ["T-002", "T-003"] });
  });

  it("does not add a ready task that is not parallel, nor add to a first task that is not", () => {
    expect(nextTasks([t1, t2, { ...t3, parallel: false }, t4], ["T-001"])).toEqual({ state: "next", tasks: ["T-002"] });
    expect(nextTasks([t1, { ...t2, parallel: undefined }, t3, t4], ["T-001"])).toEqual({ state: "next", tasks: ["T-002"] });
  });

  it("does not add a ready task that shares a file glob, or whose glob matches the other's", () => {
    expect(nextTasks([t1, t2, { ...t3, files: ["app/src/T-002.ts"] }], ["T-001"]).tasks).toEqual(["T-002"]);
    expect(nextTasks([t1, t2, { ...t3, files: ["app/src/*.ts"] }], ["T-001"]).tasks).toEqual(["T-002"]);
  });

  it("answers done when every task is merged", () => {
    expect(nextTasks([t1, t2], ["T-002", "T-001"])).toEqual({ state: "done", tasks: [] });
  });

  it("refuses, naming the tasks, when none is ready and not all are merged", () => {
    const cycle = () => nextTasks([task("T-001", { depends_on: ["T-002"] }), task("T-002", { depends_on: ["T-001"] })], []);
    expect(cycle).toThrow(FactoryError);
    expect(cycle).toThrow("no task of the plan is ready: T-001 waits on T-002; T-002 waits on T-001");
  });
});

describe("build: globsShare", () => {
  it.each([
    ["the same glob", "app/src/a.ts", "app/src/a.ts", true],
    ["a glob that matches the other", "app/src/**", "app/src/a.ts", true],
    ["the other way round", "app/src/a.ts", "app/src/*.ts", true],
    ["separate files", "app/src/a.ts", "app/src/b.ts", false],
    ["two wildcards that may meet in one directory", "app/src/*.ts", "app/src/a*", true],
    ["two wildcards, one directory inside the other", "app/**", "app/src/*.test.ts", true],
    ["two wildcards in separate directories", "app/src/a/*.ts", "app/src/b/*.ts", false],
    ["a wildcard and a file it does not match", "app/src/*.ts", "app/src/a.tsx", false],
    ["a directory and a wildcard inside it", "app/src/a/", "app/src/*/x.ts", true],
  ])("%s", (_name, a, b, shared) => {
    expect(globsShare(a, b)).toBe(shared);
  });
});

/** A repository with spec 900 approved at a commit, a build branch cut from it, and the given commits on the branch. */
function builtRepo(commits) {
  const root = makeRepo();
  const since = commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
  git(root, "checkout", "-q", "-b", "b/900-fixture");
  for (const [message, ...trailers] of commits)
    git(root, "commit", "-q", "--allow-empty", "-m", message, ...trailers.flatMap((t) => ["--trailer", t]));
  return { root, since };
}

describe("build: mergedTasks reads the build branch's trailers", () => {
  it("counts a task whose commit names this spec and the task, plain or qualified, after the approved commit", () => {
    const { root, since } = builtRepo([
      ["one", "Spec: 900", "Task: T-001"],
      ["two", "Spec: 900", "Task: 900/T-002"],
      ["no spec trailer", "Task: T-003"],
      ["another spec", "Spec: 901", "Task: T-004"],
      ["qualified for another spec", "Spec: 900", "Task: 901/T-005"],
    ]);
    expect(mergedTasks(root, SPEC, { branch: "b/900-fixture", since })).toEqual(["T-001", "T-002"]);
  });

  it("does not count a commit before the approved commit, and counts nothing without a build branch", () => {
    const root = makeRepo();
    git(root, "commit", "-q", "--allow-empty", "-m", "early", "--trailer", "Spec: 900", "--trailer", "Task: T-001");
    const since = commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
    expect(mergedTasks(root, SPEC, { branch: "HEAD", since })).toEqual([]);
    expect(mergedTasks(root, SPEC, { branch: null, since })).toEqual([]);
  });

  it("does not count a commit that only adds or removes a stop file or a page record, even with the trailers", () => {
    const { root, since } = builtRepo([]);
    const trailed = (files, message) => {
      write(root, files);
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", message, "--trailer", "Spec: 900", "--trailer", "Task: T-001");
    };
    trailed({ [`${DIR}/stop.json`]: STOP }, "stop");
    trailed({ [`${DIR}/stop.json`]: null, "specs/901-other/page.json": { url: "x" } }, "clear the stop, record a page");
    expect(mergedTasks(root, SPEC, { branch: "b/900-fixture", since })).toEqual([]);
    trailed({ [`${DIR}/stop.json`]: STOP, "app/src/one.ts": "export const one = 1;\n" }, "a stop and code");
    expect(mergedTasks(root, SPEC, { branch: "b/900-fixture", since })).toEqual(["T-001"]);
  });

  it("refuses an approved commit that is not in the repository", () => {
    const { root } = builtRepo([]);
    expect(() => mergedTasks(root, SPEC, { branch: "b/900-fixture", since: "1".repeat(40) })).toThrow(
      "the approved commit 1111111 is not in this repository",
    );
  });
});

const STOP = {
  spec: "900",
  reason: "review-limit",
  task: "T-001",
  detail: "three reviews blocked",
  at: "2026-12-20T10:00:00.000Z",
};

describe("build: readStop", () => {
  it("answers null with no stop file, and the stop when there is one", () => {
    const root = makeRepo(specFiles("900", { slug: "fixture" }));
    expect(readStop(root, SPEC)).toBe(null);
    write(root, { [`${DIR}/stop.json`]: STOP });
    expect(readStop(root, SPEC)).toEqual(STOP);
  });

  it.each([
    ["not JSON", "{ nope", "is not valid JSON"],
    ["an unknown reason", { ...STOP, reason: "bored" }, "stop.reason must be one of"],
    ["another spec's stop", { ...STOP, spec: "901" }, 'stop.spec must be "900"'],
  ])("answers a malformed stop for %s, naming the problem", (_name, body, named) => {
    const root = makeRepo(specFiles("900", { slug: "fixture" }));
    write(root, { [`${DIR}/stop.json`]: body });
    const s = readStop(root, SPEC);
    expect([s.malformed, s.problems.join("; ").includes(named)]).toEqual([true, true]);
  });
});

const PULL = "https://github.com/fixture/repo/pull/7";
/** Evidence of an owner's approval of spec 900, recorded with the given extra record fields. */
function evidenceFor(root, rec) {
  const hash = contentHash(read(root, `${DIR}/spec.md`), read(root, `${DIR}/acceptance.feature`));
  const signal = {
    kind: "comment",
    id: 4101,
    url: `${PULL}#issuecomment-4101`,
    login: "owner-one",
    type: "User",
    via_app: null,
    body: "approve spec 900",
    created_at: "2026-01-02T10:00:00Z",
    updated_at: "2026-01-02T10:00:00Z",
  };
  const record = formatRecord({ spec: "900", hash, by: "owner-one", source: "comment", source_id: 4101, ...rec });
  const bot = { ...signal, id: 4999, url: `${PULL}#issuecomment-4999`, login: "github-actions[bot]", type: "Bot", body: record };
  return { pulls: [{ number: 7, url: PULL, author: "owner-one", comments: [signal, bot], reviews: [] }] };
}

function approvedRepo(rec) {
  const root = makeRepo();
  write(root, {
    ...specFiles("900", { slug: "fixture" }),
    [`${DIR}/plan.md`]: "# Plan\n",
    "factory/owners.json": { owners: ["owner-one"] },
  });
  const head = commit(root, {}, "spec 900 and its plan");
  write(root, { ".factory/evidence.json": evidenceFor(root, { commit: head, ...rec }) });
  return root;
}

describe("build: next refuses without an approval that covers a plan", () => {
  // @guard build/plan-covered
  it("refuses an approval whose record has no plan_hash, saying so and how to fix it", () => {
    const r = cli(approvedRepo({}), ["next", "900", "--evidence", ".factory/evidence.json"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("the approval of spec 900 does not cover a plan (its record has no plan_hash)");
    expect(r.out).toContain("comments 'approve spec 900' on the pull request that holds the plan");
  });

  // @guard build/plan-covered
  it("refuses a spec that is not approved, in JSON too", () => {
    const root = approvedRepo({ plan_hash: `sha256:${"a".repeat(64)}` });
    write(root, { "factory/owners.json": { owners: ["someone-else"] } });
    const r = cli(root, ["next", "900", "--evidence", ".factory/evidence.json", "--json"]);
    const json = JSON.parse(r.stdout);
    expect([r.code, json.state, json.tasks, json.reason.startsWith("spec 900 is not approved")]).toEqual([
      1,
      "refused",
      [],
      true,
    ]);
  });

  it("refuses evidence that is not approval evidence, naming the field", () => {
    const root = approvedRepo({});
    write(root, { ".factory/evidence.json": { pulls: [{}] } });
    const r = cli(root, ["next", "900", "--evidence", ".factory/evidence.json"]);
    expect([r.code, r.out.includes("pulls[0].url must be a text")]).toEqual([1, true]);
  });

  it("counts Task: 900/T-001 with Spec: 900 as merged, and not Task: 901/T-001 on a commit naming both specs", () => {
    const root = approvedRepo({ plan_hash: `sha256:${"a".repeat(64)}` });
    git(root, "checkout", "-q", "-b", "b/900-fixture");
    const trailed = (message, ...t) =>
      git(root, "commit", "-q", "--allow-empty", "-m", message, ...t.flatMap((x) => ["--trailer", x]));
    const next = () => JSON.parse(cli(root, ["next", "900", "--evidence", ".factory/evidence.json", "--json"]).stdout);
    trailed("another spec's task", "Spec: 900, 901", "Task: 901/T-001");
    expect(next()).toEqual({ spec: "900", state: "next", tasks: ["T-001"], merged: [] });
    trailed("this spec's task", "Spec: 900", "Task: 900/T-001");
    expect(next()).toEqual({ spec: "900", state: "done", tasks: [], merged: ["T-001"] });
  });

  it("answers the first task when the approval covers the plan", () => {
    const r = cli(approvedRepo({ plan_hash: `sha256:${"a".repeat(64)}` }), [
      "next",
      "900",
      "--evidence",
      ".factory/evidence.json",
      "--json",
    ]);
    expect([r.code, JSON.parse(r.stdout)]).toEqual([0, { spec: "900", state: "next", tasks: ["T-001"], merged: [] }]);
  });
});

describe("build: next reads origin's build branch, never a stale local one", () => {
  /** approvedRepo with a bare origin that holds b/900-fixture with T-001 merged; the checkout is on that branch. */
  function withOrigin() {
    const root = approvedRepo({ plan_hash: `sha256:${"a".repeat(64)}` });
    const origin = path.join(makeRepo(), "origin.git");
    git(root, "init", "-q", "--bare", origin);
    git(root, "remote", "add", "origin", origin);
    git(root, "checkout", "-q", "-b", "b/900-fixture");
    git(root, "commit", "-q", "--allow-empty", "-m", "build T-001", "--trailer", "Spec: 900", "--trailer", "Task: T-001");
    git(root, "push", "-q", "origin", "b/900-fixture");
    return root;
  }
  const next = (root) => cli(root, ["next", "900", "--evidence", ".factory/evidence.json", "--json"]);

  it("answers from origin's build branch when there is no local one", () => {
    const root = withOrigin();
    git(root, "checkout", "-q", "pr");
    git(root, "branch", "-q", "-D", "b/900-fixture");
    const r = next(root);
    expect([r.code, JSON.parse(r.stdout)]).toEqual([0, { spec: "900", state: "done", tasks: [], merged: ["T-001"] }]);
  });

  it("reads origin's build branch when the local one is behind it, so a task merged on GitHub is never handed out again", () => {
    const root = withOrigin();
    git(root, "reset", "-q", "--hard", "HEAD~1");
    const r = next(root);
    expect([r.code, JSON.parse(r.stdout)]).toEqual([0, { spec: "900", state: "done", tasks: [], merged: ["T-001"] }]);
  });

  it("refuses a local build branch ahead of origin's, naming the fix", () => {
    const root = withOrigin();
    git(root, "commit", "-q", "--allow-empty", "-m", "not pushed");
    const r = next(root);
    expect([r.code, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toContain("the local build branch 'b/900-fixture' (");
    expect(r.stderr).toContain("has commits origin/b/900-fixture (");
    expect(r.stderr).toContain("Push them first (git push origin b/900-fixture)");
  });

  it("refuses a local build branch that has diverged from origin's", () => {
    const root = withOrigin();
    git(root, "reset", "-q", "--hard", "HEAD~1");
    git(root, "commit", "-q", "--allow-empty", "-m", "not pushed");
    const r = next(root);
    expect([r.code, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toContain("has commits origin/b/900-fixture (");
  });

  it("does not count a stop left on a local build branch behind origin's, where a person deleted it", () => {
    const root = withOrigin();
    commit(root, { [`${DIR}/stop.json`]: STOP }, "stop the build");
    git(root, "rm", "-q", `${DIR}/stop.json`);
    git(root, "commit", "-q", "-m", "clear the stop");
    git(root, "push", "-q", "origin", "b/900-fixture");
    git(root, "checkout", "-q", "pr");
    git(root, "branch", "-q", "-f", "b/900-fixture", "b/900-fixture~1");
    const r = next(root);
    expect([r.code, JSON.parse(r.stdout)]).toEqual([0, { spec: "900", state: "done", tasks: [], merged: ["T-001"] }]);
  });

  it("reads the tasks from the build branch, not from an uncommitted edit of the checkout", () => {
    const root = withOrigin();
    const tasks = read(root, `${DIR}/tasks.yaml`);
    commit(root, { [`${DIR}/tasks.yaml`]: `${tasks}${tasks.replace("T-001", "T-002")}` }, "plan T-002");
    git(root, "push", "-q", "origin", "b/900-fixture");
    write(root, { [`${DIR}/tasks.yaml`]: tasks });
    const r = next(root);
    expect([r.code, JSON.parse(r.stdout)]).toEqual([0, { spec: "900", state: "next", tasks: ["T-002"], merged: ["T-001"] }]);
  });
});

describe("build: a stop blocks next", () => {
  // @guard build/stop-blocks
  it("prints the stop and no task, and exits 1, even with no approval at all", () => {
    const root = makeRepo(specFiles("900", { slug: "fixture" }));
    write(root, { [`${DIR}/stop.json`]: STOP });
    const r = cli(root, ["next", "900", "--json"]);
    expect([r.code, JSON.parse(r.stdout)]).toEqual([1, { spec: "900", state: "stopped", tasks: [], merged: [], stop: STOP }]);
  });

  // @guard build/stop-blocks
  it("treats a malformed stop file as a stop, never ignoring it", () => {
    const root = makeRepo(specFiles("900", { slug: "fixture" }));
    write(root, { [`${DIR}/stop.json`]: "not json" });
    const r = cli(root, ["next", "900"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("next 900: STOPPED (the stop file is malformed)");
    expect(r.out).toContain(`a person clears it by deleting ${DIR}/stop.json`);
  });

  // @guard build/stop-blocks
  it("counts a stop committed on the build branch while the checkout has no stop file", () => {
    const root = makeRepo(specFiles("900", { slug: "fixture" }));
    git(root, "checkout", "-q", "-b", "b/900-fixture");
    commit(root, { [`${DIR}/stop.json`]: STOP }, "stop the build");
    git(root, "checkout", "-q", "pr");
    const r = cli(root, ["next", "900", "--json"]);
    expect([r.code, exists(root, `${DIR}/stop.json`), r.stdout]).toEqual([
      1,
      false,
      `${JSON.stringify({ spec: "900", state: "stopped", tasks: [], merged: [], stop: STOP })}\n`,
    ]);
  });

  // @guard build/stop-blocks
  it("counts a malformed stop committed on origin's build branch as a stop", () => {
    const root = makeRepo(specFiles("900", { slug: "fixture" }));
    git(root, "checkout", "-q", "-b", "b/900-fixture");
    commit(root, { [`${DIR}/stop.json`]: "not json" }, "stop the build");
    git(root, "update-ref", "refs/remotes/origin/b/900-fixture", "HEAD");
    git(root, "checkout", "-q", "pr");
    git(root, "branch", "-q", "-D", "b/900-fixture");
    const r = cli(root, ["next", "900"]);
    expect([r.code, r.out.split("\n")[0]]).toEqual([1, "next 900: STOPPED (the stop file is malformed)"]);
  });
});

describe("build: factory stop", () => {
  const out = () => {
    const lines = { log: [], err: [] };
    return { lines, out: { log: (s) => lines.log.push(s), err: (s) => lines.err.push(s) } };
  };
  const repo = () => makeRepo(specFiles("900", { slug: "fixture" }));
  const now = () => new Date("2026-12-20T10:00:00.000Z");
  const ARGS = ["900", "--reason", "review-limit", "--task", "T-001", "--detail", "three reviews blocked"];

  it("writes the stop file with the time it is given", () => {
    const root = repo();
    const o = out();
    expect(runStop(root, ARGS, o.out, { now })).toBe(0);
    expect(JSON.parse(read(root, `${DIR}/stop.json`))).toEqual(STOP);
  });

  it("refuses to overwrite a stop, printing the one there", () => {
    const root = repo();
    write(root, { [`${DIR}/stop.json`]: { ...STOP, detail: "the first one" } });
    const o = out();
    expect(runStop(root, ARGS, o.out, { now })).toBe(1);
    expect(o.lines.err.join("\n")).toContain("the first one");
    expect(JSON.parse(read(root, `${DIR}/stop.json`)).detail).toBe("the first one");
  });

  it("takes a --detail that begins with -- as the detail", () => {
    const root = repo();
    const o = out();
    expect(
      runStop(root, ["900", "--reason", "ci-red", "--task", "T-001", "--detail", "--force was needed"], o.out, { now }),
    ).toBe(0);
    expect(JSON.parse(read(root, `${DIR}/stop.json`)).detail).toBe("--force was needed");
  });

  it("refuses a task the plan does not have", () => {
    const o = out();
    expect(() => runStop(repo(), ["900", "--reason", "ci-red", "--task", "T-009", "--detail", "x"], o.out, { now })).toThrow(
      "T-009 is not a task of spec 900",
    );
  });

  it.each([
    ["an unknown reason", ["--reason", "tired", "--task", "T-001", "--detail", "x"], "--reason must be one of"],
    ["no detail", ["--reason", "ci-red", "--task", "T-001"], "needs --detail"],
    ["an option twice", [...ARGS.slice(1), "--task", "T-001"], "--task is given twice"],
    ["an unknown argument", [...ARGS.slice(1), "--force"], "unknown argument '--force'"],
  ])("refuses %s as a usage error", (_name, args, named) => {
    const o = out();
    expect(runStop(repo(), ["900", ...args], o.out, { now })).toBe(2);
    expect(o.lines.err.join("\n")).toContain(named);
  });
});

/** A fake `gh` that answers `gh api` paths from a table, and records what it was asked. */
function fakeGh(routes) {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    if (args[0] === "repo") return "fixture/repo\n";
    const p = args[args.length - 1].replace(/^repos\/\{owner\}\/\{repo\}/, "");
    // No pull request comes from a spec's own branch unless a route says so.
    if (!(p in routes) && p.startsWith("/pulls?state=all")) return "[]";
    if (!(p in routes)) throw Object.assign(new Error("gh failed"), { status: 1, stderr: "HTTP 404: Not Found" });
    return JSON.stringify(routes[p]);
  };
  return { calls, run };
}

describe("lib/gh: the one place that runs gh", () => {
  it("gets one path, and every page of a list with --paginate --slurp, in the shape fetchEvidence reads", async () => {
    const comment = { id: 1, html_url: `${PULL}#c1`, user: { login: "owner-one", type: "User" }, body: "approve spec 900" };
    const f = fakeGh({
      "/pulls/7": { number: 7, html_url: PULL, user: { login: "owner-one" } },
      "/issues/7/comments": [[comment], [{ ...comment, id: 2 }]],
      "/pulls/7/reviews": [[]],
    });
    const evidence = await fetchEvidence(ghClient({ run: f.run }), [7]);
    expect([evidence.repo, evidence.pulls[0].comments.map((c) => c.id)]).toEqual(["fixture/repo", [1, 2]]);
    expect(f.calls[1]).toEqual(["api", "--paginate", "--slurp", "repos/{owner}/{repo}/issues/7/comments"]);
  });

  it.each([
    ["a missing gh", Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" }), "the GitHub CLI (gh) is not installed"],
    [
      "a gh that is not signed in",
      Object.assign(new Error("x"), { status: 4, stderr: "To get started with GitHub CLI, please run:  gh auth login" }),
      "gh is not signed in",
    ],
    [
      "any other failure",
      Object.assign(new Error("x"), { status: 1, stderr: "secret-ish output" }),
      "gh api /pulls/7 failed (exit 1)",
    ],
  ])("turns %s into a FactoryError with a fix, never echoing gh's output", async (_name, error, named) => {
    const gh = ghClient({
      run: () => {
        throw error;
      },
    });
    const caught = await gh.get("/pulls/7").catch((e) => e);
    expect([caught instanceof FactoryError, caught.message.includes(named), caught.message.includes("secret-ish")]).toEqual([
      true,
      true,
      false,
    ]);
    expect(caught.fix).toContain("--evidence <file>");
  });

  it("names the fix its caller gives: a failure of gh under landable does not send the person to --evidence", async () => {
    const run = () => {
      throw Object.assign(new Error("x"), { status: 1, stderr: "HTTP 502" });
    };
    const lines = [];
    const caught = await runLandable(
      makeRepo(),
      ["--pr", "12"],
      { log: (s) => lines.push(s), err: (s) => lines.push(s) },
      { run },
    ).catch((e) => e);
    expect([caught instanceof FactoryError, caught.message, lines]).toEqual([true, "gh api /pulls/12 failed (exit 1)", []]);
    expect(caught.fix).toContain("gh auth login");
    expect(caught.fix).not.toContain("--evidence");
  });

  it("runs gh in the repository it is given, so --root selects the GitHub project too", () => {
    const seen = [];
    const run = (args, opts) => {
      seen.push(opts?.cwd);
      return "fixture/repo\n";
    };
    expect([ghClient({ run, cwd: "/some/root" }).repo, seen]).toEqual(["fixture/repo", ["/some/root"]]);
  });

  it("finds the pull requests of the commits that last changed the spec and the plan", async () => {
    const root = makeRepo();
    const specSha = commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
    const planSha = commit(root, { [`${DIR}/plan.md`]: "# Plan\n" }, "plan 900");
    const f = fakeGh({
      [`/commits/${specSha}/pulls`]: [{ number: 5 }],
      [`/commits/${planSha}/pulls`]: [{ number: 7 }, { number: 5 }],
    });
    expect(await specPulls(ghClient({ run: f.run }), root, "900", "HEAD")).toEqual([5, 7]);
  });

  it("still finds the pull request that carried the plan when a later commit changed tasks.yaml", async () => {
    const root = makeRepo();
    const specSha = commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
    const planSha = commit(root, { [`${DIR}/plan.md`]: "# Plan\n" }, "plan 900");
    const laterSha = commit(root, { [`${DIR}/tasks.yaml`]: "[]\n" }, "a task changes the tasks");
    const f = fakeGh({
      [`/commits/${specSha}/pulls`]: [{ number: 5 }],
      [`/commits/${planSha}/pulls`]: [{ number: 7 }],
      [`/commits/${laterSha}/pulls`]: [{ number: 9 }],
    });
    expect(await specPulls(ghClient({ run: f.run }), root, "900", "HEAD")).toEqual([5, 9, 7]);
  });

  it("keeps the first pull request of the spec and the newest plan pull request when the spec's history alone would fill the list", async () => {
    const root = makeRepo();
    const first = commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
    const later = Array.from({ length: 10 }, (_, k) => commit(root, { [`${DIR}/spec.md`]: `# Spec ${k}\n` }, `spec ${k}`));
    const planSha = commit(root, { [`${DIR}/plan.md`]: "# Plan\n" }, "plan 900");
    const f = fakeGh({
      ...Object.fromEntries([first, ...later].map((s, k) => [`/commits/${s}/pulls`, [{ number: 100 + k }]])),
      [`/commits/${planSha}/pulls`]: [{ number: 7 }],
    });
    const pulls = await specPulls(ghClient({ run: f.run }), root, "900", "HEAD");
    expect([pulls.length, pulls.slice(0, 4)]).toEqual([10, [100, 110, 7, 109]]);
  });

  it("reads at most the first and the latest 20 commits that changed the plan", async () => {
    const root = makeRepo();
    const specSha = commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
    const shas = Array.from({ length: 22 }, (_, k) => commit(root, { [`${DIR}/plan.md`]: `# Plan ${k}\n` }, `plan ${k}`));
    const f = fakeGh(Object.fromEntries([specSha, ...shas].map((s) => [`/commits/${s}/pulls`, [{ number: 3 }]])));
    const pulls = await specPulls(ghClient({ run: f.run }), root, "900", "HEAD");
    const asked = f.calls.map((c) => c.at(-1)).filter((p) => p.endsWith("/pulls"));
    expect([pulls, asked.length, asked.some((p) => p.includes(shas[0]))]).toEqual([[3], 22, false]);
  });

  it.each([
    ["an answer that is not a list", { unexpected: true }],
    ["a pull with no number", [{ title: "x" }]],
    ["a pull number that is not a positive integer", [{ number: "5" }]],
  ])("refuses %s from GitHub, naming the request", async (_name, answer) => {
    const root = makeRepo();
    const sha = commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
    const f = fakeGh({ [`/commits/${sha}/pulls`]: answer });
    const caught = await specPulls(ghClient({ run: f.run }), root, "900", "HEAD").catch((e) => e);
    expect([caught instanceof FactoryError, caught.message]).toEqual([
      true,
      `GitHub's answer to GET /commits/${sha}/pulls is not a list of pull requests with positive integer numbers`,
    ]);
  });
});

/** A repository with spec 900 on its build branch, and a task branch whose one commit names `task`; the head commit. */
function taskPullRepo(task = "T-001", trailers = ["Spec: 900", `Task: ${task}`]) {
  const root = makeRepo(specFiles("900", { slug: "fixture" }));
  git(root, "checkout", "-q", "-b", "b/900-fixture");
  git(root, "checkout", "-q", "-b", "t/900");
  write(root, { "app/src/hello.ts": "export const hello = 1;\n" });
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "build", ...trailers.flatMap((t) => ["--trailer", t]));
  return { root, head: git(root, "rev-parse", "HEAD").trim(), tip: git(root, "rev-parse", "b/900-fixture").trim() };
}
const factsFor = (head, o = {}) => ({
  number: 12,
  base_ref: "b/900-fixture",
  head_ref: "t/900",
  head_sha: head,
  result: "success",
  ...o,
});
/** A review of 900/T-001 (or `extra.key`) on `head`, from the build branch's tip unless `extra.base` names another commit. */
const passedOn = (root, head, result = "passed", { key = "900/T-001", ...extra } = {}) =>
  write(root, {
    ".factory/review.json": {
      [key]: [
        {
          at: "2026-01-03T10:00:00.000Z",
          base: git(root, "rev-parse", "b/900-fixture").trim(),
          head,
          result,
          blocking: [],
          ...extra,
        },
      ],
    },
  });

describe("build: landable never lets the agent merge to main", () => {
  // @guard build/main-is-human
  it("refuses a base of main before reading anything else, even with no repository behind it", () => {
    const r = landable(factsFor("f".repeat(40), { base_ref: "main" }), { root: "/nonexistent/repository" });
    expect([r.landable, r.refused, r.reasons.length, r.reasons[0].includes("a human merges to main")]).toEqual([
      false,
      true,
      1,
      true,
    ]);
  });

  // @guard build/main-is-human
  it("refuses main through the CLI with every other fact perfect, and exits 1", () => {
    const { root, head } = taskPullRepo();
    passedOn(root, head);
    write(root, { ".factory/facts.json": factsFor(head, { base_ref: "main" }) });
    const r = cli(root, ["landable", "--pr", "12", "--facts", ".factory/facts.json", "--json"]);
    expect([r.code, JSON.parse(r.stdout).refused, JSON.parse(r.stdout).landable]).toEqual([1, true, false]);
  });
});

describe("build: landable answers yes only on complete information", () => {
  it("answers yes, naming the task, when the base, result and review all hold", () => {
    const { root, head } = taskPullRepo();
    passedOn(root, head);
    expect(landable(factsFor(head), { root })).toEqual({ landable: true, refused: false, task: "T-001", reasons: [] });
  });

  it("reads the plan's tasks from the build branch, not from an uncommitted edit of the checkout", () => {
    const { root, head } = taskPullRepo("T-002");
    passedOn(root, head, "passed", { key: "900/T-002" });
    const tasks = read(root, `${DIR}/tasks.yaml`);
    write(root, { [`${DIR}/tasks.yaml`]: `${tasks}${tasks.replace("T-001", "T-002")}` });
    expect(landable(factsFor(head), { root })).toEqual({
      landable: false,
      refused: false,
      reasons: ["T-002 is not a task of spec 900"],
    });
  });

  it("prints the full head commit it checked, and gives it in JSON, so the merge can be pinned to it", () => {
    const { root, head } = taskPullRepo();
    passedOn(root, head);
    write(root, { ".factory/facts.json": factsFor(head) });
    const human = cli(root, ["landable", "--pr", "12", "--facts", ".factory/facts.json"]);
    const json = cli(root, ["landable", "--pr", "12", "--facts", ".factory/facts.json", "--json"]);
    expect([human.code, human.stdout.split("\n").filter((l) => l.includes(head))]).toEqual([0, [`  head_sha: ${head}`]]);
    expect([json.code, JSON.parse(json.stdout).head_sha]).toEqual([0, head]);
  });

  // @guard build/landable
  it("answers no when the review that passed began at the head itself, so it read no diff", () => {
    const { root, head } = taskPullRepo();
    passedOn(root, head, "passed", { base: head });
    expect(landable(factsFor(head), { root })).toEqual({
      landable: false,
      refused: false,
      task: "T-001",
      reasons: [
        `the review of 900/T-001 began at the head ${head.slice(0, 7)} itself, so it did not read the pull request's diff`,
      ],
    });
  });

  // @guard build/landable
  it("answers no when the review that passed began at a commit inside the pull request", () => {
    const { root, head: inside } = taskPullRepo();
    const head = commit(root, { "app/src/later.ts": "export const later = 1;\n" }, "more");
    passedOn(root, head, "passed", { base: inside });
    expect(landable(factsFor(head), { root }).reasons).toEqual([
      `the review of 900/T-001 began at ${inside.slice(0, 7)}, a commit inside the pull request, so it did not read the whole diff`,
    ]);
  });

  // @guard build/landable
  it("answers no when the review that passed began at a commit that is not on the build branch", () => {
    const { root, head } = taskPullRepo();
    git(root, "checkout", "-q", "-b", "elsewhere", "main");
    const other = commit(root, { "app/src/other.ts": "export const other = 1;\n" }, "elsewhere");
    passedOn(root, head, "passed", { base: other });
    expect(landable(factsFor(head), { root }).reasons).toEqual([
      `the review of 900/T-001 began at ${other.slice(0, 7)}, which is not on the build branch b/900-fixture, so it read another diff`,
    ]);
  });

  // @guard build/landable
  it("answers no when only another task's review passed on the head", () => {
    const { root, head } = taskPullRepo();
    passedOn(root, head, "passed", { key: "900/T-002" });
    const r = landable(factsFor(head), { root });
    expect([r.landable, r.reasons]).toEqual([false, [`no review of 900/T-001 in ${root}: not run, which is not a pass`]]);
  });

  // @guard build/landable
  it("answers no when result is missing", () => {
    const { root, head } = taskPullRepo();
    passedOn(root, head);
    expect(landable(factsFor(head, { result: null }), { root }).landable).toBe(false);
  });

  // @guard build/landable
  it("answers no when the review state is in another directory than the one read", () => {
    const { root, head } = taskPullRepo();
    passedOn(root, head);
    const r = landable(factsFor(head), { root, reviewRoot: makeRepo() });
    expect([r.landable, r.reasons.length, r.reasons[0].includes("no review state")]).toEqual([false, 1, true]);
  });

  // @guard build/landable
  it("answers no when the latest review did not run", () => {
    const { root, head } = taskPullRepo();
    passedOn(root, head, "not-run", { reason: "not signed in" });
    const r = landable(factsFor(head), { root });
    expect([r.landable, r.reasons]).toEqual([
      false,
      ["the review of 900/T-001 at " + head.slice(0, 7) + " did not run (not signed in), which is not a pass"],
    ]);
  });

  // @guard build/landable
  it("answers no when the commits name no task, or two", () => {
    const none = taskPullRepo("T-001", []);
    passedOn(none.root, none.head);
    const two = taskPullRepo("T-001", ["Spec: 900", "Task: T-001", "Task: T-002"]);
    passedOn(two.root, two.head);
    expect([
      landable(factsFor(none.head), { root: none.root }).reasons[0].startsWith("no commit between"),
      landable(factsFor(two.head), { root: two.root }).reasons[0].includes("name 2 tasks"),
    ]).toEqual([true, true]);
  });

  // @guard build/landable
  it("refuses malformed facts, naming each field, never answering yes", () => {
    expect(factsProblems({ number: "12", base_ref: "", head_ref: "t", head_sha: "abc", result: 1 })).toEqual([
      "number must be a positive integer",
      "base_ref must be a non-empty text",
      "head_sha must be a 40-character hex commit",
      "result must be the check's conclusion (a non-empty text) or null",
    ]);
    const { root, head } = taskPullRepo();
    write(root, { ".factory/facts.json": { ...factsFor(head), head_sha: "abc" } });
    const r = cli(root, ["landable", "--pr", "12", "--facts", ".factory/facts.json"]);
    expect([r.code, r.out.includes("head_sha must be a 40-character hex commit"), r.out.includes("landable: yes")]).toEqual([
      1,
      true,
      false,
    ]);
  });

  it("refuses facts of another pull request than --pr", () => {
    const { root, head } = taskPullRepo();
    write(root, { ".factory/facts.json": factsFor(head) });
    const r = cli(root, ["landable", "--pr", "13", "--facts", ".factory/facts.json"]);
    expect([r.code, r.out.includes("is the facts of pull request 12, not 13")]).toEqual([1, true]);
  });
});

const MAIN_RULE =
  "main does not require a pull request: add a rule that requires a pull request before merging to main (a ruleset or branch protection; docs/runbooks/setup-checklist.md)";
/** The facts of a build's pull request into dev, over `o`. */
const landingFacts = (head, o = {}) => ({
  number: 20,
  base_ref: "dev",
  head_ref: "b/900-fixture",
  head_sha: head,
  result: "success",
  default_protection: { pull_request: true },
  ...o,
});
const noEvidence = () => {
  throw new FactoryError("no evidence here");
};

describe("build: a finished build lands on dev only when it is finished", () => {
  // @guard build/lands-when-finished
  it("answers no when the head is not a spec's build branch, without reading a report", async () => {
    const r = await landing(landingFacts("f".repeat(40), { head_ref: "feature/x" }), { root: makeRepo(), evidence: noEvidence });
    expect(r).toEqual({
      landable: false,
      refused: false,
      kind: "landing",
      reasons: ["the head 'feature/x' is not the build branch of a spec (b/NNN-slug)"],
      notices: [NOT_CHECKED],
    });
  });

  // @guard build/lands-when-finished
  it("answers no when the head is not the build branch's tip, and when the report cannot be made", async () => {
    const { root, head, tip } = taskPullRepo();
    const r = await landing(landingFacts(head), { root, evidence: noEvidence });
    expect([r.landable, r.reasons]).toEqual([
      false,
      [
        `the head ${head.slice(0, 7)} is not the tip of b/900-fixture (${tip.slice(0, 7)}): the build branch is what lands, as it stands`,
        "the build's report cannot be made, so what it would list is not known: no evidence here",
      ],
    ]);
  });

  // @guard build/lands-when-finished
  it("answers no when the stop file is malformed, a stop like any other", async () => {
    const { root, tip } = taskPullRepo();
    write(root, { [`${DIR}/stop.json`]: "{" });
    git(root, "checkout", "-q", "b/900-fixture");
    const r = await landing(landingFacts(tip), { root, evidence: noEvidence });
    expect([r.landable, r.reasons.map((x) => x.split(" (")[0])]).toEqual([false, [`stopped: ${DIR}/stop.json is malformed`]]);
  });

  // @guard build/lands-when-finished
  it("never answers for a base that is not the landing branch, and refuses main first", async () => {
    const caught = await landing(landingFacts("f".repeat(40), { base_ref: "b/900-fixture" }), {
      root: makeRepo(),
      evidence: noEvidence,
    }).catch((e) => e);
    const main = await landing(landingFacts("f".repeat(40), { base_ref: "main" }), {
      root: "/nonexistent",
      evidence: noEvidence,
    });
    expect([caught instanceof FactoryError, caught.message, main.refused]).toEqual([
      true,
      "the base 'b/900-fixture' is not the landing branch 'dev'",
      true,
    ]);
  });

  it("refuses more than one --review-root for a task's pull request as a usage error", () => {
    const { root, head } = taskPullRepo();
    write(root, { ".factory/facts.json": factsFor(head) });
    const r = cli(root, ["landable", "--pr", "12", "--facts", ".factory/facts.json", "--review-root", ".", "--review-root", "."]);
    expect([r.code, r.out.includes("a task's pull request is read with one --review-root")]).toEqual([2, true]);
  });
});

describe("build: no landing while the default branch does not require a pull request", () => {
  // @guard build/main-needs-pull-request
  it("answers no, naming the missing rule, when default_protection is false", async () => {
    const facts = landingFacts("f".repeat(40), { head_ref: "feature/x", default_protection: { pull_request: false } });
    const r = await landing(facts, { root: makeRepo(), evidence: noEvidence });
    expect(r.reasons).toEqual([MAIN_RULE, "the head 'feature/x' is not the build branch of a spec (b/NNN-slug)"]);
  });

  // @guard build/main-needs-pull-request
  it("reads only a validated pull request rule as protected: rulesets, then classic protection", async () => {
    const asked = async (routes) => protectionOf(ghClient({ run: fakeGh(routes).run }), "main");
    expect([
      await asked({ "/rules/branches/main": [{ type: "deletion" }, { type: "pull_request", parameters: {} }] }),
      await asked({ "/rules/branches/main": [{ type: "deletion" }] }),
      await asked({ "/rules/branches/main": {}, "/branches/main/protection": { required_pull_request_reviews: {} } }),
      await asked({ "/branches/main/protection": { required_pull_request_reviews: null } }),
      await asked({ "/branches/main/protection": "pull_request" }),
      await asked({}),
    ]).toEqual([
      { pull_request: true },
      { pull_request: false },
      { pull_request: true },
      { pull_request: false },
      { pull_request: false },
      { pull_request: false },
    ]);
  });

  // @guard build/main-needs-pull-request
  it("asks for the default branch's protection only for a pull request into the landing branch", async () => {
    const sha = "e".repeat(40);
    const runs = {
      check_runs: [{ id: 1, name: "result", status: "completed", conclusion: "success", app: { slug: "github-actions" } }],
    };
    const routes = (base) => ({
      "/pulls/20": { number: 20, state: "open", base: { ref: base }, head: { ref: "b/900-fixture", sha } },
      [`/commits/${sha}/check-runs?check_name=result&per_page=100`]: runs,
      "/rules/branches/main": [{ type: "pull_request" }],
    });
    const dev = await pullFacts(ghClient({ run: fakeGh(routes("dev")).run }), 20, { landing: "dev", home: "main" });
    const task = await pullFacts(ghClient({ run: fakeGh(routes("b/900-fixture")).run }), 20, { landing: "dev", home: "main" });
    expect([dev.default_protection, task.default_protection]).toEqual([{ pull_request: true }, undefined]);
  });

  // @guard build/main-needs-pull-request
  it("refuses facts whose default_protection is in another shape", () => {
    expect([
      factsProblems(landingFacts("f".repeat(40), { default_protection: { pull_request: "yes" } })),
      factsProblems(landingFacts("f".repeat(40), { default_protection: true })),
      factsProblems(landingFacts("f".repeat(40), { default_protection: null })),
    ]).toEqual([
      ["default_protection must be { pull_request: true|false } or null"],
      ["default_protection must be { pull_request: true|false } or null"],
      [],
    ]);
  });
});

describe("build: pullFacts reads the pull request and its result check through gh", () => {
  const sha = "e".repeat(40);
  const runsPath = `/commits/${sha}/check-runs?check_name=result&per_page=100`;
  const pull = { number: 12, state: "open", base: { ref: "b/900-fixture" }, head: { ref: "t/900", sha } };
  const run = (id, status, conclusion, name = "result", slug = "github-actions") => ({
    id,
    name,
    status,
    conclusion,
    app: { slug },
  });

  it("answers failure when a run named result failed after one that succeeded", async () => {
    const f = fakeGh({
      "/pulls/12": pull,
      [runsPath]: { check_runs: [run(2, "completed", "failure"), run(1, "completed", "success")] },
    });
    expect(await pullFacts(ghClient({ run: f.run }), 12)).toEqual({
      number: 12,
      base_ref: "b/900-fixture",
      head_ref: "t/900",
      head_sha: sha,
      result: "failure",
    });
  });

  it("answers failure when a run named result failed before a later one succeeded: every run must succeed", async () => {
    const f = fakeGh({
      "/pulls/12": pull,
      [runsPath]: { check_runs: [run(1, "completed", "failure"), run(2, "completed", "success")] },
    });
    expect((await pullFacts(ghClient({ run: f.run }), 12)).result).toBe("failure");
  });

  it("answers null when the only run named result is another app's, and success for GitHub Actions' runs alone", async () => {
    const foreign = fakeGh({
      "/pulls/12": pull,
      [runsPath]: { check_runs: [run(1, "completed", "success", "result", "other-app")] },
    });
    const mixed = fakeGh({
      "/pulls/12": pull,
      [runsPath]: { check_runs: [run(1, "completed", "failure", "result", "other-app"), run(2, "completed", "success")] },
    });
    expect([
      (await pullFacts(ghClient({ run: foreign.run }), 12)).result,
      (await pullFacts(ghClient({ run: mixed.run }), 12)).result,
    ]).toEqual([null, "success"]);
  });

  it("refuses a pull request that is not open, naming its state", async () => {
    const f = fakeGh({ "/pulls/12": { ...pull, state: "closed" }, [runsPath]: { check_runs: [run(1, "completed", "success")] } });
    const caught = await pullFacts(ghClient({ run: f.run }), 12).catch((e) => e);
    expect([caught instanceof FactoryError, caught.message]).toEqual([true, "pull request 12 is closed, not open"]);
  });

  it("answers null for a run still in progress, and for no run named result", async () => {
    const running = fakeGh({ "/pulls/12": pull, [runsPath]: { check_runs: [run(1, "in_progress", null)] } });
    const other = fakeGh({ "/pulls/12": pull, [runsPath]: { check_runs: [run(1, "completed", "success", "results")] } });
    expect([
      (await pullFacts(ghClient({ run: running.run }), 12)).result,
      (await pullFacts(ghClient({ run: other.run }), 12)).result,
    ]).toEqual([null, null]);
  });

  it("refuses a pull request or check runs in another shape, naming the request", async () => {
    const badPull = fakeGh({ "/pulls/12": { number: 12, base: {} } });
    const badRuns = fakeGh({ "/pulls/12": pull, [runsPath]: { check_runs: [{ id: "1" }] } });
    const noApp = fakeGh({ "/pulls/12": pull, [runsPath]: { check_runs: [{ ...run(1, "completed", "success"), app: null }] } });
    const noState = fakeGh({ "/pulls/12": { ...pull, state: undefined } });
    const a = await pullFacts(ghClient({ run: badPull.run }), 12).catch((e) => e);
    const b = await pullFacts(ghClient({ run: badRuns.run }), 12).catch((e) => e);
    const c = await pullFacts(ghClient({ run: noApp.run }), 12).catch((e) => e);
    const d = await pullFacts(ghClient({ run: noState.run }), 12).catch((e) => e);
    expect([a, b, c, d].map((e) => [e instanceof FactoryError, e.message.split(" did not answer")[0]])).toEqual([
      [true, "gh api /pulls/12"],
      [true, `gh api /commits/${sha}/check-runs`],
      [true, `gh api /commits/${sha}/check-runs`],
      [true, "gh api /pulls/12"],
    ]);
  });
});

describe("build: report", () => {
  it("reports a plan that cannot be compared with the approved one as a difference, never as none", () => {
    const root = approvedRepo({ plan_hash: `sha256:${"a".repeat(64)}` });
    const r = cli(root, ["report", "900", "--evidence", ".factory/evidence.json", "--json"]);
    const json = JSON.parse(r.stdout);
    expect([r.code, json.differences.filter((d) => d.kind === "plan-changed").map((d) => d.detail.split(":")[0])]).toEqual([
      1,
      ["the approved plan could not be read"],
    ]);
  });

  it("refuses without an approval that covers a plan, as next does", () => {
    const r = cli(approvedRepo({}), ["report", "900", "--evidence", ".factory/evidence.json"]);
    expect([r.code, r.out.includes("does not cover a plan (its record has no plan_hash)")]).toEqual([1, true]);
  });

  it("refuses a --pull-url that is not a GitHub pull request as a usage error", () => {
    const r = cli(approvedRepo({}), ["report", "900", "--pull-url", "https://example.com/x"]);
    expect([r.code, r.out.includes("--pull-url must be a GitHub pull request URL")]).toEqual([2, true]);
  });
});

describe("build: report --notify, the owner's message (spec 092)", () => {
  const NDIR = "specs/123-notify";
  const URL_OK = "https://claude.ai/artifact/fixture";
  /** Spec 123 with `page` as page.json (null: none), on the branch "pr" (no build branch unless `build`). */
  function notifyRepo({ page = { url: URL_OK }, title = "Notify fixture", build = false, devAt = null } = {}) {
    const root = makeRepo({
      ...specFiles("123", { slug: "notify", title }),
      ...(page === null ? {} : { [`${NDIR}/page.json`]: page }),
    });
    if (build) {
      git(root, "checkout", "-q", "-b", "b/123-notify");
      commit(root, { "app/src/hello.ts": "export const x = 1;\n" }, "build\n\nSpec: 123\nTask: 123/T-001");
    }
    if (devAt) git(root, "update-ref", "refs/remotes/origin/dev", devAt);
    return root;
  }

  it("makes any text one plain line", () => {
    expect([oneLine("a\nb\r\n\tc\u2028d\u0007"), oneLine("  x  ")]).toEqual(["a b c d", "x"]);
  });

  it("reads the page's address only when page.json is an object with an https url", () => {
    const answers = [
      { url: URL_OK },
      { url: "http://claude.ai/artifact/x" },
      { url: "https://claude.ai/a b" },
      { url: 7 },
      ["https://claude.ai/x"],
      "{ nope",
      null,
    ].map((page) => pageAddress(notifyRepo({ page }), NDIR));
    expect(answers).toEqual([
      { url: URL_OK },
      { missing: `${NDIR}/page.json has no https address in url` },
      { missing: `${NDIR}/page.json has no https address in url` },
      { missing: `${NDIR}/page.json has no url` },
      { missing: `${NDIR}/page.json has no url` },
      { missing: `${NDIR}/page.json is not valid JSON` },
      { missing: `${NDIR}/page.json is missing` },
    ]);
  });

  it("says there is no result page, and prints a title with a newline as one line", () => {
    const root = notifyRepo({ page: null, title: '"Two\\nlines"' });
    expect(notifyLines(root, "123")).toEqual([
      "spec 123: Two lines",
      "not landed: there is no build branch b/123-notify yet",
      `no result page: ${NDIR}/page.json is missing`,
    ]);
  });

  it("says where a build stands that has not landed: origin's dev missing, or the tip not on it", () => {
    const noDev = notifyRepo({ build: true });
    const behind = notifyRepo({ build: true, devAt: "main" });
    const tip = git(behind, "rev-parse", "HEAD").trim().slice(0, 7);
    expect([notifyLines(noDev, "123")[1], notifyLines(behind, "123")[1]]).toEqual([
      "not landed: origin/dev is not in this repository (git fetch origin)",
      `not landed: b/123-notify (${tip}) is not on origin/dev yet`,
    ]);
  });

  it("says a stop before a landing, and a malformed stop as a stop", () => {
    const stopped = notifyRepo({ build: true, devAt: "HEAD" });
    write(stopped, {
      [`${NDIR}/stop.json`]: { spec: "123", reason: "review-limit", task: "T-001", detail: "x", at: "2026-01-01T00:00:00.000Z" },
    });
    const malformed = notifyRepo({ build: true, devAt: "HEAD" });
    write(malformed, { [`${NDIR}/stop.json`]: "{" });
    expect([notifyLines(stopped, "123")[1], notifyLines(malformed, "123")[1]]).toEqual([
      "stopped: review-limit at T-001",
      `stopped: ${NDIR}/stop.json is malformed`,
    ]);
  });

  it("prints the lines and exits 0, refusing --notify with another option as usage", async () => {
    const root = notifyRepo({ build: true, devAt: "HEAD" });
    const log = [];
    const err = [];
    const out = { log: (x) => log.push(x), err: (x) => err.push(x) };
    const ok = await runReport(root, ["123", "--notify"], out);
    const bad = await runReport(root, ["123", "--notify", "--json"], out);
    expect([ok, log, bad, err[0].split("\n")[0]]).toEqual([
      0,
      [["spec 123: Notify fixture", "landed on dev", `result page: ${URL_OK}`].join("\n")],
      2,
      "report: --notify takes no other option (got --json)",
    ]);
  });
});

describe("build: resultOf reads CI's result on one commit through gh (spec 092)", () => {
  const sha = "c".repeat(40);
  const runsPath = `/commits/${sha}/check-runs?check_name=result&per_page=100`;
  const cr = (status, conclusion, slug = "github-actions") => ({ id: 1, name: "result", status, conclusion, app: { slug } });

  it("answers success, a failure's conclusion, null while running, and null for another app's run", async () => {
    const answers = [];
    for (const runs of [
      [cr("completed", "success")],
      [cr("completed", "success"), cr("completed", "timed_out")],
      [cr("in_progress", null)],
      [cr("completed", "success", "other-app")],
    ])
      answers.push(await resultOf(ghClient({ run: fakeGh({ [runsPath]: { check_runs: runs } }).run }), sha));
    expect(answers).toEqual(["success", "timed_out", null, null]);
  });
});
