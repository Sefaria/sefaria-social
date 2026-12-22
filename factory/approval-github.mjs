// The GitHub side of approval on the pull request (spec 087). Everything that talks to the REST API lives here, behind a small
// client whose `fetch` is injectable, so the rules in approval.mjs stay pure and these functions are tested against a fake of
// the API's real paths.
//   approval evidence   CI's spec-gate job: write the comments and reviews of the candidate pull requests to a file
//   approval on-event   the spec-approval workflow: turn one comment or review event into a record, post it, re-run the gate
// The workflow runs this file from the default branch and treats the pull request's content as data (git show), never as code.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FactoryError, git, readJson, resolveRef, trailers, tryGit } from "./lib/repo.mjs";
import { loadOwners, phraseSpecs, recordSignal, specHashAt } from "./approval.mjs";

const API_VERSION = "2022-11-28";
/** The workflow whose failed jobs are re-run after an approval, so `result` is re-evaluated with no new commit. */
export const CI_WORKFLOW = "ci.yml";
/** At most this many pull requests are read for approval evidence: room for several specs' (spec 092 names three). */
const MAX_PULLS = 20;

/** A client for one repository. `fetch` is injectable; a non-2xx answer is an error naming the request. */
export function client({ token, repo, api = "https://api.github.com", fetch = globalThis.fetch }) {
  if (!token) throw new FactoryError("no GitHub token (GITHUB_TOKEN)", "Run this from a workflow, or export GITHUB_TOKEN.");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? ""))
    throw new FactoryError(`'${repo}' is not an owner/name repository (GITHUB_REPOSITORY)`, "Export GITHUB_REPOSITORY.");
  const call = async (method, p, body) => {
    const res = await fetch(`${api}/repos/${repo}${p}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": API_VERSION,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new FactoryError(`GitHub answered ${res.status} to ${method} ${p}`, "Check the token's permissions.");
    return res.status === 204 ? null : res.json();
  };
  return {
    repo,
    get: (p) => call("GET", p),
    post: (p, body) => call("POST", p, body ?? {}),
    /** Every page of a list endpoint (100 per page, at most 10 pages). */
    async getAll(p) {
      const all = [];
      for (let page = 1; page <= 10; page++) {
        const items = await call("GET", `${p}${p.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
        all.push(...items);
        if (items.length < 100) break;
      }
      return all;
    },
  };
}

