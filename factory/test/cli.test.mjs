// What `factory help` lists, what a removed command answers, and that nothing reads an approval or a work order.
// @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, cli, git } from "./helpers.mjs";

const COMMANDS = ["atlas", "atlas:build", "check", "doctor", "promotion", "prove-red", "risk-files"];
const REMOVED_APPROVAL_COMMANDS = [
  "approve",
  "approval",
  "gate",
  "compile",
  "present",
  "next",
  "stop",
  "aside",
  "landable",
  "report",
  "review",
];

/** The command names `help` lists: the lines indented by exactly two spaces. */
const listedCommands = () => [...cli(REPO, ["help"]).stderr.matchAll(/^ {2}([a-z][a-z:-]*)(?= |$)/gm)].map((m) => m[1]);

/**
 * The tracked files under `dirs`, repo-relative, so what a session leaves lying around is not read. The factory's tests are
 * left out (they name what they look for).
 */
const trackedUnder = (...dirs) =>
  git(REPO, "ls-files", "--", ...dirs)
    .split("\n")
    .filter((rel) => rel !== "" && !rel.startsWith("factory/test/"));

/** A file's text, without the permission deny rules of the settings file: a rule that forbids a write reads nothing. */
function textOf(rel) {
  const text = readFileSync(path.join(REPO, rel), "utf8");
  if (rel !== ".claude/settings.json") return text;
  const settings = JSON.parse(text);
  return JSON.stringify({ ...settings, permissions: { ...settings.permissions, deny: [] } });
}

describe("factory: seven commands and no other", () => {
  // @ac 095/AC-005
  it("lists exactly check, risk-files, prove-red, atlas, atlas:build, promotion and doctor in help", () => {
    expect(listedCommands().sort()).toEqual(COMMANDS);
  });

  // @ac 095/AC-005
  it("answers unknown command to every approval, gate, build, review, page and compiler command", () => {
    const answers = REMOVED_APPROVAL_COMMANDS.map((command) => {
      const r = cli(REPO, [command]);
      return [r.code, r.stderr.split("\n")[0]];
    });
    expect(answers).toEqual(REMOVED_APPROVAL_COMMANDS.map((command) => [2, `unknown command '${command}'`]));
  });
});

describe("factory: an approved spec needs no other approval", () => {
  // @ac 095/AC-008
  it("has nothing under factory/, .claude/ or .github/ that reads an approvals file or a work order", () => {
    const named = trackedUnder("factory", ".claude", ".github").filter((rel) =>
      /approvals\.json|workorder|owners\.json/.test(textOf(rel)),
    );
    expect(named).toEqual([]);
  });

  // @ac 095/AC-008
  it("has no list of the people who may approve a spec", () => {
    expect(existsSync(path.join(REPO, "factory/owners.json"))).toBe(false);
  });
});

const REMOVED_LANE_COMMANDS = [
  "preflight",
  "metrics",
  "surfaces",
  "qa-recount",
  "collection",
  "flake",
  "quarantine",
  "retro",
  "quality-score",
  "holdout",
];

describe("factory: the lanes that never ran have no command", () => {
  // @ac 095/AC-005
  it.each(REMOVED_LANE_COMMANDS)("answers unknown command to %s", (command) => {
    const r = cli(REPO, [command]);
    expect(r.stderr).toContain(`unknown command '${command}'`);
    expect(r.code).toBe(2);
  });

  // @ac 095/AC-005
  it("lists none of them in help", () => {
    const listed = [...cli(REPO, ["help"]).stderr.matchAll(/^ {2}([a-z][a-z:-]*)(?= |$)/gm)].map((m) => m[1]);
    expect(listed).toContain("check");
    expect(listed.filter((name) => REMOVED_LANE_COMMANDS.includes(name))).toEqual([]);
  });
});
