// The CI spec gate (plan 5.4): for each rule, a fixture repo that breaks it and an assertion that the gate goes red.
// Tagged @guard gate/<rule>; `factory doctor` fails if a gate rule has no such test.
import { describe, expect, it } from "vitest";
import { BUILT_FEATURE, cli, commit, git, humanEnv, makeRepo, read, specFiles, write } from "./helpers.mjs";
import { RECORDER, formatRecord } from "../approval.mjs";
import { contentHash } from "../lib/spec.mjs";

const gate = (root) => cli(root, ["gate", "--base", "main"]);
/** The gate as CI runs it: approval must be checked. `signals` (comments and reviews of the pull request) is the evidence. */
function gateCi(root, signals) {
  const args = ["gate", "--base", "main"];
  if (signals) {
    write(root, {
      ".factory/evidence.json": {
        pulls: [{ number: 7, url: PULL, author: "owner-one", comments: signals, reviews: [] }],
      },
    });
    args.push("--approval-evidence", ".factory/evidence.json");
  }
  return cli(root, args, humanEnv({ CI: "true" }));
}
const PULL = "https://example.test/fixture/pull/7";
const OWNERS = { "factory/owners.json": { owners: ["owner-one"] } };
const hash001 = (root) => contentHash(read(root, "specs/001-hello/spec.md"), read(root, "specs/001-hello/acceptance.feature"));
/** An owner's approval comment for spec 001 and the workflow's record of it at `hash`. */
const approved = (hash, id = 11) => [
  {
    kind: "comment",
    id,
    url: `${PULL}#issuecomment-${id}`,
    login: "owner-one",
    type: "User",
    via_app: null,
    body: "approve spec 001",
    created_at: "2026-01-02T10:00:00Z",
    updated_at: "2026-01-02T10:00:00Z",
  },
  {
    kind: "comment",
    id: id + 1000,
    url: `${PULL}#issuecomment-${id + 1000}`,
    login: RECORDER.login,
    type: RECORDER.type,
    via_app: "github-actions",
    body: formatRecord({ spec: "001", hash, by: "owner-one", source: "comment", source_id: id, commit: "c".repeat(40) }),
    created_at: "2026-01-02T10:00:05Z",
    updated_at: "2026-01-02T10:00:05Z",
  },
];
const TRAILERS = "\n\nSpec: 001\nTask: T-001";
const HELLO = {
  "app/src/hello.ts": "export const hello = 'hello';\n",
  "app/src/hello.test.ts": "// @feature HOST-001 Hello feature\n",
};

/** Add spec 001 on the PR branch, approved (unless draft) and compiled, and return the root. */
function withSpec(root, { draft = false, specOpts = {} } = {}) {
  write(root, specFiles("001", specOpts));
  if (!draft) expect(cli(root, ["approve", "001", "--by", "owner@example.org"]).code).toBe(0);
  expect(cli(root, ["compile", "001", ...(draft ? ["--draft"] : [])]).code).toBe(0);
  return root;
}

/** Mark HOST-001 built in the atlas with a changelog line (what the PR completing T-001 does). */
const ATLAS_BUILT = {
  "docs/features/features.json": { $comment: "atlas", features: [BUILT_FEATURE()] },
  "docs/features/CHANGELOG.md": "# Feature changelog\n\n- HOST-001 Hello feature: built.\n",
};

