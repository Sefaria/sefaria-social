// Approval of a spec on its pull request (spec 087). A code owner comments `approve spec NNN` on a pull request that contains
// the spec (their own included), or, from a different account, submits an approving review. `approval record` turns that signal
// into a record bound to the spec's content hash; the recording workflow posts the record as a comment by its own account.
// `approval check` reads the comments and reviews of the candidate pull requests (the "evidence") and decides.
// Nothing here talks to GitHub: the evidence and the signal are JSON files, so every rule is tested in fixture repositories.
// Spec 091: a record made at a head that holds the spec's plan.md and tasks.yaml also carries `plan_hash`, so one approval
// covers the plan. A later change to the plan is reported (`planDrift`), never a reason to refuse: only `hash` decides.
import { createHash } from "node:crypto";
import { FactoryError, git, mergeBase, readAtRef, readJson, readText, resolveRef, tryGit } from "./lib/repo.mjs";
import { contentHash, loadSpec, normalizeId } from "./lib/spec.mjs";
// since-approval.mjs imports this module too; both use the other only inside functions.
import { approvalOf } from "./since-approval.mjs";

/** Rule ids; each has a negative test tagged `@guard approval/<id>` (doctor checks). */
export const RULES = [
  "phrase",
  "owner",
  "person",
  "not-via-app",
  "unedited",
  "not-the-author",
  "review-state",
  "spec-in-pull",
  "record-author",
  "record-source",
  "content-hash",
  "plan-hash",
];

export const OWNERS_FILE = "factory/owners.json";
/** The account the recording workflow posts as. A record by anyone else is ignored. */
export const RECORDER = { login: "github-actions[bot]", type: "Bot" };

const PHRASE = /^approve specs? (\d{3}(?:(?:\s*,\s*|\s+)\d{3})*)$/i;
const MARKER = /<!--\s*factory:spec-approval\s+(\{[^\n]*?\})\s*-->/g;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const SHA256 = /^sha256:[0-9a-f]{64}$/;
const HEX_COMMIT = /^[0-9a-f]{7,40}$/;
/** GitHub's comment time: fixed width, so two of them compare as strings in time order. */
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** The files a plan hash covers, in the order they are hashed. */
export const PLAN_FILES = ["plan.md", "tasks.yaml"];

/**
 * The spec ids an approval comment names, or null: the whole comment is `approve spec NNN`, or `approve spec NNN MMM …` for
 * several (spec 094), on one line and nothing else.
 */
export function phraseSpecs(body) {
  const m = String(body ?? "")
    .trim()
    .match(PHRASE);
  return m && !/[\r\n]/.test(m[0]) ? [...new Set(m[1].split(/[\s,]+/))] : null;
}

/** The logins that may approve a spec, from factory/owners.json in the working tree or at a git ref. */
export function loadOwners(root, ref = null) {
  let data;
  try {
    data = ref ? JSON.parse(readAtRef(root, ref, OWNERS_FILE) ?? "null") : readJson(root, OWNERS_FILE, null);
  } catch (e) {
    return { owners: [], problems: [`${OWNERS_FILE} is not valid JSON: ${e.message}`] };
  }
  const where = ref ? `${OWNERS_FILE} at ${ref}` : OWNERS_FILE;
  if (data === null) return { owners: [], problems: [`${where} is missing`] };
  const list = data?.owners;
  if (!Array.isArray(list) || list.length === 0)
    return { owners: [], problems: [`${where} names no owner ({ "owners": ["<github login>"] })`] };
  const problems = [];
  for (const o of list) {
    if (typeof o !== "string" || !LOGIN.test(o)) problems.push(`${where}: '${o}' is not a GitHub login of a person`);
  }
  if (new Set(list.map((o) => String(o).toLowerCase())).size !== list.length) problems.push(`${where} lists a login twice`);
  return { owners: problems.length ? [] : list, problems };
}

const sameLogin = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

/**
 * Does one comment or review count as an owner's approval? Returns the reasons it does not (empty = it counts).
 * @param {object} signal { kind: "comment"|"review", login, type, via_app, body, created_at, updated_at, state? }
 * @param {{ owners: string[], author: string }} ctx the owners list and the pull request's author
 */
