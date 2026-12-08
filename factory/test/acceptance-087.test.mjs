// Acceptance tests for spec 087 (a code owner approves a spec with a comment on its pull request). CLI only, so they load on
// the merge base and fail there on an assertion. Logins, ids and URLs are invented fixtures.
// @feature OPS-096 A code owner approves a spec with a comment on its pull request
import { describe, expect, it } from "vitest";
import { cli, commit, exists, humanEnv, makeRepo, read, specFiles, write } from "./helpers.mjs";
import { contentHash } from "../lib/spec.mjs";

const OWNERS = { "factory/owners.json": { owners: ["owner-one", "owner-two"] } };
const PULL_URL = "https://example.test/fixture/pull/7";
const BOT = "github-actions[bot]";

const comment = (o = {}) => ({
  kind: "comment",
  id: 4101,
  url: `${PULL_URL}#issuecomment-4101`,
  login: "owner-one",
  type: "User",
  via_app: null,
  body: "approve spec 900",
  created_at: "2026-01-02T10:00:00Z",
  updated_at: "2026-01-02T10:00:00Z",
  ...o,
});
const review = (o = {}) => ({
  kind: "review",
  id: 5201,
  url: `${PULL_URL}#pullrequestreview-5201`,
  login: "owner-two",
  type: "User",
  via_app: null,
  body: "",
  state: "APPROVED",
  created_at: "2026-01-02T11:00:00Z",
  updated_at: "2026-01-02T11:00:00Z",
  ...o,
});
const botComment = (body) => ({
  kind: "comment",
  id: 4999,
  url: `${PULL_URL}#issuecomment-4999`,
  login: BOT,
  type: "Bot",
  via_app: "github-actions",
  body,
  created_at: "2026-01-02T10:00:05Z",
  updated_at: "2026-01-02T10:00:05Z",
});
const evidence = (signals, author = "owner-one") => ({
  pulls: [
    {
      number: 7,
      url: PULL_URL,
      author,
      comments: signals.filter((s) => s.kind === "comment"),
      reviews: signals.filter((s) => s.kind === "review"),
    },
  ],
});

/** A fixture repo whose base lists the owners and whose PR branch adds spec 900. */
function repoWithSpec() {
  const root = makeRepo(OWNERS);
  const head = commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
  return { root, head };
}
const hashOf = (root) => contentHash(read(root, "specs/900-fixture/spec.md"), read(root, "specs/900-fixture/acceptance.feature"));

/** What the recording workflow does with one signal: `approval record`, at the PR head the signal was given on. */
function record(root, signal, { author = "owner-one", head = "HEAD" } = {}) {
  write(root, { ".factory/signal.json": signal });
  return cli(root, [
    "approval",
    "record",
    "--signal",
    ".factory/signal.json",
    "--pull-author",
    author,
    "--head",
    head,
    "--base",
    "main",
  ]);
}
function check(root, signals, author = "owner-one") {
  write(root, { ".factory/evidence.json": evidence(signals, author) });
  return cli(root, ["approval", "check", "900", "--evidence", ".factory/evidence.json"]);
}

/** One webhook event, as the spec-approval workflow receives it, run without network: what it would post and re-run. */
function onEvent(root, eventName, payload, head) {
  write(root, {
    ".factory/event.json": payload,
    ".factory/pull.json": { number: 7, url: PULL_URL, author: "owner-one", head_sha: head, base_ref: "main", same_repo: true },
  });
  return cli(root, [
    "approval",
    "on-event",
    "--dry-run",
    "--event",
    ".factory/event.json",
    "--event-name",
    eventName,
    "--pull-info",
    ".factory/pull.json",
  ]);
}
/** A comment in the shape of GitHub's `issue_comment` payload. */
const commentEvent = (o = {}) => ({
  action: "created",
  issue: { number: 7, pull_request: { url: "https://api.example.test/pulls/7" } },
  comment: {
    id: 4101,
    html_url: `${PULL_URL}#issuecomment-4101`,
    user: { login: "owner-one", type: "User" },
    performed_via_github_app: null,
    body: "approve spec 900",
    created_at: "2026-01-02T10:00:00Z",
    updated_at: "2026-01-02T10:00:00Z",
    ...o,
  },
});

