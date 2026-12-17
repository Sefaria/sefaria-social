// Acceptance tests for spec 089: writes to the data branch give up on a remote that does not answer, and a retried write
// never writes twice. Run against a local bare remote that stands in for GitHub, so the real fetch, commit and push run.
// @feature OPS-099 Writing to the data branch gives up on a remote that does not answer, instead of waiting forever
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { git, makeRepo, REPO } from "./helpers.mjs";
import { buildLine, publishFile, pushLines, runMetrics } from "../metrics.mjs";

const ENV = {
  GITHUB_REPOSITORY: "Sefaria/sefaria-social",
  GITHUB_WORKFLOW: "ci",
  GITHUB_RUN_ID: "101",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_SHA: "a".repeat(40),
};
const NOW = new Date("2026-11-23T01:00:00Z");

/** A clone with a bare `origin`, like an Actions checkout. */
function cloneWithRemote() {
  const work = makeRepo();
  const bare = mkdtempSync(path.join(tmpdir(), "metrics-remote-"));
  execFileSync("git", ["init", "-q", "--bare", bare]);
  git(work, "remote", "add", "origin", bare);
  git(work, "push", "-q", "origin", "main");
  return { work, bare };
}

const bareGit = (bare, ...args) => execFileSync("git", ["--git-dir", bare, ...args], { encoding: "utf8" });
const commits = (bare) => Number(bareGit(bare, "rev-list", "--count", "factory-data").trim());
const jobsOn = (bare) =>
  bareGit(bare, "show", "factory-data:metrics/2026-11.jsonl")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l).job);

/**
 * A `git` that gives no answer: it sleeps `ms` before (or after) running the real git, for the named command, the first
 * `times` times it is asked. Everything else passes straight through, so the real fetch, commit and push still run.
 */
function slowGit({ cmd, ms, times = 99, when = "before" }) {
  const dir = mkdtempSync(path.join(tmpdir(), "slow-git-"));
  const bin = path.join(dir, "git");
  const fixture = path.join(REPO, "factory/test/fixtures/slow-git.mjs");
  writeFileSync(
    bin,
    `#!/bin/sh\nexec "${process.execPath}" "${fixture}" "${path.join(dir, "count")}" ${cmd} ${ms} ${times} ${when} "$@"\n`,
  );
  chmodSync(bin, 0o755);
  return bin;
}
const hasBranch = (bare) => bareGit(bare, "for-each-ref", "refs/heads/factory-data").trim() !== "";
const line = (job) => buildLine({ job, result: "success" }, ENV, NOW);