export function judgeSignal(signal, ctx) {
  const reasons = [];
  const who = `@${signal.login}`;
  if (signal.type !== "User") reasons.push(`${who} is a bot account; only a person can approve a spec`);
  else if (!ctx.owners.some((o) => sameLogin(o, signal.login)))
    reasons.push(`${who} is not a listed code owner (${OWNERS_FILE})`);
  if (signal.via_app)
    reasons.push(`the ${signal.kind} by ${who} was posted through the app '${signal.via_app}', not by a person`);
  if (signal.kind === "review") {
    if (signal.state !== "APPROVED")
      reasons.push(
        signal.state === "DISMISSED"
          ? `the review was dismissed (review by ${who})`
          : `the review by ${who} is '${signal.state}', not an approval`,
      );
    if (sameLogin(signal.login, ctx.author))
      reasons.push(`${who} is the pull request's author; an author approves with the comment, not a review`);
  } else {
    if (phraseSpecs(signal.body) === null)
      reasons.push(`the comment by ${who} is not exactly 'approve spec NNN' (one line, nothing else)`);
    if (signal.updated_at !== signal.created_at)
      reasons.push(`the approval comment by ${who} was edited after it was posted; post a new one`);
  }
  return reasons;
}

/** Spec folders at a git ref: [{ id, dir }]. */
function specDirsAt(root, ref) {
  const out = tryGit(root, ["ls-tree", "-d", "--name-only", `${ref}:specs`]) ?? "";
  return out
    .split("\n")
    .filter((d) => /^\d{3}-[a-z0-9-]+$/.test(d))
    .map((d) => ({ id: d.slice(0, 3), dir: `specs/${d}` }));
}

/** The content hash of spec `id` at a git ref, or null when the spec is not there. */
export function specHashAt(root, ref, id) {
  const found = specDirsAt(root, ref).find((s) => s.id === id);
  if (!found) return null;
  const spec = readAtRef(root, ref, `${found.dir}/spec.md`);
  const feature = readAtRef(root, ref, `${found.dir}/acceptance.feature`);
  if (spec === null || feature === null) return null;
  return { dir: found.dir, hash: contentHash(spec, feature) };
}

/**
 * The hash of a spec's plan and tasks: sha256 over, for plan.md then tasks.yaml, `<name>\0<byte length>\0<bytes>`, each text
 * with CRLF read as LF. The length prefix keeps the two files apart, so text moved from one to the other changes the hash.
 */
export function planHash(planText, tasksText) {
  const h = createHash("sha256");
  for (const [name, text] of [
    [PLAN_FILES[0], planText],
    [PLAN_FILES[1], tasksText],
  ]) {
    const body = Buffer.from(String(text).replace(/\r\n/g, "\n"), "utf8");
    h.update(`${name}\0${body.length}\0`).update(body);
  }
  return `sha256:${h.digest("hex")}`;
}

/** The plan hash of the spec folder `dir` at a git ref, or null when plan.md or tasks.yaml is missing there. */
export function planHashAt(root, ref, dir) {
  const [plan, tasks] = PLAN_FILES.map((f) => readAtRef(root, ref, `${dir}/${f}`));
  return plan === null || tasks === null ? null : planHash(plan, tasks);
}

/**
 * How the plan and tasks in the working tree differ from the ones the approval covered, read at the record's commit.
 * Returns { known: true, changed: [repo-relative paths] } (a file missing now, or at the commit, counts as changed), or
 * { known: false, reason } when the approved plan cannot be read: no plan_hash, a commit that is not a hex commit or not in
 * this repository, or a plan at that commit that is not the one the record hashed.
 * @param {string} root @param {{ commit?: string, plan_hash?: string|null }} record @param {string} dir the spec folder
 */
export function planDrift(root, record, dir) {
  if (typeof record?.plan_hash !== "string" || !SHA256.test(record.plan_hash))
    return { known: false, reason: "the approval record has no plan_hash" };
  const commit = record.commit;
  if (typeof commit !== "string" || !HEX_COMMIT.test(commit))
    return { known: false, reason: "the approval record's commit is not a hex commit" };
  if (tryGit(root, ["cat-file", "-e", `${commit}^{commit}`]) === null)
    return { known: false, reason: `commit ${commit.slice(0, 7)} is not in this repository (fetch it to compare the plan)` };
  if (planHashAt(root, commit, dir) !== record.plan_hash)
    return {
      known: false,
      reason: `the plan and tasks at commit ${commit.slice(0, 7)} do not match the record's plan_hash`,
    };
  const lf = (t) => (t === null ? null : t.replace(/\r\n/g, "\n"));
  const changed = PLAN_FILES.map((f) => `${dir}/${f}`).filter((rel) => {
    const now = lf(readText(root, rel));
    return now === null || now !== lf(readAtRef(root, commit, rel));
  });
  return { known: true, changed };
}

