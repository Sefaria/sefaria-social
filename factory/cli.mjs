#!/usr/bin/env node
// The factory CLI: `npm run factory -- <command>`. Commands: check, risk-files, prove-red, atlas, atlas:build, promotion,
// doctor. Each prints what failed, why, and the command that fixes it; exit code 0 = pass, 1 = fail, 2 = usage error.
import { FactoryError, findRoot } from "./lib/repo.mjs";

const USAGE = `usage: npm run factory -- <command> [args]   (global: --root <dir>)

  check NNN [--built]          every criterion has a scenario; --built: also a tagged test, and every listed feature built
  risk-files --base <ref>      the files a reviewer must rule on, one per line: auth, webhooks, migrations, and existing
                               tests that lost or changed a line
  prove-red --base <ref>       new/changed @ac tests must fail on the merge base, on an assertion
  atlas [--base <ref>]         feature atlas checks (tags, names, built => tested; with --base: PR checks)
  atlas:build [--out <file>]   render docs/features/features.json to one HTML page
  promotion [--facts <file>] [--json]   what a promotion of the landing branch (dev) to main would carry: the specs its
                               Spec: trailers name, their spec changes, tests that lost lines, CI's result on its head,
                               whether it contains main's head (exit 1 when result did not pass or it does not); merges
                               nothing, opens nothing
  doctor [--skip-tests]        factory health: hooks, guard tests, CI checks, skills, CODEOWNERS, links`;

const COMMANDS = {
  check: async () => (await import("./check.mjs")).runCheck,
  "risk-files": async () => (await import("./risk-files.mjs")).runRiskFiles,
  "prove-red": async () => (await import("./prove-red.mjs")).runProveRed,
  atlas: async () => (await import("./atlas.mjs")).runAtlas,
  "atlas:build": async () => (await import("./atlas-build.mjs")).runAtlasBuild,
  promotion: async () => (await import("./promotion.mjs")).runPromotion,
  doctor: async () => (await import("./doctor.mjs")).runDoctor,
};

const out = { log: (s) => console.log(s), err: (s) => console.error(s) };

async function main(argv) {
  const args = [...argv];
  const rootIdx = args.indexOf("--root");
  const root = findRoot(rootIdx >= 0 ? args.splice(rootIdx, 2)[1] : undefined);
  const cmd = args.shift();
  if (!cmd || cmd === "help" || cmd === "--help" || !Object.hasOwn(COMMANDS, cmd)) {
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
