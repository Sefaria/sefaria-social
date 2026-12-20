// Acceptance tests for spec 091 (the owner approves one plan page, the build runs to the end, one pull request to main).
// CLI only, so they load on the merge base and fail there on an assertion. Spec 900 is an invented fixture.
// @feature OPS-100 A plan page and a result page for every spec, rendered from its files
import { describe, expect, it } from "vitest";
import { cli, exists, makeRepo, read, specFiles, write } from "./helpers.mjs";

const DIR = "specs/900-fixture";
const PAGE = ".factory/pages/900/index.html";
const TITLE = "A page with <b>x</b> in its title";

const TASKS = [
  "- id: T-001",
  "  title: Render the first part",
  "  acs: [AC-001, AC-002]",
  '  files: ["app/src/one.ts", "app/src/one.test.ts"]',
  "  depends_on: []",
  '  verify: ["npm test"]',
  "- id: T-002",
  "  title: Render the second part",
  "  acs: [AC-003]",
  '  files: ["app/src/two.ts"]',
  "  depends_on: [T-001]",
  '  verify: ["npm test"]',
  "",
].join("\n");

const PLAN = [
  "# Plan: spec 900",
  "",
  "## Approach",
  "",
  "Two tasks.",
  "",
  "## Test strategy",
  "",
  "| Criterion | Test                          |",
  "| --------- | ----------------------------- |",
  "| AC-001    | Render a fixture and read it  |",
  "",
  "## Risks",
  "",
  "| Risk                         | What the plan does about it   |",
  "| ---------------------------- | ----------------------------- |",
  "| The page says something else | Facts come from the files     |",
  "",
].join("\n");

const FIGURE =
  '<figure><svg viewBox="0 0 10 10" role="img" aria-label="Flow of the build"><rect width="10" height="10"/></svg>' +
  "<figcaption>Flow of the build</figcaption></figure>\n";

/** A fixture repo with spec 900: three criteria, two tasks, a plan with both tables and one figure. Override any file. */
function repoWith(files = {}) {
  const root = makeRepo();
  write(root, {
    ...specFiles("900", { slug: "fixture", title: TITLE, acs: ["AC-001", "AC-002", "AC-003"], tasks: TASKS }),
    [`${DIR}/plan.md`]: PLAN,
    [`${DIR}/figures.html`]: FIGURE,
    ...files,
  });
  return root;
}

const hrefs = (html) => [...html.matchAll(/\b(?:href|src)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]);

