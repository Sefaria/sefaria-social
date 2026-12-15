#!/usr/bin/env node
// A stand-in for the Codex CLI in the factory's tests: copied onto PATH as `codex`. It records how it was called and answers
// as the environment tells it to. No test calls the real Codex.
//   FAKE_CODEX_LOG     file to append one JSON line per call to: { argv, stdin }
//   FAKE_CODEX_MODE    ok (default) | signed-out | fail | slow
//   FAKE_CODEX_OUTPUT  the review text `exec` writes as its last message (mode ok)
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const mode = process.env.FAKE_CODEX_MODE || "ok";
const log = (stdin = "") => {
  if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify({ argv, stdin })}\n`);
};

if (argv[0] === "--version") {
  console.log("codex-cli 9.9.9-fake");
} else if (argv[0] === "login" && argv[1] === "status") {
  log();
  if (mode === "signed-out") {
    console.error("Not logged in");
    process.exitCode = 1;
  } else console.log("Logged in using ChatGPT");
} else if (argv[0] === "exec") {
  const stdin = readFileSync(0, "utf8");
  log(stdin);
  console.error("model: fake-model-1");
  if (mode === "fail") {
    console.error("stream error: the fake codex was told to fail");
    process.exitCode = 1;
  } else if (mode === "slow") {
    await new Promise((resolve) => setTimeout(resolve, 60_000));
  } else {
    const text = process.env.FAKE_CODEX_OUTPUT ?? "";
    const o = argv.indexOf("-o");
    if (o >= 0) writeFileSync(argv[o + 1], text);
    console.log(text);
  }
} else {
  log();
  console.error(`fake codex: unexpected arguments ${JSON.stringify(argv)}`);
  process.exitCode = 2;
}