describe("gate: lanes that need no spec", () => {
  it("passes a docs-only PR as housekeeping", () => {
    const root = makeRepo();
    commit(root, { "docs/notes.md": "# notes\n", "app/src/features/x/README.md": "# x\n" });
    const r = gate(root);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("lane: housekeeping");
  });

  // @guard gate/housekeeping
  it("does not treat product code, CLAUDE.md or spec files riding along with docs as housekeeping", () => {
    const root = makeRepo();
    commit(root, { "docs/notes.md": "# notes\n", "CLAUDE.md": "# changed\n" });
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("no 'Spec:' trailer");
    expect(r.stderr).toContain("protected path(s): CLAUDE.md");
  });

  it("passes a small edit to an existing file in the trivial lane, with a notice", () => {
    const root = makeRepo();
    commit(root, { "app/src/existing.ts": read(root, "app/src/existing.ts").replace("v1 = 1", "v1 = 100") });
    const r = gate(root);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("notice: trivial lane: 2 changed line(s)");
  });

  // @guard gate/trivial-lane
  it.each([
    ["a new file", { "app/src/new.ts": "export const n = 1;\n" }, "new file(s): app/src/new.ts"],
    ["31+ changed lines", { "app/src/existing.ts": "export const all = 'replaced';\n" }, "changed lines (> 30)"],
    ["a protected path", { "factory/gate.mjs": "// edited\n" }, "protected path(s): factory/gate.mjs"],
    [
      "a dependency change",
      { "package.json": { name: "fixture", private: true, type: "module", dependencies: { leftpad: "1.0.0" } } },
      "dependency change: package.json",
    ],
  ])("refuses %s outside the trivial lane without a spec", (_name, files, why) => {
    const root = makeRepo();
    commit(root, files);
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("x no 'Spec:' trailer on any commit in this PR");
    expect(r.stderr).toContain(why);
  });

  it("passes a spec-only PR and says a code owner must approve it", () => {
    const root = makeRepo();
    commit(root, specFiles());
    const r = gate(root);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("lane: spec");
    expect(r.stdout).toContain("a human code owner approves it by commenting 'approve spec NNN' on the pull request");
  });

  // @guard gate/spec-pr
  it("refuses a spec-only PR whose spec is invalid or whose approval is by a bot", () => {
    const root = makeRepo();
    commit(root, {
      ...specFiles("001", { risk: "whatever" }),
      "specs/approvals.json": {
        "001": { by: "ci-bot@example.org", sha: `sha256:${"0".repeat(64)}`, at: "2026-01-01T00:00:00Z" },
      },
    });
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("spec 001 is not valid");
    expect(r.stderr).toContain("spec 001 approval is by 'ci-bot@example.org', a bot or agent identity");
  });
});

