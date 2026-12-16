// Acceptance tests for spec 089: writes to the data branch give up on a remote that does not answer, and a retried write
// never writes twice. Run against a local bare remote that stands in for GitHub, so the real fetch, commit and push run.
// @feature OPS-099 Writing to the data branch gives up on a remote that does not answer, instead of waiting forever
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { git, makeRepo } from "./helpers.mjs";
import { buildLine, publishFile, pushLines } from "../metrics.mjs";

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
