// The Claude Code hooks, fed real hook JSON on stdin (stdin closed afterwards), as Claude Code runs them.
// Negative tests tagged @guard hook/<hook>/<rule>.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, commit, makeRepo, write, humanEnv } from "./helpers.mjs";

const HOOK = (name) => path.join(REPO, ".claude/hooks", name);

function runHook(name, input, opts = {}) {
  const r = spawnSync(process.execPath, [HOOK(name)], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
    cwd: opts.cwd ?? REPO,
    env: humanEnv(opts.env ?? {}),
    timeout: 120_000,
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe("the registered hooks", () => {
  // @ac 095/AC-001
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("are post-edit-check after an edit and stop-verify on stop, and nothing else", () => {
    const settings = JSON.parse(readFileSync(path.join(REPO, ".claude/settings.json"), "utf8"));
    const registered = Object.entries(settings.hooks).flatMap(([event, groups]) =>
      groups.flatMap((g) =>
        g.hooks.map((h) => `${event}:${/\.claude\/hooks\/([\w.-]+)\.mjs/.exec(h.command)?.[1] ?? h.command}`),
      ),
    );
    expect(registered.sort()).toEqual(["PostToolUse:post-edit-check", "Stop:stop-verify"]);
  });

  // @ac 095/AC-001
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("have no guard-paths hook, so an edit of product code with no active task is not blocked", () => {
    expect(existsSync(path.join(REPO, ".claude/hooks/guard-paths.mjs"))).toBe(false);
    const settings = readFileSync(path.join(REPO, ".claude/settings.json"), "utf8");
    expect(settings).not.toContain("PreToolUse");
  });
});

describe("stop-verify hook", () => {
  const stop = (root, extra = {}) => ({
    session_id: "s",
    transcript_path: "/dev/null",
    cwd: root,
    hook_event_name: "Stop",
    stop_hook_active: false,
    ...extra,
  });
  const failingTypecheck = {
    "package.json": {
      name: "f",
      private: true,
      type: "module",
      scripts: { typecheck: "node -e \"console.error('src/a.ts(1,1): error TS2322'); process.exit(1)\"" },
    },
  };

  /** A fixture whose vitest records its arguments, with a changed source file that an integration test covers. */
  function withRecordingVitest() {
    const root = makeRepo({
      "package.json": { name: "f", private: true, type: "module" },
      "app/src/a.int.test.ts": "export {};\n",
    });
    const argsFile = path.join(root, "vitest-args.txt");
    write(root, {
      "node_modules/.bin/vitest": `#!/usr/bin/env node\nimport { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(argsFile)}, process.argv.slice(2).join(" ") + "\\n");\n`,
    });
    chmodSync(path.join(root, "node_modules/.bin/vitest"), 0o755);
    write(root, { "app/src/a.ts": "export const a = 1;\n" });
    return { root, argsFile };
  }

  // @ac 095/AC-002
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  // @guard hook/stop-verify/no-database-tests
  it("runs only the unit and factory projects when TEST_DATABASE_URL is not set", () => {
    const { root, argsFile } = withRecordingVitest();
    const env = { TEST_DATABASE_URL: "" };
    const r = runHook("stop-verify.mjs", stop(root), { cwd: root, env });
    expect(r.code).toBe(0);
    const args = readFileSync(argsFile, "utf8").trim();
    expect(args).toContain("related");
    expect(args).toContain("--project unit");
    expect(args).toContain("--project factory");
    expect(args).not.toContain("integration");
    expect(args).not.toContain("e2e");
  });

  // @ac 095/AC-002
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("adds the integration project when TEST_DATABASE_URL is set", () => {
    const { root, argsFile } = withRecordingVitest();
    const r = runHook("stop-verify.mjs", stop(root), { cwd: root, env: { TEST_DATABASE_URL: "postgres://x" } });
    expect(r.code).toBe(0);
    const args = readFileSync(argsFile, "utf8").trim();
    expect(args).toContain("--project integration");
    expect(args).not.toContain("e2e");
  });

  // @guard hook/stop-verify/checks-fail
  it("exits 2 with the failing check's output when the fast checks fail on changed files", () => {
    const root = makeRepo(failingTypecheck);
    write(root, { "app/src/a.ts": "export const a: number = 'x';\n" });
    const r = runHook("stop-verify.mjs", stop(root), { cwd: root });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("typecheck (npm run typecheck) failed:");
    expect(r.stderr).toContain("error TS2322");
  });

  it("exits 0 when nothing changed, and when the checks pass", () => {
    const root = makeRepo(failingTypecheck);
    expect(runHook("stop-verify.mjs", stop(root), { cwd: root }).code).toBe(0);
    const ok = makeRepo({ "package.json": { name: "f", private: true, scripts: { typecheck: "node -e 0" } } });
    write(ok, { "app/src/a.ts": "export const a = 1;\n" });
    expect(runHook("stop-verify.mjs", stop(ok), { cwd: ok }).code).toBe(0);
  });

  // @guard hook/stop-verify/loop-guard
  it("does not block again when Claude is already continuing because of a stop hook", () => {
    const root = makeRepo(failingTypecheck);
    write(root, { "app/src/a.ts": "export const a = 1;\n" });
    expect(runHook("stop-verify.mjs", stop(root), { cwd: root }).code).toBe(2);
    expect(runHook("stop-verify.mjs", stop(root, { stop_hook_active: true }), { cwd: root }).code).toBe(0);
  });
});

describe("post-edit-check hook", () => {
  it("formats the edited file and never blocks, reporting lint findings as additionalContext", () => {
    const root = makeRepo();
    commit(root, {});
    const file = path.join(REPO, "factory/test/.post-edit-fixture.tmp.mjs");
    // A file inside the real repo, so the repo's prettier and eslint run on it; removed afterwards.
    write(REPO, { "factory/test/.post-edit-fixture.tmp.mjs": "const   unused = 1\n" });
    try {
      const r = runHook("post-edit-check.mjs", {
        hook_event_name: "PostToolUse",
        tool_name: "Write",
        cwd: REPO,
        tool_input: { file_path: file, content: "" },
        tool_response: { filePath: file, type: "create" },
      });
      expect(r.code).toBe(0);
      const out = JSON.parse(r.stdout);
      expect(out.hookSpecificOutput.hookEventName).toBe("PostToolUse");
      expect(out.hookSpecificOutput.additionalContext).toContain("'unused' is assigned a value but never used");
      expect(runHook("post-edit-check.mjs", "garbage").code).toBe(0);
    } finally {
      write(REPO, { "factory/test/.post-edit-fixture.tmp.mjs": null });
    }
  });
});
