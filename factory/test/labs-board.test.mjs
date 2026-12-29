// A Labs story in Ready is an approved spec (spec 096). Skills, rules and documents are text, so each test reads them for what
// they must say and for the agreement they replaced. No network: Shortcut is never called.
// @feature OPS-112 A Labs story in Ready is an approved spec, built without another approval
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, cli, git, makeRepo, specFiles } from "./helpers.mjs";

const read = (rel) => (existsSync(path.join(REPO, rel)) ? readFileSync(path.join(REPO, rel), "utf8") : "");
const flat = (text) => text.replace(/\s+/g, " ");
const skill = (name) => read(`.claude/skills/${name}/SKILL.md`);
const rulesOf = (name) => flat(skill(name).split(/^## Steps[ \t]*$/m)[0]);
const stepsOf = (name) =>
  (skill(name).split(/^## Steps[ \t]*$/m)[1] ?? "")
    .split(/\n(?=\d+\. )/)
    .map(flat)
    .filter((s) => /^\s*\d+\. /.test(s));
/** The index of the first step that holds `text`; the assertion names the text when none does. */
function stepWith(list, text) {
  const at = list.findIndex((s) => s.includes(text));
  expect(at, `a step says "${text}"`).toBeGreaterThanOrEqual(0);
  return at;
}

describe("the owner is questioned in Planning", () => {
  // @ac 096/AC-001
  it("reads the Planning stories, questions, writes the answers into them, and leaves the move to the owner", () => {
    const list = stepsOf("grill-architecture");
    const order = [
      "Read the stories in Planning of the Labs team from Shortcut",
      "Question the owner",
      "Write the answers into each story",
      "ask them to move the ones they approve to Ready",
      "run the `build-spec` skill",
    ].map((text) => stepWith(list, text));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
    const write = list[order[2]];
    expect(write).toContain("Repository: Sefaria/sefaria-social");
    expect(write).toContain("Acceptance criteria");
    expect(write).toContain("always in Planning");
  });
});

describe("Ready is the approval", () => {
  // @ac 096/AC-002
  it("is said by the skill that builds, the rules and the documents", () => {
    expect(rulesOf("build-spec")).toContain("A story of the Labs team that is in Ready is an approved spec");
    expect(rulesOf("build-spec")).toContain("do not wait for another approval");
    for (const rel of [
      "CLAUDE.md",
      ".claude/rules/specs.md",
      "docs/factory-design.md",
      "docs/runbooks/working-in-the-factory.md",
    ])
      expect(flat(read(rel)), rel).toMatch(/story (?:of the Labs team )?in Ready (?:on the \w+ board )?is an approved spec/i);
  });

  // @ac 096/AC-002
  it("has no skill, rule or document left that says a merge, or a comment on a pull request, is the agreement", () => {
    const files = git(REPO, "ls-files", "--", ".claude", ".github", "docs", "factory", "CLAUDE.md", "README.md", "REVIEW.md")
      .split("\n")
      .filter(
        (f) =>
          f !== "" && !/^(?:docs\/(?:decisions|retros)\/|docs\/features\/CHANGELOG\.md$|docs\/PLAN\.md$|factory\/test\/)/.test(f),
      );
    expect(files).toContain("CLAUDE.md");
    const old =
      /spec on the landing branch is agreed|owner merges the spec|merging this pull request agrees|merge is the agreement|merging it is what makes|spec's own pull request|human code owner (?:agrees|approves)/i;
    expect(files.filter((f) => old.test(flat(read(f))))).toEqual([]);
  });

  // @ac 096/AC-003
  it("is read from Shortcut at that moment, and nothing is built when Shortcut cannot be read", () => {
    const rules = rulesOf("build-spec");
    expect(rules).toContain("Start a story only when Shortcut says, at that moment, that it is in Ready");
    expect(rules).toContain("When Shortcut cannot be read, say so and build nothing");
    expect(stepsOf("build-spec")[0]).toContain("In any other state, do not build it");
  });

  // @ac 096/AC-003
  it("is not asked for twice: a stopped build of a story in Building goes on, when that story is named", () => {
    const rules = rulesOf("build-spec");
    expect(rules).toContain("A story in Building was approved when it was in Ready: it needs no second approval");
    expect(rules).toContain("go on from step 3 with the tasks of `plan.md` not merged yet");
    expect(rules).toContain("Never take up a story in Building that you were not asked for");
    expect(stepsOf("build-spec")[1]).toContain("Comment on the story with the spec's number and the build branch");
  });
});

describe("the build and the board", () => {
  // @ac 096/AC-004
  it("moves the story to Building first, then writes the spec and the plan on the build branch, then builds", () => {
    const list = stepsOf("build-spec");
    expect(stepWith(list, "Move the story to Building")).toBe(0);
    const spec = stepWith(list, "`shape-spec` skill");
    expect(list[spec]).toContain("`plan-spec` skill");
    expect(list[spec]).toContain("they have no pull request of their own");
    expect(stepWith(list, "`build-task` skill")).toBeGreaterThan(spec);
    expect(skill("shape-spec")).not.toMatch(/open the PR/i);
  });

  // @ac 096/AC-005
  it("makes no move but Ready to Building", () => {
    const rules = rulesOf("build-spec");
    expect(rules).toContain("Make one move on the board, Ready to Building");
    expect(rules).toContain("Never move a story to Ready");
    expect(rules).toContain("never to Done");
    expect(rulesOf("grill-architecture")).toContain("Never move a story to Ready");
  });

  // @ac 096/AC-006
  it("names the story in the landing pull request's title and in no task's branch or pull request", () => {
    const list = stepsOf("build-spec");
    expect(list[stepWith(list, "gh pr create --base <landing>")]).toContain("`[sc-<story number>]` at the end of its title");
    expect(list[stepWith(list, "`build-task` skill")]).toContain(
      "No task's branch, commit or pull request carries the story's number",
    );
    expect(list[stepWith(list, "When the builder reports")]).toContain("that nothing names the story");
    expect(rulesOf("build-task")).toContain("No branch, commit or pull request of a task names the Shortcut story");
  });

  // @ac 096/AC-007
  it("goes on to the next Ready story of this repository, and leaves the others alone", () => {
    const list = stepsOf("build-spec");
    expect(list[0]).toContain("A story that names another repository, or none, is not built here");
    expect(list.at(-1)).toContain("go back to step 1 for the next Ready story, until none is left that can be built here");
  });
});

describe("a spec names its story", () => {
  /** What `check` answers on a spec with `fm` in its frontmatter. */
  const checkWith = (fm) => cli(makeRepo(specFiles("102", { fm })), ["check", "102"]);

  // @ac 096/AC-008
  it("in its frontmatter, as a number, and may leave it out", () => {
    expect(checkWith({ story: "49928" }).out).toContain("check 102: PASS");
    expect(checkWith({}).out).toContain("check 102: PASS");
    const wrong = checkWith({ story: "sc-49928" });
    expect(wrong.code).toBe(1);
    expect(wrong.out).toContain("frontmatter /story");
  });
});
