// Unit and guard tests for factory/promotion.mjs (`factory promotion`, spec 092). The rule is build/promotion-ready (in
// build.mjs's RULES); the end-to-end cases through the CLI are in acceptance-092.test.mjs. No test reaches the network: the
// `gh` runner is a fake that answers the real `gh api` arguments.
import { describe, expect, it } from "vitest";
import { commit, git, makeRepo, write } from "./helpers.mjs";
import { promotionFactsProblems, runPromotion, specsBetween } from "../promotion.mjs";
import { FactoryError } from "../lib/repo.mjs";

/** A repository with origin/main at the base and origin/dev holding `onDev` (messages); `mainAhead` adds a commit to main. */
function repo({ onDev = ["build\n\nSpec: 123\nTask: 123/T-001"], mainAhead = false, origin = ["main", "dev"] } = {}) {
  const root = makeRepo();
  git(root, "checkout", "-q", "-b", "dev", "main");
  onDev.forEach((m, k) => commit(root, { [`app/src/d${k}.ts`]: `export const d${k} = ${k};\n` }, m));
  if (mainAhead) {
    git(root, "checkout", "-q", "main");
    commit(root, { "app/src/hotfix.ts": "export const h = 1;\n" }, "fix: main only");
  }
  for (const b of origin) git(root, "update-ref", `refs/remotes/origin/${b}`, b);
  return { root, dev: git(root, "rev-parse", "dev").trim(), main: git(root, "rev-parse", "main").trim() };
}

/** runPromotion with captured output: { code, log, err }. */
async function run(root, args, deps = {}) {
  const log = [];
  const err = [];
  const code = await runPromotion(root, args, { log: (s) => log.push(s), err: (s) => err.push(s) }, deps);
  return { code, log: log.join("\n"), err: err.join("\n") };
}

/** Run with a facts file whose result on dev's head is `result`. */
async function withFacts(r, result, args = []) {
  write(r.root, { ".factory/facts.json": { branch: "dev", head_sha: r.dev, result } });
  return run(r.root, ["--facts", ".factory/facts.json", ...args]);
}

/** A fake gh answering only the check runs of `sha`. */
function fakeGh(sha, answer) {
  const calls = [];
  const runGh = (args) => {
    calls.push(args.at(-1));
    if (args.at(-1) === `repos/{owner}/{repo}/commits/${sha}/check-runs?check_name=result&per_page=100`)
      return JSON.stringify(answer);
    throw Object.assign(new Error("gh failed"), { status: 1, stderr: "HTTP 404: Not Found" });
  };
  return { calls, run: runGh };
}
const checkRun = (conclusion, slug = "github-actions") => ({
  id: 1,
  name: "result",
  status: "completed",
  conclusion,
  app: { slug },
});

describe("promotion: ready only when result passed and dev contains main", () => {
  // @guard build/promotion-ready
  it("exits 1 when result failed on dev's head, though dev contains main", async () => {
    const r = repo();
    const out = await withFacts(r, "failure");
    expect([out.code, out.err.split("\n").filter((l) => l.startsWith("  x ")).length, out.log]).toEqual([1, 1, ""]);
  });

  // @guard build/promotion-ready
  it("exits 1 when result is missing or still running on dev's head", async () => {
    const r = repo();
    const out = await withFacts(r, null);
    expect(out.err.split("\n").filter((l) => l.startsWith("  x "))).toEqual([
      `  x result did not pass on dev's head ${r.dev.slice(0, 7)} (missing or still running): wait for CI's result on dev, then run promotion again`,
    ]);
    expect(out.code).toBe(1);
  });

  // @guard build/promotion-ready
  it("exits 1 when main's head is not in dev, though result passed", async () => {
    const r = repo({ mainAhead: true });
    const out = await withFacts(r, "success");
    expect([
      out.code,
      out.err
        .split("\n")
        .filter((l) => l.startsWith("  x "))
        .map((l) => l.split(":")[0]),
    ]).toEqual([1, [`  x dev does not contain main's head ${r.main.slice(0, 7)}`]]);
  });

  it("says both reasons, one line each, when both hold", async () => {
    const r = repo({ mainAhead: true });
    const out = await withFacts(r, "cancelled");
    expect([out.code, out.err.split("\n").filter((l) => l.startsWith("  x ")).length]).toEqual([1, 2]);
  });

  it("prints ready, the specs, the result, the containment and that it merges nothing, and exits 0", async () => {
    const r = repo();
    const out = await withFacts(r, "success");
    expect([out.code, out.log.split("\n")]).toEqual([
      0,
      [
        "promotion: ready (dev to main)",
        "  spec 123: T-001",
        `  result passed on dev's head ${r.dev.slice(0, 7)}`,
        `  dev contains main's head ${r.main.slice(0, 7)}`,
        "  note: this merges nothing; a person opens and merges the pull request from dev to main",
      ],
    ]);
  });

  it("says there is no spec when dev has nothing main lacks, and is still ready", async () => {
    const r = repo({ onDev: [] });
    const out = await withFacts(r, "success");
    expect([out.code, out.log.split("\n")[1]]).toEqual([
      0,
      "  no spec: origin/dev has no commit with a Spec: trailer that origin/main lacks",
    ]);
  });

  it("prints the whole answer as JSON with --json", async () => {
    const r = repo();
    const out = await withFacts(r, "success", ["--json"]);
    expect(JSON.parse(out.log)).toEqual({
      ready: true,
      default: "main",
      landing: "dev",
      default_head: r.main,
      landing_head: r.dev,
      specs: [{ spec: "123", tasks: ["T-001"] }],
      review: { specs: { 123: { changes: [], aside: [], page: null } }, tests: [] },
      result: "success",
      contains: true,
      reasons: [],
    });
  });

  it("moves no branch: main, dev and their origin refs are where they were", async () => {
    const r = repo({ mainAhead: true });
    const refs = () => git(r.root, "for-each-ref", "--format=%(refname) %(objectname)");
    const before = refs();
    await withFacts(r, "success");
    expect(refs()).toBe(before);
  });
});

