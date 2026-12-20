// Unit and guard tests for factory/build.mjs (`factory next`, `factory stop`) and factory/lib/gh.mjs. Guards are tagged
// @guard build/<rule>; the end-to-end cases through the CLI are in acceptance-091.test.mjs. No test reaches the network:
// the `gh` runner is a fake that answers the real `gh api` arguments.
import { describe, expect, it } from "vitest";
import { cli, commit, git, makeRepo, read, specFiles, write } from "./helpers.mjs";
import { RULES, STOP_REASONS, buildBranch, globsShare, mergedTasks, nextTasks, readStop, runStop, specPulls } from "../build.mjs";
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
    expect(RULES).toEqual(["plan-covered", "stop-blocks"]);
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
      `gh api /commits/${sha}/pulls did not answer a list of pull requests with positive integer numbers`,
    ]);
  });
});
