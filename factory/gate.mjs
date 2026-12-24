// `npm run factory -- gate --base <ref> [--head <ref>]`: the CI spec gate (plan 5.4). "No spec, no code."
// Reads the PR's changed files (merge-base...head) and commit trailers (base..head) from git, so it runs the same in CI, in a
// terminal and in fixture repos. Every failure names the missing piece and the command that fixes it.
// Approval (spec 087): a matching entry in specs/approvals.json, or an owner's approval on the pull request, read from the
// evidence file CI hands over (`--approval-evidence`). Without evidence, CI fails the approval and a local run reports it as
// not checked. An approval lasts for the build (spec 094): a spec changed since is approved when every change was recorded
// (since-approval.mjs), until its build is finished; a protected path stays as the approved plan named it.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { loadOwners, validApprovals } from "./approval.mjs";
import { mergedTasks } from "./build.mjs";
import {
  FactoryError,
  changedFiles,
  mergeBase,
  readAtRef,
  readJson,
  readText,
  resolveRef,
  trailers,
  tryGit,
} from "./lib/repo.mjs";
import { approvalOf, howToRecord, specChanges, unapprovedProtected } from "./since-approval.mjs";
import { defaultRef } from "./lib/branches.mjs";
import { matchAny } from "./lib/glob.mjs";
import { isDependencyFile, isHousekeeping, isProduct, isProtected, isSpec } from "./lib/paths.mjs";
import {
  APPROVALS,
  CHANGELOG,
  FEATURES,
  NON_HUMAN_EMAIL,
  approvalState,
  contentHash,
  fileHash,
  findSpecDir,
  loadApprovals,
  loadFeatures,
  loadSpec,
  normalizeId,
  schemaProblems,
} from "./lib/spec.mjs";

/** Rule ids; each has a negative test tagged `@guard gate/<id>` in factory/test/gate.test.mjs (doctor checks). */
export const RULES = [
  "housekeeping",
  "trivial-lane",
  "spec-pr",
  "trailers",
  "spec-exists",
  "workorder",
  "approved",
  "task-exists",
  "task-globs",
  "spec-and-code",
  "finished-spec",
  "protected-widened",
  "atlas",
];

export const TRIVIAL_MAX_LINES = 30;

const SPEC_ASSETS = /^specs\/(\d{3})-[^/]+\/(spec\.md|acceptance\.feature)$/;

/**
 * Evaluate the gate. Returns { lane, failures: [{rule, message, why?, fix}], notices: [string], files }.
 * @param {string} root
 * @param {{ base: string, head?: string, evidence?: object|null, mustCheck?: boolean, pullUrl?: string }} opts
 *   evidence: comments and reviews of the candidate pull requests (factory/approval.mjs); mustCheck: fail an approval that
 *   cannot be checked (CI) instead of reporting it as not checked (a local run); pullUrl: where an owner approves.
 */