describe("spec 091: the plan page", () => {
  // @ac 091/AC-001
  it("writes one self-contained page that names every criterion, every task with its criteria and files, the risks and the figure", () => {
    const root = repoWith();
    const r = cli(root, ["present", "900"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(PAGE);
    const html = read(root, PAGE);
    expect(["AC-001", "AC-002", "AC-003"].filter((id) => !html.includes(id))).toEqual([]);
    expect(["T-001", "T-002", "Render the first part", "Render the second part"].filter((s) => !html.includes(s))).toEqual([]);
    expect(["app/src/one.ts", "app/src/one.test.ts", "app/src/two.ts"].filter((f) => !html.includes(f))).toEqual([]);
    expect(html).toContain("The page says something else");
    expect(html).toContain("Facts come from the files");
    expect(html).toContain("Render a fixture and read it");
    expect(html).toContain(FIGURE.trim());
  });

  // @ac 091/AC-001
  it("loads nothing from outside itself: no script, no stylesheet link, no import, every link a fragment", () => {
    const root = repoWith();
    expect(cli(root, ["present", "900"]).code).toBe(0);
    const html = read(root, PAGE);
    expect(html.match(/<script|<link|@import|<iframe|url\(/gi)).toBe(null);
    expect(hrefs(html).filter((h) => !h.startsWith("#"))).toEqual([]);
    expect(html.match(/<style>/g)).toEqual(["<style>"]);
  });

  // @ac 091/AC-001
  it("escapes a value taken from a file: markup in the spec's title is shown, not rendered", () => {
    const root = repoWith();
    expect(cli(root, ["present", "900"]).code).toBe(0);
    const html = read(root, PAGE);
    expect(html).toContain("A page with &lt;b&gt;x&lt;/b&gt; in its title");
    expect(html.includes("<b>x</b>")).toBe(false);
  });

  // @ac 091/AC-001
  it("writes to --out when it is given", () => {
    const root = repoWith();
    const r = cli(root, ["present", "900", "--out", "out/page.html"]);
    expect(r.code).toBe(0);
    expect(read(root, "out/page.html")).toContain("T-002");
    expect(exists(root, PAGE)).toBe(false);
  });
});

describe("spec 091: a spec the page cannot show is refused", () => {
  /** Run present with --out and return what a refusal must show: the code, the output and whether the file exists. */
  const refused = (root) => {
    const r = cli(root, ["present", "900", "--out", "out/page.html"]);
    return { code: r.code, out: r.out, written: exists(root, "out/page.html") || exists(root, PAGE) };
  };

  // @ac 091/AC-003
  it("refuses a spec with no plan", () => {
    const r = refused(repoWith({ [`${DIR}/plan.md`]: null }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${DIR}/plan.md`);
    expect(r.out).toContain("no plan");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a spec with no tasks", () => {
    const r = refused(repoWith({ [`${DIR}/tasks.yaml`]: null }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${DIR}/tasks.yaml`);
    expect(r.out).toContain("no tasks");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a plan without a Risks table", () => {
    const r = refused(
      repoWith({ [`${DIR}/plan.md`]: "# Plan\n\n## Approach\n\nTwo tasks.\n\n## Risks\n\nNone worth a table.\n" }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toContain("Risks");
    expect(r.out).toContain(`${DIR}/plan.md`);
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a task that names a criterion the spec does not have", () => {
    const r = refused(repoWith({ [`${DIR}/tasks.yaml`]: TASKS.replace("acs: [AC-003]", "acs: [AC-003, AC-009]") }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("T-002");
    expect(r.out).toContain("AC-009");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a criterion that no task names", () => {
    const r = refused(repoWith({ [`${DIR}/tasks.yaml`]: TASKS.replace("acs: [AC-001, AC-002]", "acs: [AC-001]") }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("AC-002");
    expect(r.out).toContain("no task");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("refuses a figure that contains a script", () => {
    const r = refused(repoWith({ [`${DIR}/figures.html`]: `${FIGURE}<script>alert(1)</script>\n` }));
    expect(r.code).toBe(1);
    expect(r.out).toContain(`${DIR}/figures.html`);
    expect(r.out).toContain("<script");
    expect(r.written).toBe(false);
  });

  // @ac 091/AC-003
  it("removes the page an earlier run wrote when the spec can no longer be shown", () => {
    const root = repoWith();
    expect(cli(root, ["present", "900"]).code).toBe(0);
    expect(exists(root, PAGE)).toBe(true);
    write(root, { [`${DIR}/tasks.yaml`]: TASKS.replace("acs: [AC-003]", "acs: [AC-003, AC-009]") });
    const r = cli(root, ["present", "900"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("AC-009");
    expect(exists(root, PAGE)).toBe(false);
  });
});

describe("spec 091: present's arguments", () => {
  // @ac 091/AC-003
  it.each([
    ["an --out outside the repository", ["--out", "../outside.html"], "--out must name a file inside the repository"],
    ["an --out under specs/", ["--out", "specs/900-fixture/page.html"], "--out must name a file outside specs/"],
    ["an --out with no file", ["--out"], "--out needs a file"],
    ["an --out=file form", ["--out=page.html"], "unknown argument '--out=page.html'"],
    ["an unknown flag", ["--result"], "unknown argument '--result'"],
    ["a second spec number", ["901"], "give one spec number"],
  ])("refuses %s as a usage error, writing nothing", (_name, extra, named) => {
    const root = repoWith();
    const r = cli(root, ["present", "900", ...extra]);
    expect(r.code).toBe(2);
    expect(r.out).toContain(`present: ${named}`);
    expect(exists(root, PAGE)).toBe(false);
    expect(exists(root, "specs/900-fixture/page.html")).toBe(false);
  });
});
