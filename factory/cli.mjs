#!/usr/bin/env node
// The factory CLI: `npm run factory -- <command>`. Commands: compile, approve, approval, gate, doctor, prove-red, atlas, atlas:build, present, next, stop,
// aside, landable, report, promotion,
// and the agent-lane commands (F2): preflight, metrics, surfaces, qa-recount, collection, flake, quarantine, retro,
// quality-score, holdout, review.
// Each prints what failed, why, and the command that fixes it; exit code 0 = pass, 1 = fail, 2 = usage error.
import { FactoryError, findRoot } from "./lib/repo.mjs";

const USAGE = `usage: npm run factory -- <command> [args]   (global: --root <dir>)

  compile NNN [--draft]        spec + tasks.yaml -> specs/NNN-*/workorder.json (--draft: unapproved, the gate refuses it)
  approve NNN --by <email>     a human code owner records agreement to the spec (never run by an agent or CI)
  approval record|check|evidence|on-event …   approval on the pull request: record an owner's comment or review, check a
                               spec against evidence, fetch the evidence (CI), handle a comment or review event (workflow)
  gate --base <ref> [--head <ref>]   the CI spec gate: trailers, lanes, approval, task globs, atlas
       [--approval-evidence <file>] [--pull-url <url>]   approval on the pull request, and where an owner gives it
  doctor [--skip-tests]        factory health: hooks, guard tests, CI checks, skills, CODEOWNERS, links
  prove-red --base <ref>       new/changed @ac tests must fail on the merge base, on an assertion
  atlas [--base <ref>]         feature atlas checks (tags, names, built => tested; with --base: PR checks)
  atlas:build [--out <file>]   render docs/features/features.json to one HTML page
  present NNN [--out <file>]   render the spec's plan page from its files (default .factory/pages/NNN/index.html)
       [--evidence <file>] [--pull-url <url>]   the approval band: approved by whom, or the button to approve
       [--result --report <file>]   the result band instead, from the build report (factory report NNN --json)
  next NNN [--evidence <file>] [--branch <ref>] [--json]   the task(s) to build next on the build branch, done, the stop
                               that blocks the build, or a refusal without an approval that covers the plan
  aside NNN --reason <id> --task T-xxx --detail <text>   give up on one task and go on with the rest
                               (specs/NNN-slug/aside.json); reasons: review-limit, ci-red, cannot-build; report,
                               landable and promotion name it, and deleting its entry brings the task back
  stop NNN --reason <id> --task T-xxx --detail <text>   stop the whole build (specs/NNN-slug/stop.json): the owner's
                               brake, reason owner-asked (older stops: review-limit, ci-red, file-outside-task,
                               spec-change); a person clears it by deleting the file
  landable --pr <n> [--facts <file>] [--evidence <file>] [--review-root <dir>]… [--json]   may this task pull request
                               merge into its build branch? yes only for an open pull request into the build branch
                               (origin's), CI's result passed and the review passed on the head from the build branch;
                               into the landing branch (dev), a finished build's: yes only when every task is merged or
                               set aside (and one is merged), no stop, result passed, report lists nothing blocking and main requires a pull request; prints
                               the head_sha to pin the merge to; a pull request into main is refused: a human merges to
                               main. Merges nothing
  report NNN [--json] [--evidence <file>] [--branch <ref>] [--pull-url <url>] [--review-root <dir>]…   each task's
                               state and the differences from the approved plan (exit 1 when there are any, or a stop),
                               from the build branch's tip checked out; --review-root may be given more than once
  report NNN --notify          the owner's message, at most three plain lines: the spec, landed on the landing branch or
                               stopped (reason, task), and the result page's address (page.json); prints, sends nothing
  promotion [--facts <file>] [--json]   what a promotion of the landing branch (dev) to main would carry: the specs and
                               tasks its Spec:/Task: trailers name, CI's result on its head, whether it contains main's
                               head (exit 1 when result did not pass or it does not); merges nothing, opens nothing

  preflight <lane>             agent lanes: run or skip with a notice (review|qa|security|retro|holdout)
  metrics record|from-run …    append JSON lines to the factory-data branch (or --local <file>, --dry-run)
  surfaces --base <ref>        QA surfaces a change touches, from factory/surface-map.yaml (--files a b … also works)
  qa-recount <evidence.json>   recount agent QA results; render the evidence comment and issue bodies
  collection <report.json> …   test files on disk == test files executed, per level
  flake <run.json> <run.json> … tests with mixed results across runs
  quarantine [--report <f>]    validate factory/quarantine.yaml; judge a report with quarantined tests not gating
  retro --metrics <dir> …      the weekly retro's numbers (docs/retros/ format)
  retro pending               the oldest week whose published retro has no narrative (--ref, --retros, --out <dir>)
  retro publish <file>         publish a finished retro; refused if anything but Narrative and Action items changed
  quality-score [--check]      generate docs/QUALITY_SCORE.md (or check it is current)
  holdout validate|score|issues …  holdout scenario format, satisfaction score, redacted issue bodies
  review run --base <ref>      the builder's last act: Codex reviews base..HEAD under the base's REVIEW.md (--out <file>)
  review check                 is the latest review of this task a review of HEAD? (stale, blocking and not run exit 1)`;