export function evaluateGate(root, opts) {
  const failures = [];
  const notices = [];
  const fail = (rule, message, fix, why) => failures.push({ rule, message, fix, why });
  const baseSha = resolveRef(root, opts.base);
  const headSha = resolveRef(root, opts.head ?? "HEAD");
  const mb = mergeBase(root, baseSha, headSha);
  const files = changedFiles(root, baseSha, headSha);
  const result = (lane) => ({ lane, failures, notices, files });
  if (files.length === 0) return result("empty");

  const nonHousekeeping = files.filter((f) => !isHousekeeping(f.path));
  if (nonHousekeeping.length === 0) {
    notices.push(`housekeeping only (${files.length} file(s): docs, READMEs, snapshots, ignore files); no spec needed`);
    return result("housekeeping");
  }

  const governed = nonHousekeeping.filter((f) => !isSpec(f.path));
  const specFiles = nonHousekeeping.filter((f) => isSpec(f.path));

  // A spec PR: spec assets (plus housekeeping) only. Agreement comes from the code owner's review; check the files are valid.
  if (governed.length === 0) {
    const ids = new Set(specFiles.map((f) => f.path.match(/^specs\/(\d{3})-/)?.[1]).filter(Boolean));
    for (const id of ids) {
      try {
        const spec = loadSpec(root, id);
        for (const p of spec.problems)
          fail("spec-pr", `spec ${id} is not valid: ${p}`, `Fix ${spec.specRel}; see specs/README.md.`);
      } catch (e) {
        if (!(e instanceof FactoryError)) throw e;
        if (!/does not exist/.test(e.message)) fail("spec-pr", e.message, e.fix ?? "Fix the spec files.");
      }
    }
    if (specFiles.some((f) => f.path === APPROVALS)) {
      const { data, problems } = loadApprovals(root);
      for (const p of problems)
        fail("spec-pr", `${APPROVALS} is not valid: ${p}`, "Only 'npm run factory -- approve' writes it.");
      for (const [id, entry] of Object.entries(data))
        if (NON_HUMAN_EMAIL.test(entry.by ?? ""))
          fail(
            "spec-pr",
            `spec ${id} approval is by '${entry.by}', a bot or agent identity`,
            "A human code owner re-runs 'npm run factory -- approve'.",
          );
    }
    notices.push(
      `spec PR (${[...ids].join(", ") || "specs/"}): a human code owner approves it by commenting 'approve spec NNN' on the pull request (or by running 'npm run factory -- approve NNN --by <email>')`,
    );
    return result("spec");
  }

  // Trivial lane: computed, never self-declared.
  const lines = nonHousekeeping.reduce((n, f) => n + f.added + f.deleted, 0);
  const why = [];
  if (lines > TRIVIAL_MAX_LINES) why.push(`${lines} changed lines (> ${TRIVIAL_MAX_LINES})`);
  const added = nonHousekeeping.filter((f) => f.status === "A" || f.status === "C");
  if (added.length) why.push(`new file(s): ${added.map((f) => f.path).join(", ")}`);
  const prot = nonHousekeeping.filter((f) => isProtected(f.path));
  if (prot.length) why.push(`protected path(s): ${prot.map((f) => f.path).join(", ")}`);
  const deps = nonHousekeeping.filter((f) => isDependencyFile(f.path));
  if (deps.length) why.push(`dependency change: ${deps.map((f) => f.path).join(", ")}`);
  if (specFiles.length) why.push(`spec files changed: ${specFiles.map((f) => f.path).join(", ")}`);
  if (why.length === 0) {
    notices.push(
      `trivial lane: ${lines} changed line(s), no new files, no protected paths, no dependency change; no spec needed`,
    );
    return result("trivial");
  }

  // Full lane: a spec, an approved work order, and every changed file inside a named task.
  const notTrivial = `Not trivial because: ${why.join("; ")}.`;
  const tr = trailers(root, baseSha, headSha);
  const specIds = [
    ...new Set(
      tr
        .filter((t) => t.key.toLowerCase() === "spec")
        .flatMap((t) => t.value.split(/[\s,]+/))
        .filter(Boolean),
    ),
  ];
  const taskRefs = [
    ...new Set(
      tr
        .filter((t) => t.key.toLowerCase() === "task")
        .flatMap((t) => t.value.split(/[\s,]+/))
        .filter(Boolean),
    ),
  ];
  if (specIds.length === 0) {
    fail(
      "trailers",
      "no 'Spec:' trailer on any commit in this PR",
      "Build from a work order: run /build-task (it adds 'Spec: NNN' and 'Task: NNN/T-xxx' trailers), or add them: git commit --amend --trailer 'Spec: NNN' --trailer 'Task: NNN/T-001'. No spec yet? Shape one with /shape-spec.",
      notTrivial,
    );
    return result("full");
  }
  if (taskRefs.length === 0)
    fail(
      "trailers",
      "no 'Task:' trailer on any commit in this PR",
      "Add the task with its spec: git commit --amend --trailer 'Task: NNN/T-001' (one per task built).",
      notTrivial,
    );

  const approvals = loadApprovals(root);
  // Owners come from the merge base, so a pull request cannot add its own author to the list.
  const owners = opts.evidence ? loadOwners(root, mb) : null;
  const where = opts.pullUrl ?? opts.evidence?.pulls?.[0]?.url ?? "the spec's pull request";
  /** Approval on the pull request of `spec` as it is now: { ok, by, url, changes } | { ok: false, reasons } | null (no evidence). */
  const onPull = (spec) => {
    if (!opts.evidence) return null;
    if (owners.problems.length) return { ok: false, reasons: owners.problems };
    return approvalOf(root, spec, opts.evidence, { owners: owners.owners, head: headSha });
  };
  const specs = new Map();
  /** Specs whose agreed text (spec.md, acceptance.feature) this PR changes. */
  const changedSpecs = new Set(specFiles.map((f) => f.path.match(SPEC_ASSETS)?.[1]).filter(Boolean));
  for (const raw of specIds) {
    let id;
    try {
      id = normalizeId(raw);
      const spec = loadSpec(root, id);
      specs.set(id, spec);
    } catch (e) {
      if (!(e instanceof FactoryError)) throw e;
      fail("spec-exists", `Spec: ${raw} — ${e.message}`, e.fix ?? "Shape the spec with /shape-spec.");
      continue;
    }
    const spec = specs.get(id);
    const woRel = `${spec.dir}/workorder.json`;
    let wo;
    try {
      wo = readJson(root, woRel, null);
    } catch (e) {
      fail("workorder", e.message, `Recompile: npm run factory -- compile ${id}`);
      continue;
    }
    if (!wo) {
      fail(
        "workorder",
        `spec ${id} has no work order (${woRel})`,
        `Plan and compile it: /plan-spec ${id}, then npm run factory -- compile ${id}`,
      );
      continue;
    }
    const woProblems = schemaProblems("workorder", wo);
    if (woProblems.length)
      fail("workorder", `${woRel} is not valid: ${woProblems.join("; ")}`, `Recompile: npm run factory -- compile ${id}`);
    spec.workorder = wo;
    const approval = approvalState(approvals.data, spec);
    const remote = approval.ok ? null : onPull(spec);
    if (remote?.ok) {
      // Approved on the pull request: nothing is committed for it, so a work order compiled before approval is accepted.
      notices.push(`spec ${id} approved on its pull request by @${remote.by} (${remote.url})`);
      spec.approval = remote;
      for (const c of remote.changes) notices.push(`spec ${id} changed since the approval in ${c.commit.slice(0, 7)}: ${c.why}`);
      if (remote.changes.length && finishedAt(root, spec, remote.commit, mb) && changedSpecs.has(id))
        fail(
          "finished-spec",
          `spec ${id} is already built on the base, and this PR changes it`,
          `New work on a finished spec needs its own approval: a code owner comments 'approve spec ${id}' on ${where}.`,
        );
    } else if (!approval.ok && remote === null && !opts.mustCheck) {
      notices.push(
        `spec ${id}: approval not checked here (no access to GitHub); CI checks it. To approve: a code owner comments 'approve spec ${id}' on ${where}`,
      );
    } else if (!approval.ok) {
      const file = `${approval.reason}${wo.approved === false ? "; the work order was compiled with --draft" : ""}.`;
      const pull = remote
        ? ` On the pull request: ${remote.reasons.join("; ")}.`
        : " Approval on the pull request was not checked: the gate was given no evidence.";
      fail(
        "approved",
        `spec ${id} not approved`,
        `A code owner comments 'approve spec ${id}' on ${where} (or runs 'npm run factory -- approve ${id} --by <their email>' and 'npm run factory -- compile ${id}', and commits ${APPROVALS} and ${woRel}).`,
        `${file}${pull}`,
      );
    } else if (NON_HUMAN_EMAIL.test(approval.entry.by)) {
      fail(
        "approved",
        `spec ${id} approval is by '${approval.entry.by}', a bot or agent identity`,
        `A human code owner runs 'npm run factory -- approve ${id} --by <their email>'.`,
      );
    } else if (wo.approved !== true) {
      fail(
        "workorder",
        `spec ${id} is approved but ${woRel} is still a draft`,
        `Recompile without --draft: npm run factory -- compile ${id}`,
      );
    } else notices.push(`spec ${id} approved by ${approval.entry.by} (${APPROVALS})`);
    if (wo.spec_sha !== spec.sha || wo.feature_sha !== spec.featureSha)
      fail(
        "workorder",
        `${woRel} is stale: spec.md or acceptance.feature changed after it was compiled`,
        `Recompile: npm run factory -- compile ${id}`,
      );
    else {
      const tasksText = readText(root, `${spec.dir}/tasks.yaml`);
      if (tasksText !== null && wo.tasks_sha !== fileHash(tasksText))
        fail(
          "workorder",
          `${woRel} is stale: tasks.yaml changed after it was compiled`,
          `Recompile: npm run factory -- compile ${id}`,
        );
    }
  }

  // Named tasks.
  const tasks = [];
  for (const ref of taskRefs) {
    const m = ref.match(/^(?:(\d{1,3})\/)?(T-\d{3})$/);
    const candidates = [...specs.values()].filter((s) => s.workorder && (!m?.[1] || s.id === normalizeId(m[1])));
    const found = m
      ? candidates.flatMap((s) => s.workorder.tasks.filter((t) => t.id === m[2]).map((t) => ({ spec: s, task: t })))
      : [];
    if (found.length === 0) {
      if (specs.size && [...specs.values()].every((s) => s.workorder))
        fail(
          "task-exists",
          `Task: ${ref} is not a task of spec ${[...specs.keys()].join(", ")}`,
          "Use a task id from the work order, with its spec: Task: NNN/T-001.",
        );
    } else if (found.length > 1) {
      fail(
        "task-exists",
        `Task: ${ref} is ambiguous (several named specs have it)`,
        `Write it as ${found.map(({ spec }) => `Task: ${spec.id}/${m[2]}`).join(" or ")}, the spec whose task it is.`,
      );
    } else tasks.push(found[0]);
  }

  // Coverage: every changed governed file matches a glob of a named task. A task is its own spec's (a qualified
  // `Task: NNN/T-xxx` resolved above), so it covers only what that spec's task names.
  const covers = (task, f) => matchAny(task.files, f.path) || (f.oldPath && matchAny(task.files, f.oldPath));
  const bootstrap = readAtRef(root, mb, "factory/gate.mjs") === null;
  const uncovered = [];
  let exempt = 0;
  for (const f of governed) {
    if (bootstrap && !isProduct(f.path)) {
      exempt++;
      continue;
    }
    if (!tasks.some(({ task }) => covers(task, f))) uncovered.push(f.path);
  }
  if (tasks.length)
    notices.push(
      `named tasks: ${tasks
        .map(({ spec, task }) => `${spec.id}/${task.id} covers ${governed.filter((f) => covers(task, f)).length} changed file(s)`)
        .join("; ")}`,
    );
  if (exempt)
    notices.push(
      `bootstrap: the base has no factory/gate.mjs, so this PR introduces the factory; ${exempt} non-product file(s) are exempt from task coverage this once`,
    );
  if (uncovered.length && tasks.length)
    fail(
      "task-globs",
      `${uncovered.length} changed file(s) are outside the named task(s) ${tasks.map((t) => `${t.spec.id}/${t.task.id}`).join(", ")}: ${uncovered.join(", ")}`,
      "Add the files to the task's 'files' in tasks.yaml and recompile (npm run factory -- compile NNN --draft), which the owner's final review lists; or move these changes to their own PR.",
    );

  // Protected paths stay as the approved plan named them, whatever a task's file list was widened to since.
  for (const spec of specs.values()) {
    if (!spec.approval) continue;
    const mine = governed.filter((f) => tasks.some((t) => t.spec === spec && covers(t.task, f)));
    const paths = mine.flatMap((f) => [f.path, f.oldPath].filter(Boolean));
    const elsewhere = tasks.filter((t) => t.spec !== spec);
    const beyond = unapprovedProtected(root, spec, spec.approval, paths);
    if (!beyond.known) {
      if (paths.some(isProtected))
        notices.push(`spec ${spec.id}: the approval covers no readable plan, so protected paths were not compared with it`);
      continue;
    }
    const left = beyond.paths.filter((p) => !elsewhere.some(({ task }) => matchAny(task.files, p)));
    if (left.length)
      fail(
        "protected-widened",
        `spec ${spec.id} changes protected path(s) its approved plan does not name: ${[...new Set(left)].join(", ")}`,
        `Do without them (or set the task aside: npm run factory -- aside ${spec.id} …), or a code owner approves the plan as it is now: comment 'approve spec ${spec.id}' on ${where}.`,
      );
  }

  // A change to an agreed spec is never mixed into product code: it is a recorded change, a commit of its own (spec 094).
  const productChanged = governed.some((f) => isProduct(f.path));
  if (productChanged) {
    const baseApprovals = parseJsonSafe(readAtRef(root, mb, APPROVALS)) ?? {};
    for (const id of changedSpecs) {
      let dir;
      try {
        dir = findSpecDir(root, id);
      } catch {
        dir = specFiles
          .find((f) => f.path.startsWith(`specs/${id}-`))
          .path.split("/")
          .slice(0, 2)
          .join("/");
      }
      const baseSpec = readAtRef(root, mb, `${dir}/spec.md`);
      const baseFeature = readAtRef(root, mb, `${dir}/acceptance.feature`);
      if (baseSpec === null || baseFeature === null) continue; // a new spec arriving with its first build
      const baseHash = contentHash(baseSpec, baseFeature);
      const agreedOnBase =
        baseApprovals[id]?.sha === baseHash ||
        (opts.evidence &&
          validApprovals(opts.evidence, { id, owners: owners.owners }).some(
            (a) => a.hash === baseHash || isAncestor(root, a.commit, mb),
          ));
      const recorded = specChanges(root, { id, dir }, { since: mb, head: headSha });
      if (agreedOnBase && !recorded.ok)
        fail(
          "spec-and-code",
          `this PR changes the agreed spec ${id} (${dir}) and product code together`,
          `Record the spec change: ${howToRecord(id)}.`,
          `${recorded.reasons.join("; ")}.`,
        );
    }
  }

  // Atlas: a task that completes a feature updates its entry in the same PR.
  const completes = [...new Set(tasks.flatMap(({ task }) => task.completes ?? []))];
  if (completes.length) {
    const changed = new Set(files.map((f) => f.path));
    if (!changed.has(FEATURES))
      fail(
        "atlas",
        `task(s) complete ${completes.join(", ")} but ${FEATURES} is not updated in this PR`,
        `Set each entry's status to 'built', list its tagged tests, and add a line to ${CHANGELOG}.`,
      );
    else {
      const atlas = loadFeatures(root).data.features ?? [];
      for (const id of completes) {
        const e = atlas.find((x) => x.id === id);
        if (!e)
          fail(
            "atlas",
            `${id} is missing from ${FEATURES}`,
            `Recompile the spec (it creates planned entries), then mark it built.`,
          );
        else if (!["built", "verified"].includes(e.status) || e.tests.length === 0)
          fail(
            "atlas",
            `${id} is completed by this PR but its atlas entry is '${e.status}' with ${e.tests.length} test(s)`,
            `Set status 'built' and list the tests tagged '@feature ${id}' in ${FEATURES}.`,
          );
      }
      if (!changed.has(CHANGELOG))
        fail("atlas", `${CHANGELOG} has no line for ${completes.join(", ")}`, `Add one line per feature built to ${CHANGELOG}.`);
    }
  }
  return result("full");
}

