// Approval of a spec on its pull request (spec 087). A code owner comments `approve spec NNN` on a pull request that contains
// the spec (their own included), or, from a different account, submits an approving review. `approval record` turns that signal
// into a record bound to the spec's content hash; the recording workflow posts the record as a comment by its own account.
// `approval check` reads the comments and reviews of the candidate pull requests (the "evidence") and decides.
// Nothing here talks to GitHub: the evidence and the signal are JSON files, so every rule is tested in fixture repositories.
import { FactoryError, git, mergeBase, readAtRef, readJson, resolveRef, tryGit } from "./lib/repo.mjs";
import { contentHash, loadSpec, normalizeId } from "./lib/spec.mjs";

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
];

export const OWNERS_FILE = "factory/owners.json";
/** The account the recording workflow posts as. A record by anyone else is ignored. */
export const RECORDER = { login: "github-actions[bot]", type: "Bot" };

const PHRASE = /^approve spec (\d{3})$/i;
const MARKER = /<!--\s*factory:spec-approval\s+(\{[^\n]*?\})\s*-->/g;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/** The spec id an approval comment names, or null: the whole comment is `approve spec NNN`, nothing else. */
export function phraseSpec(body) {
  const m = String(body ?? "")
    .trim()
    .match(PHRASE);
  return m ? m[1] : null;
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
    if (phraseSpec(signal.body) === null)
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

export function formatRecord(r) {
  const data = { v: 1, spec: r.spec, hash: r.hash, by: r.by, source: r.source, source_id: r.source_id, commit: r.commit };
  return `Recorded: spec ${r.spec} approved by @${r.by} at \`${r.hash}\` (commit ${r.commit.slice(0, 7)}).\n<!-- factory:spec-approval ${JSON.stringify(data)} -->`;
}

/** Records in a comment body: [{ spec, hash, by, source, source_id, commit }]. Malformed markers are skipped. */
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
    out.push({ spec: d.spec, hash: d.hash, by: d.by, source: d.source, source_id: d.source_id, commit: d.commit ?? "" });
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
    const id = phraseSpec(signal.body);
    if (id !== null) ids = [id];
  }
  const records = [];
  for (const id of ids) {
    const found = specHashAt(root, at, id);
    if (!found) {
      reasons.push(`this pull request does not contain spec ${id} (no specs/${id}-*/spec.md at ${at.slice(0, 7)})`);
      continue;
    }
    records.push({ spec: id, hash: found.hash, by: signal.login, source: signal.kind, source_id: signal.id, commit: at });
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
 * Is the spec approved at `hash`, going by the evidence? Returns { ok: true, by, url, pull } or { ok: false, reasons }.
 * @param {{ pulls: Array<{ number: number, url: string, author: string, comments: object[], reviews: object[] }> }} evidence
 * @param {{ id: string, hash: string, owners: string[] }} o
 */
export function approvalFromEvidence(evidence, o) {
  const reasons = [];
  let stale = null;
  let unrecorded = null;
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
        if (why.length === 0) return { ok: true, by: source.login, url: source.url, pull: pull.url };
        reasons.push(...why);
      }
    }
    for (const s of signals) {
      if (recorded.has(`${s.kind}:${s.id}`) || (s.login === RECORDER.login && s.type === RECORDER.type)) continue;
      const names = s.kind === "review" ? s.state === "APPROVED" || s.state === "DISMISSED" : phraseSpec(s.body) === o.id;
      if (!names) continue;
      const why = judgeSignal(s, ctx);
      if (why.length) reasons.push(...why);
      else unrecorded ??= s;
    }
  }
  if (stale) reasons.unshift(`its content changed since the approval by ${stale.by} (recorded at ${stale.hash.slice(0, 19)}…)`);
  if (unrecorded)
    reasons.push(
      `the approval ${unrecorded.kind} by @${unrecorded.login} has not been recorded by ${RECORDER.login} yet (${unrecorded.url})`,
    );
  if (reasons.length === 0) reasons.push(`no code owner has commented 'approve spec ${o.id}' on its pull request`);
  return { ok: false, reasons: [...new Set(reasons)] };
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
    const r = approvalFromEvidence(evidence, { id: spec.id, hash: spec.sha, owners });
    if (r.ok) {
      out.log(`approval ${spec.id}: APPROVED by ${r.by} at ${spec.sha}`);
      out.log(`  ${r.url}`);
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