describe("gate: the full lane", () => {
  it("passes a new spec, approved by a human, with its first task built and the atlas updated", () => {
    const root = withSpec(makeRepo(), { specOpts: { completes: ["HOST-001"] } });
    commit(root, { ...HELLO, ...ATLAS_BUILT }, `feat: say hello${TRAILERS}`);
    const r = gate(root);
    expect(r.stdout).toContain("spec-gate: PASS (lane: full");
    expect(r.code).toBe(0);
  });

  it("reads Spec and Task before a separate co-author trailer block", () => {
    const root = withSpec(makeRepo());
    commit(
      root,
      HELLO,
      `feat: hello${TRAILERS}\n\nCo-authored-by: polylane[bot] <277585245+polylane[bot]@users.noreply.github.com>`,
    );
    const r = gate(root);
    expect(r.stdout).toContain("spec-gate: PASS (lane: full");
    expect(r.code).toBe(0);
  });

  it("does not read Spec and Task from a paragraph that also contains prose", () => {
    const root = withSpec(makeRepo());
    commit(
      root,
      HELLO,
      `feat: hello${TRAILERS}\nThis sentence makes the paragraph prose.\n\nCo-authored-by: polylane[bot] <277585245+polylane[bot]@users.noreply.github.com>`,
    );
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("x no 'Spec:' trailer on any commit in this PR");
  });

  // @guard gate/trailers
  it("refuses product code with no Spec: trailer, naming the fix", () => {
    const root = makeRepo();
    commit(root, { "app/src/ui/Unspecced.ts": "export const x = 1;\n" }, "feat: no spec");
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("x no 'Spec:' trailer on any commit in this PR");
    expect(r.stderr).toContain("fix: Build from a work order: run /build-task");
  });

  // @guard gate/trailers
  it("refuses a Spec: trailer without a Task: trailer", () => {
    const root = withSpec(makeRepo());
    commit(root, HELLO, "feat: hello\n\nSpec: 001");
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("x no 'Task:' trailer");
  });

  // @guard gate/spec-exists
  it("refuses a Spec: trailer naming a spec that does not exist", () => {
    const root = makeRepo();
    commit(root, HELLO, "feat: hello\n\nSpec: 042\nTask: T-001");
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Spec: 042 — spec 042 does not exist");
  });

  // @guard gate/workorder
  it("refuses a spec with no compiled work order", () => {
    const root = makeRepo();
    write(root, specFiles());
    commit(root, HELLO, `feat: hello${TRAILERS}`);
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("spec 001 has no work order (specs/001-hello/workorder.json)");
    expect(r.stderr).toContain("npm run factory -- compile 001");
  });

  // @guard gate/workorder
  it("refuses a stale work order (tasks.yaml edited after compiling)", () => {
    const root = withSpec(makeRepo());
    write(root, {
      "specs/001-hello/tasks.yaml": read(root, "specs/001-hello/tasks.yaml").replace("Say hello", "Say hello loudly"),
    });
    commit(root, HELLO, `feat: hello${TRAILERS}`);
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("workorder.json is stale: tasks.yaml changed after it was compiled");
  });

  // @guard gate/approved
  it("reports exactly 'spec 001 not approved' for a draft work order, and nothing else", () => {
    const root = withSpec(makeRepo(), { draft: true, specOpts: { completes: ["HOST-001"] } });
    commit(root, { ...HELLO, ...ATLAS_BUILT }, `feat: hello${TRAILERS}`);
    const r = gateCi(root);
    expect(r.code).toBe(1);
    const failures = r.stderr.split("\n").filter((l) => l.startsWith("  x "));
    expect(failures).toEqual(["  x spec 001 not approved"]);
    expect(r.stderr).toContain(
      "why: specs/approvals.json has no entry for 001; the work order was compiled with --draft. Approval on the pull request was not checked: the gate was given no evidence.",
    );
    expect(r.stderr).toContain("runs 'npm run factory -- approve 001 --by <their email>'");
  });

  // @guard gate/approved
  it("in CI, refuses a build whose approval on the pull request is for other content, is missing, or has no owners list", () => {
    const root = withSpec(makeRepo(OWNERS), { draft: true });
    commit(root, HELLO, `feat: hello${TRAILERS}`);
    expect(gateCi(root, approved(hash001(root))).code).toBe(0);
    const stale = gateCi(root, approved(`sha256:${"1".repeat(64)}`));
    expect(stale.code).toBe(1);
    expect(stale.stderr).toContain("On the pull request: its content changed since the approval by owner-one");
    const none = gateCi(root, []);
    expect(none.stderr).toContain("On the pull request: no code owner has commented 'approve spec 001' on its pull request.");
    const noOwners = withSpec(makeRepo(), { draft: true });
    commit(noOwners, { ...HELLO, ...OWNERS }, `feat: hello${TRAILERS}`);
    const r = gateCi(noOwners, approved(hash001(noOwners)));
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/On the pull request: factory\/owners\.json at [0-9a-f]{40} is missing\./);
  });

  it("refuses evidence that is missing, not JSON, or has no pulls", () => {
    const root = withSpec(makeRepo(OWNERS), { draft: true });
    commit(root, HELLO, `feat: hello${TRAILERS}`);
    const run = (file) => cli(root, ["gate", "--base", "main", "--approval-evidence", file], humanEnv({ CI: "true" }));
    write(root, { ".factory/bad.json": "{ not json", ".factory/empty.json": {} });
    expect(run(".factory/none.json").stderr).toContain("approval evidence .factory/none.json does not exist");
    expect(run(".factory/bad.json").stderr).toContain("approval evidence .factory/bad.json is not valid JSON");
    expect(run(".factory/empty.json").stderr).toContain("approval evidence .factory/empty.json has no 'pulls' list");
  });

  // @guard gate/approved
  it("refuses an approval written for other content, and one by a bot identity", () => {
    const root = withSpec(makeRepo());
    const approvals = JSON.parse(read(root, "specs/approvals.json"));
    approvals["001"].by = "release-bot@example.org";
    commit(root, { ...HELLO, "specs/approvals.json": approvals }, `feat: hello${TRAILERS}`);
    expect(gate(root).stderr).toContain("approval is by 'release-bot@example.org', a bot or agent identity");
    approvals["001"].by = "owner@example.org";
    approvals["001"].sha = `sha256:${"1".repeat(64)}`;
    commit(root, { "specs/approvals.json": approvals }, `chore: tamper${TRAILERS}`);
    const r = gateCi(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("x spec 001 not approved");
    expect(r.stderr).toContain("its approval (by owner@example.org) is for different content");
  });

  // @guard gate/task-exists
  it("refuses a Task: trailer that is not in the work order", () => {
    const root = withSpec(makeRepo());
    commit(root, HELLO, "feat: hello\n\nSpec: 001\nTask: T-009");
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("Task: T-009 is not a task of spec 001");
  });

  // @guard gate/task-globs
  it("refuses changed files outside the named task's globs", () => {
    const root = withSpec(makeRepo());
    commit(
      root,
      { ...HELLO, "app/src/elsewhere.ts": "export const e = 1;\n", "vitest.config.ts": "export default {};\n" },
      `feat: hello${TRAILERS}`,
    );
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(
      "2 changed file(s) are outside the named task(s) 001/T-001: app/src/elsewhere.ts, vitest.config.ts",
    );
  });

  // @guard gate/task-globs
  it("exempts non-product files only in the PR that introduces the factory (bootstrap), never product files", () => {
    const root = withSpec(makeRepo({}, { withFactory: false }));
    commit(
      root,
      { ...HELLO, "factory/cli.mjs": "// new\n", "app/src/stray.ts": "export const s = 1;\n" },
      `feat: hello${TRAILERS}`,
    );
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("outside the named task(s) 001/T-001: app/src/stray.ts");
    expect(r.stderr).toContain("notice: bootstrap: the base has no factory/gate.mjs");
    expect(r.stderr).not.toContain("factory/cli.mjs,");
  });

  // @guard gate/task-globs
  it("judges a qualified task by its own spec's globs, not by another named spec's task of the same id", () => {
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
    commit(
      root,
      { "app/src/a.ts": "export const a = 1;\n", "app/src/b.ts": "export const b = 1;\n" },
      "feat: both\n\nSpec: 123\nSpec: 124\nTask: 123/T-001",
    );
    const r = gate(root);
    expect([r.code, r.stderr.split("\n").filter((l) => l.startsWith("  x "))]).toEqual([
      1,
      ["  x 1 changed file(s) are outside the named task(s) 123/T-001: app/src/b.ts"],
    ]);
  });

  // @guard gate/spec-and-code
  it("refuses a PR that changes an agreed spec and product code together", () => {
    const root = withSpec(makeRepo());
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "spec 001 agreed");
    git(root, "checkout", "-q", "main");
    git(root, "merge", "-q", "--ff-only", "pr");
    git(root, "checkout", "-q", "-b", "pr2");
    write(root, {
      "specs/001-hello/acceptance.feature": read(root, "specs/001-hello/acceptance.feature").replace(
        "Then it says hello",
        "Then it says hello twice",
      ),
    });
    expect(cli(root, ["approve", "001", "--by", "owner@example.org"]).code).toBe(0);
    expect(cli(root, ["compile", "001"]).code).toBe(0);
    commit(root, HELLO, `feat: hello twice${TRAILERS}`);
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("this PR changes the agreed spec 001 (specs/001-hello) and product code together");
  });

  // @guard gate/spec-and-code
  it("refuses a PR that changes a spec agreed by comment and product code together", () => {
    const root = withSpec(makeRepo(OWNERS), { draft: true });
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "spec 001, agreed on its pull request");
    const agreed = hash001(root);
    git(root, "checkout", "-q", "main");
    git(root, "merge", "-q", "--ff-only", "pr");
    git(root, "checkout", "-q", "-b", "pr2");
    write(root, {
      "specs/001-hello/acceptance.feature": read(root, "specs/001-hello/acceptance.feature").replace(
        "Then it says hello",
        "Then it says hello twice",
      ),
    });
    expect(cli(root, ["compile", "001", "--draft"]).code).toBe(0);
    commit(root, HELLO, `feat: hello twice${TRAILERS}`);
    const r = gateCi(root, [...approved(agreed), ...approved(hash001(root), 12)]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("this PR changes the agreed spec 001 (specs/001-hello) and product code together");
    const fresh = gateCi(root, approved(hash001(root), 12));
    expect(fresh.stderr).not.toContain("and product code together");
  });

  // @guard gate/atlas
  it("refuses a task that completes a feature without updating its atlas entry and changelog", () => {
    const root = withSpec(makeRepo(), { specOpts: { completes: ["HOST-001"] } });
    commit(root, { ...HELLO, "docs/features/features.json": { $comment: "atlas", features: [] } }, `feat: hello${TRAILERS}`);
    expect(gate(root).stderr).toContain("task(s) complete HOST-001 but docs/features/features.json is not updated in this PR");
    commit(
      root,
      { "docs/features/features.json": { $comment: "atlas", features: [{ ...BUILT_FEATURE(), status: "planned", tests: [] }] } },
      `docs: atlas${TRAILERS}`,
    );
    const r = gate(root);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("HOST-001 is completed by this PR but its atlas entry is 'planned' with 0 test(s)");
    expect(r.stderr).toContain("docs/features/CHANGELOG.md has no line for HOST-001");
  });
});