describe("promotion: the specs and tasks on dev that main lacks", () => {
  it("reads qualified tasks, an unqualified one on a commit with one spec, and leaves out what it cannot attribute", () => {
    const r = repo({
      onDev: [
        "a\n\nSpec: 123\nTask: 123/T-002",
        "b\n\nSpec: 124\nTask: T-001",
        "c\n\nSpec: 125\nSpec: 126\nTask: T-003",
        "d\n\nSpec: 127\nTask: 999/T-004",
        "e\n\nSpec: next\nTask: T-005",
        "f\n\nSpec: 1\nTask: 001/T-001, 001/T-002",
      ],
    });
    expect(specsBetween(r.root, "origin/main", "origin/dev")).toEqual([
      { spec: "001", tasks: ["T-001", "T-002"] },
      { spec: "123", tasks: ["T-002"] },
      { spec: "124", tasks: ["T-001"] },
      { spec: "125", tasks: [] },
      { spec: "126", tasks: [] },
      { spec: "127", tasks: [] },
    ]);
  });

  it("does not count a spec main already has", () => {
    const r = repo({ onDev: ["a\n\nSpec: 123\nTask: 123/T-001"] });
    git(r.root, "update-ref", "refs/remotes/origin/main", "dev");
    expect(specsBetween(r.root, "origin/main", "origin/dev")).toEqual([]);
  });
});

describe("promotion: the facts and GitHub", () => {
  it("validates the facts file, naming each field", () => {
    expect([
      promotionFactsProblems({ branch: "dev", head_sha: "a".repeat(40), result: null }),
      promotionFactsProblems({ branch: "", head_sha: "abc", result: "" }),
      promotionFactsProblems([]),
    ]).toEqual([
      [],
      [
        "branch must be a non-empty text",
        "head_sha must be a 40-character hex commit",
        "result must be the check's conclusion (a non-empty text) or null",
      ],
      ["the facts must be a JSON object"],
    ]);
  });

  it("refuses facts of another commit than dev's head, and of another branch", async () => {
    const r = repo();
    write(r.root, { ".factory/other.json": { branch: "dev", head_sha: "f".repeat(40), result: "success" } });
    write(r.root, { ".factory/main.json": { branch: "main", head_sha: r.dev, result: "success" } });
    const a = await run(r.root, ["--facts", ".factory/other.json"]).catch((e) => e);
    const b = await run(r.root, ["--facts", ".factory/main.json"]).catch((e) => e);
    expect([a instanceof FactoryError, a.message, b instanceof FactoryError, b.message]).toEqual([
      true,
      `.factory/other.json is the facts of fffffff, not of the landing branch's head ${r.dev.slice(0, 7)}`,
      true,
      ".factory/main.json is the facts of branch 'main', not of the landing branch 'dev'",
    ]);
  });

  it("reads result through gh when there is no --facts: GitHub Actions' success is a pass, another app's is not", async () => {
    const r = repo();
    const ours = fakeGh(r.dev, { check_runs: [checkRun("success")] });
    const theirs = fakeGh(r.dev, { check_runs: [checkRun("success", "other-app")] });
    const a = await run(r.root, [], { run: ours.run });
    const b = await run(r.root, [], { run: theirs.run });
    expect([a.code, b.code, ours.calls]).toEqual([
      0,
      1,
      [`repos/{owner}/{repo}/commits/${r.dev}/check-runs?check_name=result&per_page=100`],
    ]);
  });

  it("refuses GitHub's answer when it is not a list of check runs", async () => {
    const r = repo();
    const bad = fakeGh(r.dev, { check_runs: [{ name: "result" }] });
    const e = await run(r.root, [], { run: bad.run }).catch((x) => x);
    expect([e instanceof FactoryError, e.message.startsWith(`gh api /commits/${r.dev}/check-runs did not answer`)]).toEqual([
      true,
      true,
    ]);
  });

  it("refuses when dev or main is not in the repository as origin has it, with the fetch to run", async () => {
    const r = repo({ origin: ["main"] });
    const e = await run(r.root, ["--json"], { run: fakeGh(r.dev, { check_runs: [] }).run }).catch((x) => x);
    expect([e instanceof FactoryError, e.message, e.fix]).toEqual([
      true,
      "origin/dev is not in this repository",
      "Fetch it: git fetch origin dev.",
    ]);
  });

  it("answers usage errors with exit 2", async () => {
    const r = repo();
    const outs = await Promise.all([run(r.root, ["--facts"]), run(r.root, ["--json", "--json"]), run(r.root, ["main"])]);
    expect(outs.map((o) => [o.code, o.err.split("\n")[0]])).toEqual([
      [2, "promotion: --facts needs a value"],
      [2, "promotion: --json is given twice"],
      [2, "promotion: unexpected argument 'main'"],
    ]);
  });
});
