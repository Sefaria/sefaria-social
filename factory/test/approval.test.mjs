// `factory approval`: what counts as a code owner's approval on a pull request (spec 087). Negative tests tagged
// @guard approval/<rule>; the doctor rule for the owners list is tagged @guard doctor/owners.
import { describe, expect, it } from "vitest";
import { commit, makeRepo, specFiles, write } from "./helpers.mjs";
import {
  RECORDER,
  approvalFromEvidence,
  formatRecord,
  judgeSignal,
  loadOwners,
  parseRecords,
  phraseSpec,
  recordSignal,
} from "../approval.mjs";
import { checkOwners } from "../doctor.mjs";

const HASH = `sha256:${"a".repeat(64)}`;
const OTHER = `sha256:${"b".repeat(64)}`;
const ctx = { owners: ["owner-one", "owner-two"], author: "owner-one" };
const comment = (o = {}) => ({
  kind: "comment",
  id: 11,
  url: "https://example.test/pull/7#issuecomment-11",
  login: "owner-one",
  type: "User",
  via_app: null,
  body: "approve spec 900",
  created_at: "2026-01-02T10:00:00Z",
  updated_at: "2026-01-02T10:00:00Z",
  ...o,
});
const review = (o = {}) => ({ ...comment({ id: 21, login: "owner-two", body: "" }), kind: "review", state: "APPROVED", ...o });
const record = (o = {}) => ({
  spec: "900",
  hash: HASH,
  by: "owner-one",
  source: "comment",
  source_id: 11,
  commit: "c".repeat(40),
  ...o,
});
const bot = (body, o = {}) =>
  comment({ id: 99, login: RECORDER.login, type: RECORDER.type, via_app: "github-actions", body, ...o });
const pull = (signals, author = "owner-one") => ({
  pulls: [
    {
      number: 7,
      url: "https://example.test/pull/7",
      author,
      comments: signals.filter((s) => s.kind === "comment"),
      reviews: signals.filter((s) => s.kind === "review"),
    },
  ],
});
const decide = (signals, o = {}) => approvalFromEvidence(pull(signals), { id: "900", hash: HASH, owners: ctx.owners, ...o });

describe("approval: one signal", () => {
  it("an owner's exact comment counts, whatever its letter case or surrounding blank lines", () => {
    expect([phraseSpec("approve spec 900"), phraseSpec("\n Approve Spec 900 \n")]).toEqual(["900", "900"]);
    expect(judgeSignal(comment(), ctx)).toEqual([]);
  });

  // @guard approval/phrase
  it.each(["approve spec 900 please", "I approve spec 900", "approve spec 9", "> approve spec 900", "approve spec 900\nand 901"])(
    "a comment that is not exactly the phrase does not count: %j",
    (body) => {
      expect(phraseSpec(body)).toBe(null);
      expect(judgeSignal(comment({ body }), ctx)).toEqual([
        "the comment by @owner-one is not exactly 'approve spec NNN' (one line, nothing else)",
      ]);
    },
  );

  // @guard approval/owner
  it("an account that is not listed does not count", () => {
    expect(judgeSignal(comment({ login: "passer-by" }), ctx)).toEqual([
      "@passer-by is not a listed code owner (factory/owners.json)",
    ]);
  });

  // @guard approval/person
  it("a bot account does not count, even when its login is listed", () => {
    const owners = [...ctx.owners, "helper"];
    expect(judgeSignal(comment({ login: "helper", type: "Bot" }), { ...ctx, owners })).toEqual([
      "@helper is a bot account; only a person can approve a spec",
    ]);
  });

  // @guard approval/not-via-app
  it("an owner's comment posted through an app does not count", () => {
    expect(judgeSignal(comment({ via_app: "some-agent" }), ctx)).toEqual([
      "the comment by @owner-one was posted through the app 'some-agent', not by a person",
    ]);
  });

  // @guard approval/unedited
  it("an edited comment does not count", () => {
    expect(judgeSignal(comment({ updated_at: "2026-01-02T10:00:01Z" }), ctx)).toEqual([
      "the approval comment by @owner-one was edited after it was posted; post a new one",
    ]);
  });

  // @guard approval/not-the-author
  it("a review by the pull request's author does not count", () => {
    expect(judgeSignal(review({ login: "owner-one" }), ctx)).toEqual([
      "@owner-one is the pull request's author; an author approves with the comment, not a review",
    ]);
  });

  // @guard approval/review-state
  it.each([
    ["DISMISSED", "the review was dismissed (review by @owner-two)"],
    ["COMMENTED", "the review by @owner-two is 'COMMENTED', not an approval"],
    ["CHANGES_REQUESTED", "the review by @owner-two is 'CHANGES_REQUESTED', not an approval"],
  ])("a review in state %s does not count", (state, reason) => {
    expect(judgeSignal(review({ state }), ctx)).toEqual([reason]);
  });
});