describe("spec 089: a write gives up on a remote that does not answer", () => {
  // @ac 089/AC-001
  it("stops a remote command at its limit and names the command and the seconds", () => {
    const { work, bare } = cloneWithRemote();
    pushLines(work, [line("static")], { attempts: 1 });
    const r = pushLines(work, [line("unit")], {
      attempts: 1,
      gitBin: slowGit({ cmd: "fetch", ms: 20_000 }),
      limits: { fetch: 400 },
    });
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(true);
    expect(r.error).toContain("timed out: git fetch gave no answer in 0.4 s");
    expect(jobsOn(bare)).toEqual(["static"]);
  });

  // @ac 089/AC-002
  it("tries again after a timed-out command and succeeds when the next attempt is answered", () => {
    const { work, bare } = cloneWithRemote();
    pushLines(work, [line("static")], { attempts: 1 });
    const r = pushLines(work, [line("unit")], {
      attempts: 3,
      gitBin: slowGit({ cmd: "push", ms: 20_000, times: 1 }),
      limits: { push: 1500 },
    });
    expect(r).toMatchObject({ ok: true, attempt: 2, timedOut: false });
    expect(jobsOn(bare)).toEqual(["static", "unit"]);
  });

  // @ac 089/AC-003
  it("ends within the total when every attempt times out, says so, and exits 1, or 0 under --soft", async () => {
    const { work, bare } = cloneWithRemote();
    const write = { gitBin: slowGit({ cmd: "ls-remote", ms: 20_000 }), limits: { lsRemote: 300, total: 1200 } };
    const started = Date.now();
    const r = pushLines(work, [line("static")], write);
    const elapsed = Date.now() - started;
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(true);
    expect(r.error).toContain("timed out: git ls-remote gave no answer in");
    expect(r.error).toContain("limit 1.2 s");
    expect(elapsed).toBeLessThan(4000);
    expect(hasBranch(bare)).toBe(false);

    const run = async (args) => {
      const said = { log: [], err: [] };
      const code = await runMetrics(work, args, { log: (s) => said.log.push(s), err: (s) => said.err.push(s) }, ENV, write);
      return { code, log: said.log.join("\n"), err: said.err.join("\n") };
    };
    const hard = await run(["record", "--job", "static", "--result", "success"]);
    expect(hard.code).toBe(1);
    expect(hard.err).toContain("could not push 1 line(s) to factory-data: timed out: git ls-remote gave no answer");
    expect(hard.err).toContain("it is not known whether the lines reached the branch");
    const soft = await run(["record", "--job", "static", "--result", "success", "--soft"]);
    expect(soft.code).toBe(0);
    expect(soft.err).toBe("");
    expect(soft.log).toContain("warning: metrics: could not push 1 line(s) to factory-data: timed out: git ls-remote");
    expect(hasBranch(bare)).toBe(false);
  });

  // @ac 089/AC-004
  it("writes what it wrote before, in one attempt, when the remote answers every command", () => {
    const { work, bare } = cloneWithRemote();
    const first = pushLines(work, [line("static")]);
    expect(first).toMatchObject({ ok: true, attempt: 1, created: true, timedOut: false, files: ["metrics/2026-11.jsonl"] });
    const second = pushLines(work, [line("unit")]);
    expect(second).toMatchObject({ ok: true, attempt: 1, created: false, timedOut: false });
    expect(bareGit(bare, "show", "factory-data:metrics/2026-11.jsonl")).toBe(
      `${JSON.stringify(line("static"))}\n${JSON.stringify(line("unit"))}\n`,
    );
    expect(commits(bare)).toBe(2);
  });
});

describe("spec 089: a retried write never writes twice", () => {
  // @ac 089/AC-005
  it("does not append metrics lines the data branch already holds, and reports the write as done", () => {
    const { work, bare } = cloneWithRemote();
    const lines = [
      buildLine({ job: "static", result: "success" }, ENV, NOW),
      buildLine({ job: "unit", result: "failure" }, ENV, NOW),
    ];
    expect(pushLines(work, lines, { attempts: 1 })).toMatchObject({ ok: true, attempt: 1 });
    const before = commits(bare);
    // The retry of a push that landed although the client gave up: the same lines, against the same remote.
    const again = pushLines(work, lines, { attempts: 1 });
    expect(again).toMatchObject({ ok: true, unchanged: true, files: ["metrics/2026-11.jsonl"] });
    expect(jobsOn(bare)).toEqual(["static", "unit"]);
    expect(commits(bare)).toBe(before);
  });

  // @ac 089/AC-006
  it("makes no new commit when the data branch already holds the file with the same content", () => {
    const { work, bare } = cloneWithRemote();
    const f = path.join(mkdtempSync(path.join(tmpdir(), "m-")), "retro.md");
    writeFileSync(f, "# Retro 2026-W48\n");
    expect(publishFile(work, f, "retros/2026-W48.md", { attempts: 1 })).toMatchObject({ ok: true, attempt: 1 });
    const before = commits(bare);
    const again = publishFile(work, f, "retros/2026-W48.md", { attempts: 1 });
    expect(again).toMatchObject({ ok: true, unchanged: true, files: ["retros/2026-W48.md"] });
    expect(commits(bare)).toBe(before);
    expect(bareGit(bare, "show", "factory-data:retros/2026-W48.md")).toBe("# Retro 2026-W48\n");
  });
});