const COMMANDS = {
  compile: async () => (await import("./compile.mjs")).runCompile,
  approve: async () => (await import("./approve.mjs")).runApprove,
  approval: async () => (await import("./approval.mjs")).runApproval,
  gate: async () => (await import("./gate.mjs")).runGate,
  doctor: async () => (await import("./doctor.mjs")).runDoctor,
  "prove-red": async () => (await import("./prove-red.mjs")).runProveRed,
  atlas: async () => (await import("./atlas.mjs")).runAtlas,
  "atlas:build": async () => (await import("./atlas-build.mjs")).runAtlasBuild,
  present: async () => (await import("./present.mjs")).runPresent,
  next: async () => (await import("./build.mjs")).runNext,
  stop: async () => (await import("./build.mjs")).runStop,
  aside: async () => (await import("./build.mjs")).runAside,
  landable: async () => (await import("./build.mjs")).runLandable,
  report: async () => (await import("./build.mjs")).runReport,
  promotion: async () => (await import("./promotion.mjs")).runPromotion,
  preflight: async () => (await import("./preflight.mjs")).runPreflight,
  metrics: async () => (await import("./metrics.mjs")).runMetrics,
  surfaces: async () => (await import("./surfaces.mjs")).runSurfaces,
  "qa-recount": async () => (await import("./qa.mjs")).runQa,
  collection: async () => (await import("./test-health.mjs")).runCollection,
  flake: async () => (await import("./test-health.mjs")).runFlake,
  quarantine: async () => (await import("./test-health.mjs")).runQuarantine,
  retro: async () => (await import("./retro.mjs")).runRetro,
  "quality-score": async () => (await import("./quality-score.mjs")).runQualityScore,
  holdout: async () => (await import("./holdout.mjs")).runHoldout,
  review: async () => (await import("./review.mjs")).runReview,
};

const out = { log: (s) => console.log(s), err: (s) => console.error(s) };

async function main(argv) {
  const args = [...argv];
  const rootIdx = args.indexOf("--root");
  const root = findRoot(rootIdx >= 0 ? args.splice(rootIdx, 2)[1] : undefined);
  const cmd = args.shift();
  if (!cmd || cmd === "help" || cmd === "--help" || !COMMANDS[cmd]) {
    console.error(cmd && !["help", "--help"].includes(cmd) ? `unknown command '${cmd}'\n\n${USAGE}` : USAGE);
    return 2;
  }
  try {
    return await (
      await COMMANDS[cmd]()
    )(root, args, out);
  } catch (e) {
    if (e instanceof FactoryError) {
      console.error(`${cmd}: FAIL\n  x ${e.message}${e.fix ? `\n    fix: ${e.fix}` : ""}`);
      return 1;
    }
    throw e;
  }
}

process.exitCode = await main(process.argv.slice(2));