/** Specs whose spec.md or acceptance.feature a pull request changes (merge base of base and head, to head). */
function specsChanged(root, base, head) {
  const mb = mergeBase(root, resolveRef(root, base), head);
  const ids = new Set();
  for (const line of git(root, ["diff", "--name-only", `${mb}..${head}`]).split("\n")) {
    const m = line.match(/^specs\/(\d{3})-[^/]+\/(spec\.md|acceptance\.feature)$/);
    if (m) ids.add(m[1]);
  }
  return [...ids].sort();
}

/** The reply for a record. `plan_hash` is written only when the record has one; the marker stays `v: 1` either way. */
export function formatRecord(r) {
  const data = { v: 1, spec: r.spec, hash: r.hash, by: r.by, source: r.source, source_id: r.source_id, commit: r.commit };
  if (r.plan_hash !== undefined && r.plan_hash !== null) data.plan_hash = r.plan_hash;
  const plan = typeof data.plan_hash === "string" ? `\nThe approval covers the plan and tasks at \`${data.plan_hash}\`.` : "";
  return `Recorded: spec ${r.spec} approved by @${r.by} at \`${r.hash}\` (commit ${r.commit.slice(0, 7)}).${plan}\n<!-- factory:spec-approval ${JSON.stringify(data)} -->`;
}

/**
 * Records in a comment body: [{ spec, hash, by, source, source_id, commit, plan_hash? }]. Malformed markers are skipped; a
 * malformed `plan_hash` is dropped and the record kept, so it reads as a record that covers no plan.
 */
export function parseRecords(body) {
  const out = [];
  for (const m of String(body ?? "").matchAll(MARKER)) {
    let d;
    try {
      d = JSON.parse(m[1]);
    } catch {
      continue;
    }
    if (d?.v !== 1 || !/^\d{3}$/.test(d.spec ?? "") || !/^sha256:[0-9a-f]{64}$/.test(d.hash ?? "")) continue;
    if (typeof d.by !== "string" || !["comment", "review"].includes(d.source) || d.source_id === undefined) continue;
    const rec = { spec: d.spec, hash: d.hash, by: d.by, source: d.source, source_id: d.source_id, commit: d.commit ?? "" };
    if (typeof d.plan_hash === "string" && SHA256.test(d.plan_hash)) rec.plan_hash = d.plan_hash;
    out.push(rec);
  }
  return out;
}

/**
 * Turn one signal into records, at the content of the pull request's head (a comment) or of the reviewed commit (a review).
 * Returns { ok: true, records, body } or { ok: false, reasons, body } where body is the reply the workflow posts.
 * @param {string} root
 * @param {{ signal: object, author: string, head: string, base?: string, owners: string[] }} o
 */
export function recordSignal(root, o) {
  const { signal } = o;
  const reasons = judgeSignal(signal, { owners: o.owners, author: o.author });
  const at = resolveRef(root, signal.kind === "review" ? (signal.commit_id ?? o.head) : o.head);
  let ids = [];
  if (signal.kind === "review") {
    if (!o.base) throw new FactoryError("approval record needs --base for a review", "Pass the pull request's base ref.");
    ids = specsChanged(root, o.base, at);
    if (ids.length === 0) reasons.push("this pull request changes no spec, so the review approves none");
  } else {
    ids = phraseSpecs(signal.body) ?? [];
  }
  const records = [];
  for (const id of ids) {
    const found = specHashAt(root, at, id);
    if (!found) {
      reasons.push(`this pull request does not contain spec ${id} (no specs/${id}-*/spec.md at ${at.slice(0, 7)})`);
      continue;
    }
    const rec = { spec: id, hash: found.hash, by: signal.login, source: signal.kind, source_id: signal.id, commit: at };
    const plan = planHashAt(root, at, found.dir);
    if (plan !== null) rec.plan_hash = plan;
    records.push(rec);
  }
  if (reasons.length)
    return {
      ok: false,
      reasons,
      body: `Not recorded as an approval:\n${reasons.map((r) => `- ${r}`).join("\n")}`,
    };
  return { ok: true, records, body: records.map(formatRecord).join("\n\n") };
}