const isAncestor = (root, a, b) =>
  /^[0-9a-f]{7,40}$/.test(a ?? "") && tryGit(root, ["merge-base", "--is-ancestor", a, b]) !== null;

/** Is every task of the plan approved at `commit` already merged in `base`? False when that plan cannot be read. */
function finishedAt(root, spec, commit, base) {
  let plan;
  try {
    plan = YAML.parse(readAtRef(root, commit, `${spec.dir}/tasks.yaml`) ?? "");
  } catch {
    return false;
  }
  if (!Array.isArray(plan) || plan.length === 0) return false;
  const merged = mergedTasks(root, spec, { branch: base, since: commit });
  return plan.every((t) => merged.includes(t?.id));
}

function parseJsonSafe(text) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function formatGate(res) {
  const out = [];
  out.push(`spec-gate: ${res.failures.length ? "FAIL" : "PASS"} (lane: ${res.lane}, ${res.files.length} changed file(s))`);
  for (const f of res.failures) {
    out.push(`  x ${f.message}`);
    if (f.why) out.push(`    why: ${f.why}`);
    out.push(`    fix: ${f.fix}`);
  }
  for (const n of res.notices) out.push(`  notice: ${n}`);
  return out.join("\n");
}

export function runGate(root, args, out, env = process.env) {
  const get = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const base = get("--base") ?? env.FACTORY_BASE ?? defaultRef(root);
  const head = get("--head") ?? "HEAD";
  const evidenceFile = get("--approval-evidence") ?? env.FACTORY_APPROVAL_EVIDENCE;
  let evidence = null;
  if (evidenceFile) {
    const full = path.resolve(root, evidenceFile);
    if (!existsSync(full))
      throw new FactoryError(`approval evidence ${evidenceFile} does not exist`, "Pass --approval-evidence <file>, or omit it.");
    try {
      evidence = JSON.parse(readFileSync(full, "utf8"));
    } catch (e) {
      throw new FactoryError(`approval evidence ${evidenceFile} is not valid JSON: ${e.message}`, "Regenerate the evidence.");
    }
    if (evidence === null || typeof evidence !== "object" || !Array.isArray(evidence.pulls))
      throw new FactoryError(`approval evidence ${evidenceFile} has no 'pulls' list`, "Regenerate the evidence.");
  }
  // CI must check approval; a person's terminal, or a session without access to GitHub, reports it as not checked.
  const on = (v) => Boolean(v) && v !== "false" && v !== "0";
  const mustCheck = on(env.GITHUB_ACTIONS) || on(env.CI);
  const pullUrl = get("--pull-url") ?? env.FACTORY_PULL_URL;
  const res = evaluateGate(root, { base, head, evidence, mustCheck, pullUrl });
  const text = formatGate(res);
  (res.failures.length ? out.err : out.log)(text);
  if (env.GITHUB_ACTIONS === "true") {
    for (const f of res.failures) out.log(`::error title=spec-gate::${f.message}. Fix: ${f.fix}`);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `\`\`\`\n${text}\n\`\`\`\n`);
  }
  return res.failures.length ? 1 : 0;
}
