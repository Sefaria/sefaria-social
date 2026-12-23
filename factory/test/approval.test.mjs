// `factory approval`: what counts as a code owner's approval on a pull request (spec 087). Negative tests tagged
// @guard approval/<rule>; the doctor rule for the owners list is tagged @guard doctor/owners.
import { describe, expect, it } from "vitest";
import { commit, git, makeRepo, read, specFiles, write } from "./helpers.mjs";
import {
  RECORDER,
  approvalFromEvidence,
  formatRecord,
  judgeSignal,
  loadOwners,
  parseRecords,
  phraseSpecs,
  planDrift,
  planHash,
  planHashAt,
  recordSignal,
  runApproval,
} from "../approval.mjs";
import { candidatePulls, client, eventSignal, fetchEvidence, rerunGate, runEvidence, runOnEvent } from "../approval-github.mjs";
import { contentHash } from "../lib/spec.mjs";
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
    expect([phraseSpecs("approve spec 900"), phraseSpecs("\n Approve Spec 900 \n")]).toEqual([["900"], ["900"]]);
    expect(judgeSignal(comment(), ctx)).toEqual([]);
  });

  // @guard approval/phrase
  it.each(["approve spec 900 please", "I approve spec 900", "approve spec 9", "> approve spec 900", "approve spec 900\nand 901"])(
    "a comment that is not exactly the phrase does not count: %j",
    (body) => {
      expect(phraseSpecs(body)).toBe(null);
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
      commit: "c".repeat(40),
      plan_hash: null,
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

// The parser as it was before records carried a plan hash (spec 087), frozen here: the gate on any base still reads with it.
const OLD_MARKER = /<!--\s*factory:spec-approval\s+(\{[^\n]*?\})\s*-->/g;
function oldParseRecords(body) {
  const out = [];
  for (const m of String(body ?? "").matchAll(OLD_MARKER)) {
    let d;
    try {
      d = JSON.parse(m[1]);
    } catch {
      continue;
    }
    if (d?.v !== 1 || !/^\d{3}$/.test(d.spec ?? "") || !/^sha256:[0-9a-f]{64}$/.test(d.hash ?? "")) continue;
    if (typeof d.by !== "string" || !["comment", "review"].includes(d.source) || d.source_id === undefined) continue;
    out.push({ spec: d.spec, hash: d.hash, by: d.by, source: d.source, source_id: d.source_id, commit: d.commit ?? "" });
  }
  return out;
}

const PLAN_HASH = `sha256:${"d".repeat(64)}`;
const SPEC_DIR = "specs/900-fixture";
const PLAN_FILES = { [`${SPEC_DIR}/plan.md`]: "# Plan\n\nOne task.\n" };
/** A fixture with spec 900, its tasks and its plan committed; returns the root and the commit. */
function plannedRepo() {
  const root = makeRepo({ "factory/owners.json": { owners: ctx.owners } });
  const head = commit(root, { ...specFiles("900", { slug: "fixture" }), ...PLAN_FILES }, "spec 900 and its plan");
  return { root, head };
}
const recordAt = (root) =>
  recordSignal(root, { signal: comment(), author: "owner-one", head: "HEAD", owners: ctx.owners }).records;

describe("approval: the plan hash", () => {
  it("hashes plan.md and tasks.yaml so that moving text from one file to the other changes the hash", () => {
    expect(planHash("ab", "c")).not.toBe(planHash("a", "bc"));
    expect(planHash("one\r\ntwo\n", "t\n")).toBe(planHash("one\ntwo\n", "t\n"));
    expect(planHash("p", "t")).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("records the plan hash of the head next to the spec's hash", () => {
    const { root, head } = plannedRepo();
    const records = recordAt(root);
    expect(records.map((r) => [r.commit, r.plan_hash])).toEqual([[head, planHashAt(root, head, SPEC_DIR)]]);
    expect(planHashAt(root, head, SPEC_DIR)).toBe(
      planHash(read(root, `${SPEC_DIR}/plan.md`), read(root, `${SPEC_DIR}/tasks.yaml`)),
    );
    expect(parseRecords(formatRecord(records[0]))).toEqual(records);
  });

  // @guard approval/plan-hash
  it("records no plan hash at a head without tasks.yaml or without plan.md, and the record is still valid", () => {
    const root = makeRepo({ "factory/owners.json": { owners: ctx.owners } });
    const noPlan = commit(root, specFiles("900", { slug: "fixture" }), "spec and tasks, no plan");
    expect([planHashAt(root, noPlan, SPEC_DIR), recordAt(root)[0].plan_hash]).toEqual([null, undefined]);
    const noTasks = commit(root, { ...PLAN_FILES, [`${SPEC_DIR}/tasks.yaml`]: null }, "plan, no tasks");
    const records = recordAt(root);
    expect([planHashAt(root, noTasks, SPEC_DIR), records.length, "plan_hash" in records[0]]).toEqual([null, 1, false]);
    expect(formatRecord(records[0])).not.toContain("plan_hash");
    expect(decide([comment(), bot(formatRecord(record()))]).ok).toBe(true);
  });

  // @guard approval/plan-hash
  it("drops a plan_hash of the wrong shape and keeps the record", () => {
    const tampered = formatRecord(record({ plan_hash: PLAN_HASH })).replaceAll(PLAN_HASH, "sha256:not-a-hash");
    expect(parseRecords(tampered)).toEqual([record()]);
    expect(parseRecords(formatRecord(record({ plan_hash: 42 })))).toEqual([record()]);
    expect(parseRecords(formatRecord(record({ plan_hash: PLAN_HASH })))).toEqual([record({ plan_hash: PLAN_HASH })]);
  });

  it("a record with a plan hash is read by the parser of spec 087 as it reads one without", () => {
    const body = formatRecord(record({ plan_hash: PLAN_HASH }));
    expect(oldParseRecords(body)).toEqual([record()]);
    expect(oldParseRecords(formatRecord(record()))).toEqual([record()]);
  });

  it("a later approval that covers the plan wins over an earlier one that does not, whatever their order in the evidence", () => {
    const first = comment();
    const again = comment({
      id: 12,
      url: "https://example.test/pull/7#issuecomment-12",
      created_at: "2026-01-03T10:00:00Z",
      updated_at: "2026-01-03T10:00:00Z",
    });
    const later = { commit: "d".repeat(40), plan_hash: PLAN_HASH, source_id: 12 };
    const recFirst = bot(formatRecord(record()), {
      id: 98,
      created_at: "2026-01-02T10:00:05Z",
      updated_at: "2026-01-02T10:00:05Z",
    });
    const recLater = bot(formatRecord(record(later)), { created_at: "2026-01-03T10:00:05Z", updated_at: "2026-01-03T10:00:05Z" });
    const want = { ok: true, by: "owner-one", url: again.url, commit: later.commit, plan_hash: PLAN_HASH };
    expect(decide([first, again, recFirst, recLater])).toMatchObject(want);
    expect(decide([first, again, recLater, recFirst])).toMatchObject(want);
  });

  // @guard approval/plan-hash
  it.each([{}, "9999-later", 20260104, null])(
    "a recorder comment time that is not a UTC timestamp never makes its record the newest: %j",
    (created_at) => {
      const first = comment();
      const again = comment({ id: 12, url: "https://example.test/pull/7#issuecomment-12" });
      const at = (t) => ({ created_at: t, updated_at: t });
      const older = bot(formatRecord(record({ plan_hash: PLAN_HASH })), { id: 98, ...at("2026-01-02T10:00:05Z") });
      const forged = bot(formatRecord(record({ plan_hash: OTHER, source_id: 12, commit: "e".repeat(40) })), at(created_at));
      expect(decide([first, again, older, forged])).toMatchObject({ ok: true, plan_hash: PLAN_HASH, commit: "c".repeat(40) });
    },
  );

  it("the approval answers with the record's commit and plan hash", () => {
    const r = decide([comment(), bot(formatRecord(record({ plan_hash: PLAN_HASH })))]);
    expect([r.ok, r.commit, r.plan_hash]).toEqual([true, "c".repeat(40), PLAN_HASH]);
  });
});

describe("approval: plan drift", () => {
  const recordOf = (root) => recordAt(root)[0];

  it("finds no change when the plan and tasks are as approved", () => {
    const { root } = plannedRepo();
    expect(planDrift(root, recordOf(root), SPEC_DIR)).toEqual({ known: true, changed: [] });
  });

  it("names each changed or deleted plan file", () => {
    const { root } = plannedRepo();
    const rec = recordOf(root);
    write(root, { [`${SPEC_DIR}/plan.md`]: "# Plan\n\nTwo tasks.\n", [`${SPEC_DIR}/tasks.yaml`]: null });
    expect(planDrift(root, rec, SPEC_DIR)).toEqual({
      known: true,
      changed: [`${SPEC_DIR}/plan.md`, `${SPEC_DIR}/tasks.yaml`],
    });
  });

  it("does not count line endings as a change", () => {
    const { root } = plannedRepo();
    const rec = recordOf(root);
    write(root, { [`${SPEC_DIR}/plan.md`]: "# Plan\r\n\r\nOne task.\r\n" });
    expect(planDrift(root, rec, SPEC_DIR)).toEqual({ known: true, changed: [] });
  });

  it.each([
    ["a commit this repository does not have", { commit: "e".repeat(40) }, "commit eeeeeee is not in this repository"],
    ["a commit that is not a hex commit", { commit: "--output=x" }, "the approval record's commit is not a hex commit"],
    ["no plan hash", { plan_hash: undefined }, "the approval record has no plan_hash"],
    ["a plan hash the commit's plan does not have", { plan_hash: PLAN_HASH }, "the plan and tasks at commit"],
  ])("answers unknown, with the reason, for %s", (_name, change, reason) => {
    const { root } = plannedRepo();
    const r = planDrift(root, { ...recordOf(root), ...change }, SPEC_DIR);
    expect([r.known, r.changed]).toEqual([false, undefined]);
    expect(r.reason).toContain(reason);
  });
});

describe("approval check: the plan", () => {
  const sinkOf = () => {
    const lines = [];
    return { lines, log: (s) => lines.push(s), err: (s) => lines.push(s) };
  };
  /** Write evidence holding the owner's comment and the recorder's `body`; returns its path. */
  function evidenceFor(root, body) {
    write(root, { ".factory/evidence.json": pull([comment(), bot(body)]) });
    return ".factory/evidence.json";
  }
  const notices = (lines) => lines.filter((l) => l.startsWith("  notice:"));

  it("says the approval covers no plan when its record has no plan hash", () => {
    const root = makeRepo({ "factory/owners.json": { owners: ctx.owners } });
    commit(root, specFiles("900", { slug: "fixture" }), "spec, no plan");
    const out = sinkOf();
    const code = runApproval(
      root,
      [
        "check",
        "900",
        "--evidence",
        evidenceFor(root, recordSignal(root, { signal: comment(), author: "owner-one", head: "HEAD", owners: ctx.owners }).body),
      ],
      out,
    );
    expect([code, notices(out.lines)]).toEqual([
      0,
      ["  notice: the approval does not cover a plan (its record has no plan_hash); the plan and tasks are not approved"],
    ]);
  });

  it("names the plan files that differ, and says so when the approved plan cannot be read", () => {
    const { root, head } = plannedRepo();
    const body = recordSignal(root, { signal: comment(), author: "owner-one", head: "HEAD", owners: ctx.owners }).body;
    write(root, { [`${SPEC_DIR}/plan.md`]: "# Plan\n\nChanged.\n" });
    const out = sinkOf();
    expect(runApproval(root, ["check", "900", "--evidence", evidenceFor(root, body)], out)).toBe(0);
    expect(notices(out.lines)).toEqual([
      `  notice: ${SPEC_DIR}/plan.md differs from the approved plan (commit ${head.slice(0, 7)})`,
    ]);
    const lost = sinkOf();
    const elsewhere = body.replaceAll(head, "e".repeat(40));
    expect(runApproval(root, ["check", "900", "--evidence", evidenceFor(root, elsewhere)], lost)).toBe(0);
    expect(notices(lost.lines)).toEqual([
      "  notice: the plan cannot be compared with the approved plan: commit eeeeeee is not in this repository (fetch it to compare the plan)",
    ]);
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

// The GitHub side (approval-github.mjs), against a fake of the REST API's real paths: a request to a path the fake does not
// know fails the test, so a renamed or removed endpoint is noticed.
const REPO = "example-org/fixture";
const PULL = "https://example.test/example-org/fixture/pull/7";
const OWNERS = { "factory/owners.json": { owners: ["owner-one", "owner-two"] } };

/** A fake GitHub: `routes` maps "METHOD /path" (under /repos/<repo>) to a JSON value or a function of the request body. */
/** No pull request comes from a spec's own branch unless a route says so. */
function fakeGitHub(given) {
  const routes = { "GET /pulls": [], ...given };
  const calls = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    const p = u.pathname.replace(`/repos/${REPO}`, "");
    const key = `${init.method} ${p}`;
    calls.push({ key, query: u.search, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : undefined });
    if (!(key in routes)) return { ok: false, status: 404, json: async () => ({ message: "Not Found" }) };
    const v = routes[key];
    const page = Number(u.searchParams.get("page") ?? "1");
    const data = typeof v === "function" ? v(calls.at(-1), page) : Array.isArray(v) && page > 1 ? [] : v;
    return { ok: true, status: 200, json: async () => data };
  };
  return { fetch, calls, gh: client({ token: "t0ken", repo: REPO, fetch }) };
}

const apiPull = (o = {}) => ({
  number: 7,
  html_url: PULL,
  user: { login: "owner-one", type: "User" },
  head: { sha: o.head ?? "a".repeat(40), repo: { full_name: o.headRepo ?? REPO } },
  base: { ref: "main", repo: { full_name: REPO } },
});
const apiComment = (o = {}) => ({
  id: 4101,
  html_url: `${PULL}#issuecomment-4101`,
  user: { login: "owner-one", type: "User" },
  performed_via_github_app: null,
  body: "approve spec 900",
  created_at: "2026-01-02T10:00:00Z",
  updated_at: "2026-01-02T10:00:00Z",
  ...o,
});
const env = { GITHUB_TOKEN: "t0ken", GITHUB_REPOSITORY: REPO };
const sink = () => {
  const lines = [];
  return { lines, log: (s) => lines.push(s), err: (s) => lines.push(s) };
};

describe("approval-github: reading", () => {
  it("sends the token, and names the request when GitHub refuses it", async () => {
    const { gh, calls } = fakeGitHub({ "GET /pulls/7": apiPull() });
    expect((await gh.get("/pulls/7")).number).toBe(7);
    expect(calls[0].auth).toBe("Bearer t0ken");
    await expect(gh.get("/pulls/8")).rejects.toThrow("GitHub answered 404 to GET /pulls/8");
  });

  it("maps comments and reviews to signals, across pages", async () => {
    const many = Array.from({ length: 100 }, (_, i) => apiComment({ id: i + 1, body: "hello" }));
    const { gh } = fakeGitHub({
      "GET /pulls/7": apiPull(),
      "GET /issues/7/comments": (_c, page) =>
        page === 1 ? many : page === 2 ? [apiComment({ performed_via_github_app: { slug: "an-app" } })] : [],
      "GET /pulls/7/reviews": [
        {
          id: 5201,
          html_url: `${PULL}#pullrequestreview-5201`,
          user: { login: "owner-two", type: "User" },
          state: "APPROVED",
          commit_id: "c".repeat(40),
          submitted_at: "2026-01-02T11:00:00Z",
        },
      ],
    });
    const ev = await fetchEvidence(gh, [7]);
    expect([ev.pulls[0].author, ev.pulls[0].url, ev.pulls[0].comments.length]).toEqual(["owner-one", PULL, 101]);
    expect(ev.pulls[0].comments.at(-1)).toEqual({
      kind: "comment",
      id: 4101,
      url: `${PULL}#issuecomment-4101`,
      login: "owner-one",
      type: "User",
      via_app: "an-app",
      body: "approve spec 900",
      created_at: "2026-01-02T10:00:00Z",
      updated_at: "2026-01-02T10:00:00Z",
    });
    expect(ev.pulls[0].reviews[0]).toMatchObject({
      kind: "review",
      login: "owner-two",
      state: "APPROVED",
      commit_id: "c".repeat(40),
      via_app: null,
    });
  });

  it("looks for approvals on this pull request and on the one that brought in each named spec", async () => {
    const root = makeRepo({ ...OWNERS, ...specFiles("900", { slug: "fixture" }) });
    const specCommit = (await import("./helpers.mjs"))
      .git(root, "log", "-1", "--format=%H", "main", "--", "specs/900-fixture/spec.md")
      .trim();
    commit(root, { "app/src/existing.ts": "export const v = 2;\n" }, "feat: build\n\nSpec: 900\nTask: T-001");
    const { gh, calls } = fakeGitHub({ [`GET /commits/${specCommit}/pulls`]: [{ number: 3 }] });
    expect(await candidatePulls(gh, root, { pr: "7", base: "main" })).toEqual([7, 3]);
    expect(calls.map((c) => c.key)).toEqual(["GET /pulls", "GET /pulls", `GET /commits/${specCommit}/pulls`]);
    expect(calls[0].query).toBe("?state=all&per_page=10&head=example-org:s/900-fixture");
  });

  // @ac 092/AC-008
  it("keeps every pull request of three named specs, each with four, taking the specs in turn", async () => {
    const root = makeRepo(OWNERS);
    const routes = {};
    for (const [id, first] of [
      ["900", 11],
      ["901", 21],
      ["902", 31],
    ]) {
      const sha = commit(root, specFiles(id, { slug: `fixture-${id}` }), `spec ${id}`);
      routes[`GET /commits/${sha}/pulls`] = [0, 1, 2, 3].map((k) => ({ number: first + k }));
    }
    commit(root, { "app/src/existing.ts": "export const v = 2;\n" }, "feat: build\n\nSpec: 900, 901, 902\nTask: 900/T-001");
    const { gh } = fakeGitHub(routes);
    // On the base the limit of 10 cut spec 902's pull requests after the first; each spec's first now comes early.
    expect(await candidatePulls(gh, root, { pr: "7", base: "main" })).toEqual([
      7, 11, 21, 31, 12, 22, 32, 13, 23, 33, 14, 24, 34,
    ]);
  });
});

describe("approval-github: events", () => {
  it.each([
    ["issue_comment", { action: "edited", issue: { pull_request: {} }, comment: apiComment() }, "comment edited, not created"],
    ["issue_comment", { action: "created", issue: {}, comment: apiComment() }, "the comment is on an issue, not a pull request"],
    [
      "issue_comment",
      { action: "created", issue: { pull_request: {} }, comment: apiComment({ body: "LGTM" }) },
      "the comment is not an approval",
    ],
    [
      "pull_request_review",
      { action: "submitted", review: { state: "commented" }, pull_request: apiPull() },
      "the review is 'COMMENTED', not an approval",
    ],
    ["push", {}, "event 'push' is not a comment or a review"],
  ])("ignores %s %#", (name, payload, reason) => {
    expect(eventSignal(name, payload)).toEqual({ ignore: reason });
  });

  it("records an owner's comment: posts the record, bound to the head's content, then re-runs the failed ci jobs", async () => {
    const origin = makeRepo(OWNERS);
    const head = commit(origin, specFiles("900", { slug: "fixture" }), "spec 900");
    const hash = contentHash(read(origin, "specs/900-fixture/spec.md"), read(origin, "specs/900-fixture/acceptance.feature"));
    git(origin, "update-ref", "refs/pull/7/head", head);
    // The workflow's checkout: a clone on the default branch, with the pull request's head not yet fetched.
    const root = makeRepo();
    git(root, "remote", "add", "origin", origin);
    git(root, "fetch", "-q", "origin", "main");
    write(root, { ".factory/event.json": { action: "created", issue: { number: 7, pull_request: {} }, comment: apiComment() } });
    const fake = fakeGitHub({
      "GET /pulls/7": apiPull({ head }),
      "POST /issues/7/comments": (c) => ({ id: 1, body: c.body.body }),
      "GET /actions/workflows/ci.yml/runs": {
        workflow_runs: [{ id: 55, event: "pull_request", status: "completed", conclusion: "failure" }],
      },
      "POST /actions/runs/55/rerun-failed-jobs": {},
    });
    const out = sink();
    const code = await runOnEvent(root, ["--event", ".factory/event.json", "--event-name", "issue_comment"], out, env, {
      fetch: fake.fetch,
    });
    expect(code).toBe(0);
    const posted = fake.calls.find((c) => c.key === "POST /issues/7/comments").body.body;
    expect(parseRecords(posted)).toEqual([
      { spec: "900", hash, by: "owner-one", source: "comment", source_id: 4101, commit: head },
    ]);
    expect(fake.calls.map((c) => c.key).slice(-2)).toEqual([
      "GET /actions/workflows/ci.yml/runs",
      "POST /actions/runs/55/rerun-failed-jobs",
    ]);
    expect(out.lines).toEqual([
      "approval: recorded (spec 900) on pull request 7",
      "approval: re-ran the failed jobs of ci.yml run 55",
    ]);
  });

  it("replies with the reason and re-runs nothing when the comment does not count, and skips a fork", async () => {
    const origin = makeRepo(OWNERS);
    const head = commit(origin, specFiles("900", { slug: "fixture" }), "spec 900");
    git(origin, "update-ref", "refs/pull/7/head", head);
    const root = makeRepo();
    git(root, "remote", "add", "origin", origin);
    git(root, "fetch", "-q", "origin", "main");
    const event = (comment) =>
      write(root, { ".factory/event.json": { action: "created", issue: { number: 7, pull_request: {} }, comment } });
    event(apiComment({ user: { login: "passer-by", type: "User" } }));
    const fake = fakeGitHub({ "GET /pulls/7": apiPull({ head }), "POST /issues/7/comments": {} });
    const out = sink();
    await runOnEvent(root, ["--event", ".factory/event.json", "--event-name", "issue_comment"], out, env, { fetch: fake.fetch });
    expect(fake.calls.at(-1).body.body).toBe(
      "Not recorded as an approval:\n- @passer-by is not a listed code owner (factory/owners.json)",
    );
    expect(fake.calls.map((c) => c.key)).toEqual(["GET /pulls/7", "POST /issues/7/comments"]);
    event(apiComment());
    const fork = fakeGitHub({ "GET /pulls/7": apiPull({ head, headRepo: "someone/fork" }) });
    const out2 = sink();
    await runOnEvent(root, ["--event", ".factory/event.json", "--event-name", "issue_comment"], out2, env, { fetch: fork.fetch });
    expect([out2.lines, fork.calls.length]).toEqual([["approval: ignored (the pull request comes from a fork)"], 1]);
  });

  it.each([
    [
      "a green run",
      [{ id: 9, event: "pull_request", status: "completed", conclusion: "success" }],
      "ci.yml run 9 is already green; nothing to re-run",
      0,
    ],
    [
      "no run",
      [{ id: 9, event: "push", status: "completed", conclusion: "failure" }],
      `no ci.yml run for ${"a".repeat(7)} to re-run`,
      0,
    ],
  ])("re-runs nothing for %s", async (_name, runs, message, posts) => {
    const fake = fakeGitHub({ "GET /actions/workflows/ci.yml/runs": { workflow_runs: runs } });
    expect(await rerunGate(fake.gh, "a".repeat(40))).toBe(message);
    expect(fake.calls.filter((c) => c.key.startsWith("POST")).length).toBe(posts);
  });

  it("waits for a ci run that is still going, then re-runs its failed jobs", async () => {
    let polls = 0;
    const fake = fakeGitHub({
      "GET /actions/workflows/ci.yml/runs": () => ({
        workflow_runs: [
          { id: 9, event: "pull_request", status: ++polls < 3 ? "in_progress" : "completed", conclusion: "failure" },
        ],
      }),
      "POST /actions/runs/9/rerun-failed-jobs": {},
    });
    const waits = [];
    const done = await rerunGate(fake.gh, "a".repeat(40), { sleep: async (ms) => waits.push(ms), waitMs: 5 });
    expect([done, waits, fake.calls.at(-1).key]).toEqual([
      "re-ran the failed jobs of ci.yml run 9",
      [5, 5],
      "POST /actions/runs/9/rerun-failed-jobs",
    ]);
    const stuck = fakeGitHub({
      "GET /actions/workflows/ci.yml/runs": { workflow_runs: [{ id: 9, event: "pull_request", status: "queued" }] },
    });
    expect(await rerunGate(stuck.gh, "a".repeat(40), { sleep: async () => {}, attempts: 2 })).toContain("was still running");
  });
});

describe("approval-github: evidence for the gate", () => {
  it("writes evidence the gate's decision can be made from", async () => {
    const root = makeRepo(OWNERS);
    commit(root, specFiles("900", { slug: "fixture" }), "spec 900");
    const hash = contentHash(read(root, "specs/900-fixture/spec.md"), read(root, "specs/900-fixture/acceptance.feature"));
    const specCommit = git(root, "log", "-1", "--format=%H").trim();
    const record = `<!-- factory:spec-approval ${JSON.stringify({ v: 1, spec: "900", hash, by: "owner-one", source: "comment", source_id: 4101, commit: specCommit })} -->`;
    const fake = fakeGitHub({
      [`GET /commits/${specCommit}/pulls`]: [{ number: 7 }],
      "GET /pulls/7": apiPull(),
      "GET /issues/7/comments": [
        apiComment(),
        apiComment({
          id: 4999,
          user: { login: "github-actions[bot]", type: "Bot" },
          performed_via_github_app: { slug: "github-actions" },
          body: record,
        }),
      ],
      "GET /pulls/7/reviews": [],
    });
    const out = sink();
    expect(
      await runEvidence(root, ["--pr", "7", "--base", "main", "--out", ".factory/evidence.json"], out, env, {
        fetch: fake.fetch,
      }),
    ).toBe(0);
    expect(out.lines).toEqual(["approval evidence: 2 comment(s) and review(s) from pull request(s) 7 -> .factory/evidence.json"]);
    const evidence = JSON.parse(read(root, ".factory/evidence.json"));
    expect(approvalFromEvidence(evidence, { id: "900", hash, owners: ["owner-one"] })).toMatchObject({
      ok: true,
      by: "owner-one",
    });
  });

  it("refuses to run without a token or a repository", async () => {
    await expect(runEvidence(makeRepo(), ["--out", "e.json"], sink(), {})).rejects.toThrow("no GitHub token (GITHUB_TOKEN)");
    await expect(runEvidence(makeRepo(), ["--out", "e.json"], sink(), { GITHUB_TOKEN: "t" })).rejects.toThrow(
      "is not an owner/name repository",
    );
  });
});