/**
 * Every recorded approval of spec `id` whose comment or review still counts, whatever text it was of, oldest record first:
 * [{ by, url, pull, commit, hash, plan_hash }]. A record that names a comment which does not name the spec does not count.
 */
export function validApprovals(evidence, { id, owners }) {
  const found = [];
  for (const pull of evidence.pulls ?? []) {
    const comments = pull.comments ?? [];
    const signals = [...comments, ...(pull.reviews ?? [])];
    for (const c of comments) {
      if (c.login !== RECORDER.login || c.type !== RECORDER.type) continue;
      const at = recordTime(c);
      for (const rec of parseRecords(c.body).filter((r) => r.spec === id)) {
        const s = signals.find((x) => x.kind === rec.source && String(x.id) === String(rec.source_id));
        if (!s || !sameLogin(s.login, rec.by) || judgeSignal(s, { owners, author: pull.author }).length) continue;
        if (s.kind === "comment" && !phraseSpecs(s.body).includes(id)) continue;
        const { commit, hash, plan_hash = null } = rec;
        found.push({ at, by: s.login, url: s.url, pull: pull.url, commit, hash, plan_hash });
      }
    }
  }
  // A stable sort: on a tie the later one in the evidence is the newer.
  return found.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map(({ at: _, ...v }) => v);
}

/** When a record was posted. A time that is not GitHub's UTC form counts as the oldest, so it can never be the newest. */
const recordTime = (c) => (typeof c.created_at === "string" && UTC_TIME.test(c.created_at) ? c.created_at : "");

/**
 * Is the spec approved at `hash`, going by the evidence? Returns { ok: true, by, url, pull, commit, plan_hash } (the matching
 * record's commit, and its plan hash or null when it covers no plan) or { ok: false, reasons, earlier? }: `earlier` is the
 * newest valid approval of another text (one that covers a plan before one that does not), with its `hash`. It approves
 * nothing by itself; since-approval.mjs's approvalOf asks git whether what changed since was recorded.
 * @param {{ pulls: Array<{ number: number, url: string, author: string, comments: object[], reviews: object[] }> }} evidence
 * @param {{ id: string, hash: string, owners: string[] }} o
 */
export function approvalFromEvidence(evidence, o) {
  const reasons = [];
  let stale = null;
  let unrecorded = null;
  // The first valid approval decides, as before; when valid records cover a plan, the newest of them (by the recorder's
  // comment time, the later one in the evidence on a tie) is the one answered, so a re-approval after the plan counts.
  let approved = null;
  let planned = null;
  for (const pull of evidence.pulls ?? []) {
    const comments = pull.comments ?? [];
    const signals = [...comments, ...(pull.reviews ?? [])];
    const ctx = { owners: o.owners, author: pull.author };
    const recorded = new Set();
    for (const c of comments) {
      if (c.login !== RECORDER.login || c.type !== RECORDER.type) continue;
      for (const rec of parseRecords(c.body).filter((r) => r.spec === o.id)) {
        recorded.add(`${rec.source}:${rec.source_id}`);
        const source = signals.find((s) => s.kind === rec.source && String(s.id) === String(rec.source_id));
        const at = recordTime(c);
        if (rec.hash !== o.hash) {
          stale ??= rec;
          continue;
        }
        if (!source) {
          reasons.push(`there is no approval ${rec.source}: the recorded one (${rec.source_id}) has been deleted (${pull.url})`);
          continue;
        }
        if (!sameLogin(source.login, rec.by)) {
          reasons.push(`the record names @${rec.by} but ${rec.source} ${rec.source_id} is by @${source.login}`);
          continue;
        }
        const why = judgeSignal(source, ctx);
        if (why.length === 0) {
          const ok = {
            ok: true,
            by: source.login,
            url: source.url,
            pull: pull.url,
            commit: rec.commit,
            plan_hash: rec.plan_hash ?? null,
          };
          approved ??= ok;
          if (ok.plan_hash !== null && (planned === null || at >= planned.at)) planned = { at, ok };
          continue;
        }
        reasons.push(...why);
      }
    }
    for (const s of signals) {
      if (recorded.has(`${s.kind}:${s.id}`) || (s.login === RECORDER.login && s.type === RECORDER.type)) continue;
      const names = s.kind === "review" ? s.state === "APPROVED" || s.state === "DISMISSED" : phraseSpecs(s.body)?.includes(o.id);
      if (!names) continue;
      const why = judgeSignal(s, ctx);
      if (why.length) reasons.push(...why);
      else unrecorded ??= s;
    }
  }
  if (approved) return planned?.ok ?? approved;
  if (stale) reasons.unshift(`its content changed since the approval by ${stale.by} (recorded at ${stale.hash.slice(0, 19)}…)`);
  if (unrecorded)
    reasons.push(
      `the approval ${unrecorded.kind} by @${unrecorded.login} has not been recorded by ${RECORDER.login} yet (${unrecorded.url})`,
    );
  if (reasons.length === 0) reasons.push(`no code owner has commented 'approve spec ${o.id}' on its pull request`);
  const others = validApprovals(evidence, o).filter((v) => v.hash !== o.hash);
  const earlier = others.findLast((v) => v.plan_hash !== null) ?? others.at(-1);
  return { ok: false, reasons: [...new Set(reasons)], ...(earlier ? { earlier } : {}) };
}

