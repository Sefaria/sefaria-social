// What changed since an owner's approval (spec 094), below the commands: the cases acceptance-094 does not reach.
import { describe, expect, it } from "vitest";
import { formatRecord, planHashAt, specHashAt, validApprovals } from "../approval.mjs";
import { candidatePulls } from "../approval-github.mjs";
import { asideAt, nextTasks, notBuilt } from "../build.mjs";
import { loadSpec } from "../lib/spec.mjs";
import { approvalOf, specChanges, testChanges } from "../since-approval.mjs";
import { commit, git, makeRepo, read, specFiles, write } from "./helpers.mjs";

const DIR = "specs/900-fixture";
const SPEC = { id: "900", dir: DIR };
const PULL = "https://github.com/o/r/pull/7";
const say = (root, from, to) => ({ [`${DIR}/spec.md`]: read(root, `${DIR}/spec.md`).replace(from, to) });
const why = (text) => `change\n\nSpec: 900\nSpec-Change: 900 ${text}`;

/** Spec 900 with a plan on branch pr, and the commit an owner approved. */
function repo() {
  const root = makeRepo();
  const at = commit(root, { ...specFiles("900", { slug: "fixture" }), [`${DIR}/plan.md`]: "# Plan\n" }, "spec 900");
  return { root, at };
}
const comment = (id, body, o = {}) => ({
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
/** An owner's comment `id` and its record at commit `at`, recorded at `time`. */
function approvedAt(root, at, { id = 11, body = "approve spec 900", time = "2026-01-02T10:00:05Z", owner = {} } = {}) {
  const { hash } = specHashAt(root, at, "900");
  const record = { spec: "900", hash, by: "owner-one", source: "comment", source_id: id, commit: at };
  return [
    comment(id, body, owner),
    comment(id + 1000, formatRecord({ ...record, plan_hash: planHashAt(root, at, DIR) }), {
      login: "github-actions[bot]",
      type: "Bot",
      created_at: time,
    }),
  ];
}
const evidence = (...comments) => ({
  pulls: [{ number: 7, url: PULL, author: "owner-one", comments: comments.flat(), reviews: [] }],
});
const ask = (root, ev) => approvalOf(root, loadSpec(root, "900"), ev, { owners: ["owner-one"] });

describe("since-approval: which approval counts", () => {
  // @guard since-approval/recorded-change
  it.each([
    ["was edited after it was posted", { owner: { updated_at: "2026-01-02T11:00:00Z" } }],
    ["is by someone who is not an owner", { owner: { login: "someone" } }],
    ["was posted through an app", { owner: { via_app: "claude" } }],
    ["names another spec", { body: "approve spec 901" }],
  ])("a recorded change carries nothing when the approval comment %s", (_name, o) => {
    const { root, at } = repo();
    commit(root, say(root, "A fixture.", "Another."), why("clearer"));
    expect(ask(root, evidence(approvedAt(root, at))).ok).toBe(true);
    expect(ask(root, evidence(approvedAt(root, at, o))).ok).toBe(false);
  });

  it("compares with the newest approval, so a second one covers what was not recorded before it", () => {
    const { root, at } = repo();
    const second = commit(root, say(root, "A fixture.", "Another."), "no trailer");
    commit(root, say(root, "Another.", "A third."), why("clearer"));
    const first = approvedAt(root, at);
    const later = approvedAt(root, second, { id: 12, time: "2026-01-05T10:00:00Z" });
    expect([ask(root, evidence(first)).ok, ask(root, evidence(later, first)).ok]).toEqual([false, true]);
    expect(ask(root, evidence(later, first)).changes.map((c) => c.why)).toEqual(["clearer"]);
    expect(validApprovals(evidence(later, first), { id: "900", owners: ["owner-one"] }).map((a) => a.commit)).toEqual([
      at,
      second,
    ]);
  });

  // @guard since-approval/recorded-change
  it("refuses an edit left uncommitted, an approved commit that is not in this history, and one that is not here", () => {
    const { root, at } = repo();
    write(root, say(root, "A fixture.", "Another."));
    expect(ask(root, evidence(approvedAt(root, at))).reasons.join()).toContain("has changes that are not committed");
    git(root, "checkout", "-q", "--", ".");
    git(root, "checkout", "-q", "--orphan", "elsewhere");
    commit(root, say(root, "A fixture.", "Another."), why("clearer"));
    expect(ask(root, evidence(approvedAt(root, at))).reasons.join()).toContain("is not part of this branch's history");
    expect(specChanges(root, SPEC, { since: "c".repeat(40) }).reasons[0]).toContain("is not in this repository");
  });
});

describe("since-approval: the changes to a spec", () => {
  it("does not count a merge that takes one side, and wants a reason on one that writes a third text", () => {
    const { root, at } = repo();
    git(root, "checkout", "-q", "-b", "a", at);
    commit(root, say(root, "A fixture.", "Text a."), why("a"));
    git(root, "checkout", "-q", "-b", "b", at);
    commit(root, { "app/src/b.ts": "export const b = 1;\n" }, "code");
    git(root, "merge", "-q", "--no-ff", "--no-edit", "a");
    expect(specChanges(root, SPEC, { since: at }).changes.map((c) => c.why)).toEqual(["a"]);
    git(root, "checkout", "-q", "-b", "c", at);
    commit(root, say(root, "Nothing.", "Text c."), why("c"));
    git(root, "merge", "-q", "--no-ff", "--no-edit", "a");
    expect(specChanges(root, SPEC, { since: at }).reasons[0]).toContain("has no 'Spec-Change: 900 <why>' trailer");
    git(root, "commit", "-q", "--amend", "-m", why("both"));
    expect(
      specChanges(root, SPEC, { since: at })
        .changes.map((c) => c.why)
        .sort(),
    ).toEqual(["a", "both", "c"]);
  });

  // @guard since-approval/recorded-change
  it("does not take a trailer for another spec, one with no reason, or a claimed revert of a commit that is no change", () => {
    for (const message of [
      "x\n\nSpec-Change: 901 other",
      "x\n\nSpec-Change: 900",
      `Revert "x"\n\nThis reverts commit ${"a".repeat(40)}.`,
    ]) {
      const { root, at } = repo();
      commit(root, say(root, "A fixture.", "Another."), message);
      expect(specChanges(root, SPEC, { since: at }).ok).toBe(false);
    }
  });

  // @guard since-approval/recorded-change
  it("does not take a revert's message on a commit that does something else", () => {
    const { root, at } = repo();
    const change = commit(root, say(root, "A fixture.", "Another."), why("clearer"));
    commit(root, say(root, "Another.", "Something new."), `Revert "change"\n\nThis reverts commit ${change}.`);
    expect(specChanges(root, SPEC, { since: at }).ok).toBe(false);
  });

  it("does not count a change of `status`, which is outside what is approved", () => {
    const { root, at } = repo();
    commit(root, say(root, "status: proposed", "status: building"), "status");
    expect(specChanges(root, SPEC, { since: at })).toEqual({ ok: true, changes: [] });
  });

  it("says when only a criterion's scenarios changed, or a criterion was added", () => {
    const { root, at } = repo();
    const feature = `${DIR}/acceptance.feature`;
    commit(root, { [feature]: read(root, feature).replace("says hello\n    Given", "says hello\n    Given again") }, why("s"));
    commit(root, say(root, "\n\n## Out", "\n- AC-002 WHEN x THE SYSTEM SHALL y\n\n## Out"), why("new"));
    expect(specChanges(root, SPEC, { since: at }).changes.map((c) => c.criteria)).toEqual([
      ["AC-001's scenarios changed"],
      ['AC-002 added: "WHEN x THE SYSTEM SHALL y"'],
    ]);
  });
});

describe("since-approval: tests that lost lines", () => {
  it("counts a test that one task wrote and a later one cut or deleted, not lines added nor what dev brought in", () => {
    const { root, at } = repo();
    git(root, "checkout", "-q", "-b", "dev");
    commit(root, { "app/src/dev.test.ts": "1\n2\n" }, "dev's test");
    commit(root, { "app/src/dev.test.ts": "1\n" }, "dev cuts it");
    git(root, "checkout", "-q", "pr");
    commit(root, { "app/src/a.test.ts": "1\n2\n3\n", "app/src/b.test.ts": "1\n" }, "T-001");
    commit(root, { "app/src/a.test.ts": "1\n2\n3\n4\n" }, "adds");
    git(root, "merge", "-q", "--no-ff", "--no-edit", "dev");
    const cut = commit(root, { "app/src/a.test.ts": "1\n", "app/src/b.test.ts": null, "app/src/c.ts": "x\n" }, "T-002");
    const tasksOf = (_since, to) => (to === cut ? ["T-002"] : []);
    expect(testChanges(root, { since: at, branch: "pr", landing: "dev", tasksOf })).toEqual([
      { path: "app/src/a.test.ts", detail: "3 line(s) removed or changed by T-002" },
      { path: "app/src/b.test.ts", detail: "deleted by T-002" },
    ]);
  });
});

describe("build: tasks set aside", () => {
  const t = (id, on = []) => ({ id, depends_on: on });

  it("takes a task's whole chain out, never a merged one, and hands out the rest", () => {
    const tasks = [t("T-001"), t("T-002", ["T-001"]), t("T-003", ["T-002"]), t("T-004")];
    expect(notBuilt(tasks, [], ["T-001"])).toEqual({
      aside: ["T-001"],
      waiting: [
        { id: "T-002", on: ["T-001"] },
        { id: "T-003", on: ["T-002"] },
      ],
    });
    expect(nextTasks(tasks, [], ["T-001"])).toEqual({ state: "next", tasks: ["T-004"] });
    expect(nextTasks(tasks, ["T-001"], ["T-001"])).toEqual({ state: "next", tasks: ["T-002"] });
  });

  it.each([
    ["not JSON", "{"],
    ["not a list", "{}"],
    ["an entry with an unknown reason", '[{ "task": "T-001", "reason": "tired", "detail": "x", "at": "2026-01-01T00:00:00Z" }]'],
  ])("refuses an aside.json that is %s, never reading it as none", (_name, text) => {
    const { root } = repo();
    commit(root, { [`${DIR}/aside.json`]: text });
    expect(() => asideAt(root, SPEC, "HEAD")).toThrow(/aside\.json at HEAD is/);
  });
});

describe("approval evidence: a spec changed during its build", () => {
  it("asks the spec's own branches, and the commit that first brought the spec in, not only the last one's", async () => {
    const { root, at } = repo();
    const change = commit(root, say(root, "A fixture.", "Another."), why("clearer"));
    const pulls = { [`/commits/${at}/pulls`]: [{ number: 7 }], [`/commits/${change}/pulls`]: [{ number: 9 }] };
    const gh = { repo: "o/r", get: async (p) => pulls[p] ?? (p.endsWith("head=o:s/900-fixture") ? [{ number: 5 }] : []) };
    expect(await candidatePulls(gh, root, { pr: 9, base: "main" })).toEqual([9, 5, 7]);
  });
});