describe("spec 087: a comment or review event on GitHub", () => {
  // @ac 087/AC-001
  it("AC-001 an owner's comment event on their own pull request is recorded at the head's content", () => {
    const { root, head } = repoWithSpec();
    const r = onEvent(root, "issue_comment", commentEvent(), head);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`Recorded: spec 900 approved by @owner-one at \`${hashOf(root)}\` (commit ${head.slice(0, 7)}).`);
    const refused = onEvent(root, "issue_comment", commentEvent({ performed_via_github_app: { slug: "some-agent" } }), head);
    expect(refused.stdout).toContain(
      "Not recorded as an approval:\n- the comment by @owner-one was posted through the app 'some-agent'",
    );
    expect(refused.stdout).not.toContain("Recorded:");
  });

  // @ac 087/AC-005
  it("AC-005 a recorded approval asks for the gate to be re-run on the same commit, and a refused one does not", () => {
    const { root, head } = repoWithSpec();
    const r = onEvent(root, "issue_comment", commentEvent(), head);
    expect(r.stdout.trim().split("\n").at(-1)).toBe(`then: re-run the failed jobs of the latest 'ci.yml' run for ${head}`);
    const refused = onEvent(root, "issue_comment", commentEvent({ user: { login: "passer-by", type: "User" } }), head);
    expect([refused.code, refused.stdout.includes("then: re-run")]).toEqual([0, false]);
    const chat = onEvent(root, "issue_comment", commentEvent({ body: "looks good, will approve spec later" }), head);
    expect(chat.stdout.trim()).toBe("approval: ignored (the comment is not an approval)");
  });

  // @ac 087/AC-011
  it("AC-011 an approving review event by another owner is recorded for the spec the pull request changes", () => {
    const { root, head } = repoWithSpec();
    const payload = {
      action: "submitted",
      review: {
        id: 5201,
        html_url: `${PULL_URL}#pullrequestreview-5201`,
        user: { login: "owner-two", type: "User" },
        body: "",
        state: "approved",
        commit_id: head,
        submitted_at: "2026-01-02T11:00:00Z",
      },
      pull_request: { number: 7 },
    };
    const r = onEvent(root, "pull_request_review", payload, head);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`Recorded: spec 900 approved by @owner-two at \`${hashOf(root)}\``);
    expect(r.stdout).toContain(`then: re-run the failed jobs of the latest 'ci.yml' run for ${head}`);
  });
});