describe("approval: recording", () => {
  // @guard approval/spec-in-pull
  it("refuses a comment that names a spec the pull request's head does not contain", () => {
    const root = makeRepo({ "factory/owners.json": { owners: ctx.owners } });
    commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
    const r = recordSignal(root, {
      signal: comment({ body: "approve spec 901" }),
      author: "owner-one",
      head: "HEAD",
      owners: ctx.owners,
    });
    expect(r.ok).toBe(false);
    expect(r.reasons[0]).toMatch(/^this pull request does not contain spec 901 \(no specs\/901-\*\/spec\.md at [0-9a-f]{7}\)$/);
  });

  // @guard approval/spec-in-pull
  it("refuses a review of a pull request that changes no spec", () => {
    const root = makeRepo({ "factory/owners.json": { owners: ctx.owners }, ...specFiles("900", { slug: "fixture" }) });
    const head = commit(root, { "app/src/existing.ts": "export const v = 1;\n" }, "code only");
    const r = recordSignal(root, {
      signal: review({ commit_id: head }),
      author: "owner-one",
      head,
      base: "main",
      owners: ctx.owners,
    });
    expect([r.ok, r.reasons]).toEqual([false, ["this pull request changes no spec, so the review approves none"]]);
  });

  it("a review records every spec the pull request changes, at the reviewed commit and not at a later head", () => {
    const root = makeRepo({ "factory/owners.json": { owners: ctx.owners } });
    const reviewed = commit(root, { ...specFiles("900", { slug: "fixture" }), ...specFiles("901", { slug: "other" }) }, "specs");
    commit(root, specFiles("900", { slug: "fixture", title: "Changed after the review" }), "later edit");
    const r = recordSignal(root, {
      signal: review({ commit_id: reviewed }),
      author: "owner-one",
      head: "HEAD",
      base: "main",
      owners: ctx.owners,
    });
    expect([r.ok, r.records.map((x) => [x.spec, x.commit])]).toEqual([
      true,
      [
        ["900", reviewed],
        ["901", reviewed],
      ],
    ]);
    expect(parseRecords(r.body)).toEqual(r.records);
  });

  it("a record round-trips through its comment body and a broken marker is skipped", () => {
    const body = `${formatRecord(record())}\n<!-- factory:spec-approval {"v":1,"spec":"900"} -->\n<!-- factory:spec-approval {not json} -->`;
    expect(parseRecords(body)).toEqual([record()]);
  });
});

describe("approval: evidence", () => {
  it("approves on a record by the recorder that points at a counting comment", () => {
    expect(decide([comment(), bot(formatRecord(record()))])).toEqual({
      ok: true,
      by: "owner-one",
      url: "https://example.test/pull/7#issuecomment-11",
      pull: "https://example.test/pull/7",
    });
  });

  // @guard approval/record-author
  it.each([
    ["a person, an owner included", { login: "owner-one", type: "User", via_app: null }],
    ["another bot", { login: "helper[bot]", type: "Bot" }],
    ["a user who took the recorder's login text", { login: RECORDER.login, type: "User" }],
  ])("ignores a record posted by %s", (_name, as) => {
    const r = decide([comment(), bot(formatRecord(record()), as)]);
    expect(r.ok).toBe(false);
    expect(r.reasons.at(-1)).toContain("has not been recorded by github-actions[bot] yet");
  });

  // @guard approval/record-source
  it("does not approve when the comment the record points at is gone, is by someone else, or no longer counts", () => {
    const rec = bot(formatRecord(record()));
    expect(decide([rec]).reasons).toEqual([
      "there is no approval comment: the recorded one (11) has been deleted (https://example.test/pull/7)",
    ]);
    expect(decide([comment({ login: "owner-two" }), rec]).reasons).toEqual([
      "the record names @owner-one but comment 11 is by @owner-two",
    ]);
    expect(decide([comment({ updated_at: "2026-02-01T00:00:00Z" }), rec]).reasons).toEqual([
      "the approval comment by @owner-one was edited after it was posted; post a new one",
    ]);
    expect(decide([comment(), rec], { owners: ["owner-two"] }).reasons).toEqual([
      "@owner-one is not a listed code owner (factory/owners.json)",
    ]);
  });

  // @guard approval/content-hash
  it("does not approve on a record for different content, or for another spec", () => {
    const stale = decide([comment(), bot(formatRecord(record({ hash: OTHER })))]);
    expect([stale.ok, stale.reasons[0]]).toEqual([
      false,
      `its content changed since the approval by owner-one (recorded at ${OTHER.slice(0, 19)}…)`,
    ]);
    const other = decide([comment({ body: "approve spec 901" }), bot(formatRecord(record({ spec: "901" })))]);
    expect(other).toEqual({ ok: false, reasons: ["no code owner has commented 'approve spec 900' on its pull request"] });
  });
});

describe("owners list", () => {
  it("reads the owners from the working tree and from a ref, so a pull request cannot add its own author", () => {
    const root = makeRepo({ "factory/owners.json": { owners: ["owner-one"] } });
    commit(root, { "factory/owners.json": { owners: ["owner-one", "newcomer"] } }, "add myself");
    expect([loadOwners(root).owners, loadOwners(root, "main").owners]).toEqual([["owner-one", "newcomer"], ["owner-one"]]);
  });

  // @guard doctor/owners
  it.each([
    [null, "factory/owners.json is missing"],
    [{ owners: [] }, 'factory/owners.json names no owner ({ "owners": ["<github login>"] })'],
    [{ owners: ["helper[bot]"] }, "factory/owners.json: 'helper[bot]' is not a GitHub login of a person"],
    [{ owners: ["Owner-One", "owner-one"] }, "factory/owners.json lists a login twice"],
    ["{ not json", "factory/owners.json is not valid JSON"],
  ])("doctor fails on a bad owners file: %j", (content, problem) => {
    const root = makeRepo();
    write(root, { "factory/owners.json": content });
    expect(checkOwners(root).join("\n")).toContain(problem);
  });
});