/** An issue comment from the REST API or a webhook payload, as a signal. */
export function commentSignal(c) {
  return {
    kind: "comment",
    id: c.id,
    url: c.html_url,
    login: c.user?.login ?? "",
    type: c.user?.type ?? "",
    via_app: c.performed_via_github_app?.slug ?? null,
    body: c.body ?? "",
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

/** A pull request review from the REST API ("APPROVED") or a webhook payload ("approved"), as a signal. */
export function reviewSignal(r) {
  return {
    kind: "review",
    id: r.id,
    url: r.html_url,
    login: r.user?.login ?? "",
    type: r.user?.type ?? "",
    via_app: r.performed_via_github_app?.slug ?? null,
    body: r.body ?? "",
    state: String(r.state ?? "").toUpperCase(),
    commit_id: r.commit_id,
    created_at: r.submitted_at,
    updated_at: r.submitted_at,
  };
}

const pullInfo = (p) => ({
  number: p.number,
  url: p.html_url,
  author: p.user?.login ?? "",
  head_sha: p.head?.sha,
  base_ref: p.base?.ref,
  same_repo: p.head?.repo?.full_name === p.base?.repo?.full_name,
});

/** The comments and reviews of the given pull requests, in the shape approvalFromEvidence reads. */
export async function fetchEvidence(gh, numbers) {
  const pulls = [];
  for (const n of numbers) {
    const p = pullInfo(await gh.get(`/pulls/${n}`));
    const comments = (await gh.getAll(`/issues/${n}/comments`)).map(commentSignal);
    const reviews = (await gh.getAll(`/pulls/${n}/reviews`)).map(reviewSignal);
    pulls.push({ number: p.number, url: p.url, author: p.author, comments, reviews });
  }
  return { repo: gh.repo, pulls };
}

/** How many of the latest commits that changed a spec's files are asked for their pull requests, besides the first. */
const SPEC_COMMITS = 20;

/**
 * The commits at `ref` that changed `files`, for finding the pull request that holds an approval: the first of all, which
 * brought them in, then the latest ones, newest first. A spec changed during its build (spec 094) was approved on the pull
 * request of an older commit, so the last one alone would miss it.
 */
export function approvalCommits(root, ref, files) {
  const shas = (tryGit(root, ["log", "--format=%H", ref, "--", ...files]) ?? "").split("\n").filter(Boolean);
  return [...new Set([...shas.slice(-1), ...shas.slice(0, SPEC_COMMITS)])];
}

/** The numbers in GitHub's answer to GET `p`, which crosses a boundary: only a list of pull requests is read. */
export async function pullNumbers(gh, p) {
  const pulls = await gh.get(p);
  if (
    !Array.isArray(pulls) ||
    !pulls.every((x) => x !== null && typeof x === "object" && Number.isInteger(x.number) && x.number > 0)
  )
    throw new FactoryError(
      `GitHub's answer to GET ${p} is not a list of pull requests with positive integer numbers`,
      "Run it again; if it persists, check the API, or pass the evidence as a file: --evidence <file>.",
    );
  return pulls.map((x) => x.number);
}

/**
 * The pull requests, open or not, from the branches a spec is written and built on: `s/<folder>` and `b/<folder>`. GitHub
 * names a commit's merged pull request only when the commit is on the default branch, so once a spec's pull request is
 * merged into the landing branch, asking by commit no longer finds the approval on it (spec 094).
 */
export async function branchPulls(gh, dir) {
  const owner = gh.repo.split("/")[0];
  const folder = path.posix.basename(dir);
  const numbers = [];
  for (const kind of ["s", "b"])
    numbers.push(...(await pullNumbers(gh, `/pulls?state=all&per_page=10&head=${owner}:${kind}/${folder}`)));
  return numbers;
}

/**
 * The pull requests where a spec this change builds on may have been approved: the current one, and those of the spec's
 * branches (branchPulls) and of the commits that changed each named spec's spec.md or acceptance.feature (approvalCommits). The current one first, then the specs' in
 * turn, at most MAX_PULLS.
 */
export async function candidatePulls(gh, root, { pr, base, head = "HEAD" }) {
  const numbers = new Set(pr ? [Number(pr)] : []);
  const headSha = resolveRef(root, head);
  const ids = new Set();
  if (base) {
    const baseSha = resolveRef(root, base);
    for (const t of trailers(root, baseSha, headSha))
      if (t.key.toLowerCase() === "spec")
        for (const v of t.value.split(/[\s,]+/)) if (/^\d{1,3}$/.test(v)) ids.add(v.padStart(3, "0"));
    for (const line of (tryGit(root, ["diff", "--name-only", `${baseSha}...${headSha}`]) ?? "").split("\n")) {
      const m = line.match(/^specs\/(\d{3})-/);
      if (m) ids.add(m[1]);
    }
  }
  const groups = [];
  for (const id of [...ids].sort()) {
    const found = specHashAt(root, headSha, id);
    if (!found) continue;
    const group = new Set(await branchPulls(gh, found.dir));
    for (const sha of approvalCommits(root, headSha, [`${found.dir}/spec.md`, `${found.dir}/acceptance.feature`]))
      for (const n of await pullNumbers(gh, `/commits/${sha}/pulls`)) group.add(n);
    groups.push([...group]);
  }
  // The specs in turn (each one's first, then each one's second, …), so one spec's many pull requests never push
  // another spec's out past the limit.
  const longest = Math.max(0, ...groups.map((g) => g.length));
  for (let k = 0; k < longest; k++) for (const g of groups) if (k < g.length) numbers.add(g[k]);
  return [...numbers].slice(0, MAX_PULLS);
}

/**
 * What one webhook event asks for: { signal, number, pull? } or { ignore: reason }.
 * A comment is taken up only when it starts with "approve spec", so ordinary conversation gets no reply.
 */
export function eventSignal(eventName, payload) {
  if (eventName === "issue_comment") {
    if (payload.action !== "created") return { ignore: `comment ${payload.action}, not created` };
    if (!payload.issue?.pull_request) return { ignore: "the comment is on an issue, not a pull request" };
    if (!/^\s*approve specs?\b/i.test(payload.comment?.body ?? "")) return { ignore: "the comment is not an approval" };
    return { signal: commentSignal(payload.comment), number: payload.issue.number };
  }
  if (eventName === "pull_request_review") {
    if (payload.action !== "submitted") return { ignore: `review ${payload.action}, not submitted` };
    const signal = reviewSignal(payload.review);
    if (signal.state !== "APPROVED") return { ignore: `the review is '${signal.state}', not an approval` };
    return { signal, number: payload.pull_request.number, pull: pullInfo(payload.pull_request) };
  }
  return { ignore: `event '${eventName}' is not a comment or a review` };
}

/**
 * Re-run the failed jobs of the latest `ci` run for a commit, waiting for a run that is still going. Returns what it did.
 * @param {{ sleep?: (ms: number) => Promise<void>, attempts?: number, waitMs?: number }} o
 */
export async function rerunGate(gh, sha, o = {}) {
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const attempts = o.attempts ?? 40;
  for (let i = 0; i < attempts; i++) {
    const { workflow_runs: runs } = await gh.get(`/actions/workflows/${CI_WORKFLOW}/runs?head_sha=${sha}&per_page=10`);
    const run = (runs ?? []).filter((r) => r.event === "pull_request")[0];
    if (!run) return `no ${CI_WORKFLOW} run for ${sha.slice(0, 7)} to re-run`;
    if (run.status === "completed") {
      if (run.conclusion === "success") return `${CI_WORKFLOW} run ${run.id} is already green; nothing to re-run`;
      await gh.post(`/actions/runs/${run.id}/rerun-failed-jobs`);
      return `re-ran the failed jobs of ${CI_WORKFLOW} run ${run.id}`;
    }
    await sleep(o.waitMs ?? 15000);
  }
  return `${CI_WORKFLOW} was still running for ${sha.slice(0, 7)} after waiting; re-run its failed jobs by hand`;
}

function option(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** `approval evidence [--pr N] --base <ref> [--head <ref>] --out <file>` */
export async function runEvidence(root, args, out, env = process.env, deps = {}) {
  const file = option(args, "--out");
  if (!file) throw new FactoryError("approval evidence needs --out <file>", "See: npm run factory -- help");
  const gh = client({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY, api: env.GITHUB_API_URL, fetch: deps.fetch });
  const numbers = await candidatePulls(gh, root, {
    pr: option(args, "--pr"),
    base: option(args, "--base"),
    head: option(args, "--head"),
  });
  const evidence = await fetchEvidence(gh, numbers);
  const full = path.resolve(root, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, `${JSON.stringify(evidence, null, 2)}\n`);
  const count = evidence.pulls.reduce((n, p) => n + p.comments.length + p.reviews.length, 0);
  out.log(
    `approval evidence: ${count} comment(s) and review(s) from pull request(s) ${numbers.join(", ") || "(none)"} -> ${file}`,
  );
  return 0;
}

/**
 * `approval on-event [--event <file>] [--event-name <name>] [--dry-run --pull-info <file>]`
 * Dry run: no network at all; prints the reply it would post and the re-run it would request.
 */
export async function runOnEvent(root, args, out, env = process.env, deps = {}) {
  const dry = args.includes("--dry-run");
  const eventFile = option(args, "--event") ?? env.GITHUB_EVENT_PATH;
  const eventName = option(args, "--event-name") ?? env.GITHUB_EVENT_NAME;
  if (!eventFile || !eventName)
    throw new FactoryError("approval on-event needs an event (--event <file> --event-name <name>)", "Run it from the workflow.");
  const payload = readJson(root, path.relative(root, path.resolve(root, eventFile)), null);
  if (payload === null) throw new FactoryError(`event file ${eventFile} is missing`, "Pass the webhook payload.");
  const ev = eventSignal(eventName, payload);
  if (ev.ignore) {
    out.log(`approval: ignored (${ev.ignore})`);
    return 0;
  }
  const gh = dry
    ? null
    : client({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY, api: env.GITHUB_API_URL, fetch: deps.fetch });
  const pull = dry
    ? option(args, "--pull-info")
      ? readJson(root, option(args, "--pull-info"), null)
      : null
    : (ev.pull ?? pullInfo(await gh.get(`/pulls/${ev.number}`)));
  if (!pull?.head_sha || !pull.base_ref)
    throw new FactoryError("no pull request head and base for this event", "Dry run: pass --pull-info <file>.");
  if (pull.same_repo === false) {
    out.log("approval: ignored (the pull request comes from a fork)");
    return 0;
  }
  if (!dry)
    git(root, [
      "fetch",
      "--no-tags",
      "--quiet",
      "origin",
      `+refs/pull/${pull.number}/head:refs/remotes/pull/${pull.number}/head`,
    ]);
  const base = tryGit(root, ["rev-parse", "--verify", "--quiet", `origin/${pull.base_ref}^{commit}`])
    ? `origin/${pull.base_ref}`
    : pull.base_ref;
  const { owners, problems } = loadOwners(root, base);
  const r = problems.length
    ? { ok: false, body: `Not recorded as an approval:\n- ${problems.join("\n- ")}` }
    : recordSignal(root, { signal: ev.signal, author: pull.author, head: pull.head_sha, base, owners });
  // A comment that names no spec (a near miss of the phrase) still gets the reason; phraseSpecs is the single definition.
  const spec = ev.signal.kind === "comment" ? phraseSpecs(ev.signal.body)?.join(", ") : null;
  if (dry) {
    out.log(`would post on pull request ${pull.number}:\n${r.body}`);
    if (r.ok) out.log(`then: re-run the failed jobs of the latest '${CI_WORKFLOW}' run for ${pull.head_sha}`);
    return 0;
  }
  await gh.post(`/issues/${pull.number}/comments`, { body: r.body });
  out.log(`approval: ${r.ok ? "recorded" : "refused"}${spec ? ` (spec ${spec})` : ""} on pull request ${pull.number}`);
  if (r.ok) out.log(`approval: ${await rerunGate(gh, pull.head_sha, deps)}`);
  return 0;
}