describe("spec 087: approval on the pull request", () => {
  // @ac 087/AC-001
  it("AC-001 an owner's comment on their own pull request approves the spec at the head's content, with no file written", () => {
    const { root } = repoWithSpec();
    const hash = hashOf(root);
    const rec = record(root, comment());
    expect([rec.code, rec.stdout.includes(hash), rec.stdout.includes("@owner-one")]).toEqual([0, true, true]);
    const r = check(root, [comment(), botComment(rec.stdout)]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`approval 900: APPROVED by owner-one at ${hash}`);
    expect(r.stdout).toContain(`${PULL_URL}#issuecomment-4101`);
    expect(exists(root, "specs/approvals.json")).toBe(false);
  });

  // @ac 087/AC-002
  it("AC-002 a changed word in acceptance.feature after the comment removes the approval", () => {
    const { root } = repoWithSpec();
    const rec = record(root, comment());
    const signals = [comment(), botComment(rec.stdout)];
    expect(check(root, signals).code).toBe(0);
    const feature = read(root, "specs/900-fixture/acceptance.feature");
    commit(root, { "specs/900-fixture/acceptance.feature": feature.replace("says hello", "says goodbye") }, "edit");
    const r = check(root, signals);
    expect(r.code).toBe(1);
    expect(r.out).toContain("approval 900: NOT APPROVED");
    expect(r.out).toContain("its content changed since the approval by owner-one");
  });

  // @ac 087/AC-003
  it.each([
    ["an account that is not a listed owner", comment({ login: "passer-by" }), "@passer-by is not a listed code owner"],
    ["a bot account", comment({ login: "helper[bot]", type: "Bot" }), "@helper[bot] is a bot account"],
    ["an owner, posted through an app", comment({ via_app: "some-agent" }), "posted through the app 'some-agent'"],
    [
      "an owner, edited before it was recorded",
      comment({ updated_at: "2026-01-02T10:03:00Z" }),
      "was edited after it was posted",
    ],
  ])("AC-003 a comment by %s is refused and is not an approval", (_name, signal, reason) => {
    const { root } = repoWithSpec();
    const rec = record(root, signal);
    expect(rec.code).toBe(1);
    expect(rec.out).toContain(reason);
    const r = check(root, [signal]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("approval 900: NOT APPROVED");
    expect(r.out).toContain(reason);
  });

  // @ac 087/AC-003
  it("AC-003 an approval whose comment is edited or deleted afterwards stops counting", () => {
    const { root } = repoWithSpec();
    const rec = record(root, comment());
    const bot = botComment(rec.stdout);
    const edited = check(root, [comment({ updated_at: "2026-01-03T09:00:00Z" }), bot]);
    expect(edited.code).toBe(1);
    expect(edited.out).toContain("was edited after it was posted");
    const deleted = check(root, [bot]);
    expect(deleted.code).toBe(1);
    expect(deleted.out).toContain("no approval comment: the recorded one (4101) has been deleted");
  });

  // @ac 087/AC-003
  it("AC-003 a record that was not posted by the workflow's own account is ignored", () => {
    const { root } = repoWithSpec();
    const rec = record(root, comment());
    const forged = { ...botComment(rec.stdout), login: "owner-one", type: "User", via_app: null };
    const r = check(root, [comment(), forged]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("has not been recorded");
  });

  // @ac 087/AC-011
  it("AC-011 an approving review by an owner who is not the author approves the spec at the reviewed commit", () => {
    const { root, head } = repoWithSpec();
    const hash = hashOf(root);
    const signal = review({ commit_id: head });
    const rec = record(root, signal, { author: "owner-one", head });
    expect([rec.code, rec.stdout.includes(hash)]).toEqual([0, true]);
    const r = check(root, [signal, botComment(rec.stdout)]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`approval 900: APPROVED by owner-two at ${hash}`);
    expect(r.stdout).toContain(`${PULL_URL}#pullrequestreview-5201`);
  });

  // @ac 087/AC-011
  it.each([
    ["by the pull request's own author", review({ login: "owner-one" }), "owner-one", "is the pull request's author"],
    ["that was dismissed", review({ state: "DISMISSED" }), "owner-one", "the review was dismissed"],
  ])("AC-011 a review %s does not count", (_name, signal, author, reason) => {
    const { root, head } = repoWithSpec();
    const rec = record(root, { ...signal, commit_id: head }, { author, head });
    expect(rec.code).toBe(1);
    expect(rec.out).toContain(reason);
  });
});

/** A full-lane PR for spec 001: the spec, a work order compiled before any approval, and the code of its one task. */
function buildPr() {
  const root = makeRepo(OWNERS);
  write(root, specFiles("001"));
  expect(cli(root, ["compile", "001", "--draft"]).code).toBe(0);
  commit(
    root,
    { "app/src/hello.ts": "export const hello = 'hello';\n", "app/src/hello.test.ts": "// @feature HOST-001 Hello feature\n" },
    "feat: hello\n\nSpec: 001\nTask: T-001",
  );
  return root;
}
const approve001 = (root) => {
  const signal = comment({ body: "approve spec 001" });
  write(root, { ".factory/signal.json": signal });
  const rec = cli(root, [
    "approval",
    "record",
    "--signal",
    ".factory/signal.json",
    "--pull-author",
    "owner-one",
    "--head",
    "HEAD",
    "--base",
    "main",
  ]);
  return [signal, botComment(rec.stdout)];
};
/** The gate as CI runs it (it must check approval), with the evidence the workflow hands it. */
function gateInCi(root, signals) {
  const args = ["gate", "--base", "main", "--pull-url", PULL_URL];
  if (signals) {
    write(root, { ".factory/evidence.json": evidence(signals) });
    args.push("--approval-evidence", ".factory/evidence.json");
  }
  return cli(root, args, humanEnv({ CI: "true" }));
}

describe("spec 087: the gate reads the approval", () => {
  // @ac 087/AC-004
  it("AC-004 passes a build approved by comment, with a draft work order and no approvals file", () => {
    const root = buildPr();
    const r = gateInCi(root, approve001(root));
    expect([r.code, r.stdout.split("\n")[0]]).toEqual([0, "spec-gate: PASS (lane: full, 7 changed file(s))"]);
    expect(JSON.parse(read(root, "specs/001-hello/workorder.json")).approved).toBe(false);
    expect(exists(root, "specs/approvals.json")).toBe(false);
  });

  // @ac 087/AC-006
  it("AC-006 a build that is not approved fails with the pull request's URL and the exact comment to post", () => {
    const root = buildPr();
    const r = gateInCi(root, []);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("x spec 001 not approved");
    expect(r.stderr).toContain(`fix: A code owner comments 'approve spec 001' on ${PULL_URL}`);
  });

  // @ac 087/AC-007
  it("AC-007 a pass on an approval by comment names the approver and the comment", () => {
    const root = buildPr();
    const r = gateInCi(root, approve001(root));
    expect(r.stdout).toContain(`notice: spec 001 approved on its pull request by @owner-one (${PULL_URL}#issuecomment-4101)`);
  });

  // @ac 087/AC-008
  it("AC-008 a local run that cannot ask GitHub reports the approval as not checked, in a notice", () => {
    const root = buildPr();
    const r = cli(root, ["gate", "--base", "main"]);
    expect([r.code, r.stdout.split("\n")[0]]).toEqual([0, "spec-gate: PASS (lane: full, 7 changed file(s))"]);
    expect(r.stdout).toContain(
      `notice: spec 001: approval not checked here (no access to GitHub); CI checks it. To approve: a code owner comments 'approve spec 001' on the spec's pull request`,
    );
  });

  // @ac 087/AC-009
  it("AC-009 an approval recorded by the command still counts where the pull request has none", () => {
    const root = makeRepo(OWNERS);
    write(root, specFiles("001"));
    expect(cli(root, ["approve", "001", "--by", "owner@example.org"]).code).toBe(0);
    expect(cli(root, ["compile", "001"]).code).toBe(0);
    commit(root, { "app/src/hello.ts": "export const hello = 'hello';\n" }, "feat: hello\n\nSpec: 001\nTask: T-001");
    const r = gateInCi(root, []);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("notice: spec 001 approved by owner@example.org (specs/approvals.json)");
  });
});