/** Notice lines for `approval check` about the plan: never a refusal, the spec stays approved. */
function planNotices(root, approval, dir) {
  if (approval.plan_hash === null)
    return ["  notice: the approval does not cover a plan (its record has no plan_hash); the plan and tasks are not approved"];
  const drift = planDrift(root, approval, dir);
  if (!drift.known) return [`  notice: the plan cannot be compared with the approved plan: ${drift.reason}`];
  return drift.changed.map((f) => `  notice: ${f} differs from the approved plan (commit ${approval.commit.slice(0, 7)})`);
}

function option(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function readInput(root, rel, what) {
  if (!rel) throw new FactoryError(`approval needs ${what}`, "See: npm run factory -- help");
  const data = readJson(root, rel, null);
  if (data === null || typeof data !== "object")
    throw new FactoryError(`${rel} is missing or not a JSON object`, `Write ${what}.`);
  return data;
}

function ownersOrThrow(root, ref) {
  const { owners, problems } = loadOwners(root, ref ?? null);
  if (problems.length) throw new FactoryError(problems.join("; "), `List the owners' GitHub logins in ${OWNERS_FILE}.`);
  return owners;
}

/**
 * `approval record --signal <file> --pull-author <login> --head <ref> [--base <ref>] [--owners-ref <ref>]`
 * `approval check NNN --evidence <file> [--owners-ref <ref>]`
 * `approval evidence` and `approval on-event` talk to GitHub: see approval-github.mjs.
 */
export function runApproval(root, args, out) {
  const sub = args[0];
  if (sub === "record") {
    const signal = readInput(root, option(args, "--signal"), "--signal <file> (one comment or review as JSON)");
    const author = option(args, "--pull-author");
    if (!author) throw new FactoryError("approval record needs --pull-author <login>", "Pass the pull request's author.");
    if (!["comment", "review"].includes(signal.kind))
      throw new FactoryError("the signal's kind must be 'comment' or 'review'", "Fix the signal file.");
    const base = option(args, "--base");
    const owners = ownersOrThrow(root, option(args, "--owners-ref") ?? base);
    const r = recordSignal(root, { signal, author, head: option(args, "--head") ?? "HEAD", base, owners });
    (r.ok ? out.log : out.err)(r.body);
    return r.ok ? 0 : 1;
  }
  if (sub === "check") {
    const id = normalizeId(args[1] ?? "");
    const evidence = readInput(root, option(args, "--evidence"), "--evidence <file> (comments and reviews as JSON)");
    const owners = ownersOrThrow(root, option(args, "--owners-ref"));
    const spec = loadSpec(root, id);
    const r = approvalOf(root, spec, evidence, { owners });
    if (r.ok) {
      out.log(`approval ${spec.id}: APPROVED by ${r.by} at ${spec.sha}`);
      out.log(`  ${r.url}`);
      for (const c of r.changes) out.log(`  notice: changed since the approval in ${c.commit.slice(0, 7)}: ${c.why}`);
      for (const line of planNotices(root, r, spec.dir)) out.log(line);
      return 0;
    }
    out.err(`approval ${spec.id}: NOT APPROVED at ${spec.sha}`);
    for (const reason of r.reasons) out.err(`  x ${reason}`);
    return 1;
  }
  if (sub === "evidence") return import("./approval-github.mjs").then((m) => m.runEvidence(root, args.slice(1), out));
  if (sub === "on-event") return import("./approval-github.mjs").then((m) => m.runOnEvent(root, args.slice(1), out));
  throw new FactoryError("approval needs a subcommand: record, check, evidence or on-event", "See: npm run factory -- help");
}
