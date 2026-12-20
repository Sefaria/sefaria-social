// Unit and guard tests for factory/present.mjs (the plan page). Guards are tagged @guard present/<rule>; the end-to-end cases
// through the CLI are in acceptance-091.test.mjs.
import { describe, expect, it } from "vitest";
import { makeRepo, specFiles, write } from "./helpers.mjs";
import { RULES, esc, figureProblems, markdownTable, pageModel, renderPage } from "../present.mjs";
import { FactoryError } from "../lib/repo.mjs";

const DIR = "specs/900-fixture";
const TASKS = (acs = ["AC-001", "AC-002"]) =>
  `- id: T-001\n  title: Only task\n  acs: [${acs.join(", ")}]\n  files: ["app/src/one.ts"]\n  depends_on: []\n  verify: ["npm test"]\n`;
const PLAN = "# Plan\n\n## Risks\n\n| Risk | Answer |\n| --- | --- |\n| A risk | An answer |\n";

function repoWith(files = {}) {
  const root = makeRepo();
  write(root, {
    ...specFiles("900", { slug: "fixture", acs: ["AC-001", "AC-002"], tasks: TASKS() }),
    [`${DIR}/plan.md`]: PLAN,
    ...files,
  });
  return root;
}

/** The FactoryError pageModel throws, as { message, fix } (null when it does not throw). */
const refusal = (root) => {
  try {
    pageModel(root, "900");
    return null;
  } catch (e) {
    return e instanceof FactoryError ? { message: e.message, fix: typeof e.fix } : { message: `not a FactoryError: ${e}` };
  }
};

describe("present: rules", () => {
  it("exports its rule ids", () => {
    expect(RULES).toEqual(["page-complete", "figures-safe"]);
  });
});

describe("present: esc", () => {
  it("escapes the five HTML characters and stringifies null as empty", () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(esc(null)).toBe("");
  });
});

describe("present: markdownTable", () => {
  it("reads the header and rows of the first table, keeping escaped pipes in a cell", () => {
    const t = markdownTable("Some text.\n\n| A | B |\n|---|:-:|\n| one | two \\| three |\n| four | five |\n\nAfter.\n");
    expect(t).toEqual({
      header: ["A", "B"],
      rows: [
        ["one", "two | three"],
        ["four", "five"],
      ],
    });
  });

  it("is null when the text holds no table with a row", () => {
    expect(markdownTable("No table here.\n")).toBe(null);
    expect(markdownTable("| A | B |\n| --- | --- |\n")).toBe(null);
  });
});

describe("present: pageModel", () => {
  it("collects the facts from the spec's files", () => {
    const m = pageModel(repoWith({ [`${DIR}/figures.html`]: "<svg></svg>\n" }), "900");
    expect(m.id).toBe("900");
    expect(m.title).toBe("Hello feature");
    expect(m.acs.map((a) => a.id)).toEqual(["AC-001", "AC-002"]);
    expect(m.acs[0].scenarios).toEqual(["AC-001 says hello"]);
    expect(m.tasks).toEqual([
      { id: "T-001", title: "Only task", acs: ["AC-001", "AC-002"], files: ["app/src/one.ts"], depends_on: [] },
    ]);
    expect(m.risks).toEqual({ header: ["Risk", "Answer"], rows: [["A risk", "An answer"]] });
    expect(m.testStrategy).toBe(null);
    expect(m.figures).toBe("<svg></svg>\n");
  });

  it("has no figures when the file is absent", () => {
    expect(pageModel(repoWith(), "900").figures).toBe(null);
  });

  // @guard present/page-complete
  it("refuses a missing plan, missing tasks, a plan without a Risks table, an unknown or an unplaced criterion", () => {
    expect(refusal(repoWith({ [`${DIR}/plan.md`]: null }))?.message).toMatch(/no plan.*plan\.md is missing/);
    expect(refusal(repoWith({ [`${DIR}/tasks.yaml`]: null }))?.message).toMatch(/no tasks.*tasks\.yaml is missing/);
    expect(refusal(repoWith({ [`${DIR}/tasks.yaml`]: "[]\n" }))?.message).toMatch(/no tasks/);
    expect(refusal(repoWith({ [`${DIR}/plan.md`]: "# Plan\n\n## Approach\n\nText.\n" }))?.message).toMatch(/no '## Risks' table/);
    expect(refusal(repoWith({ [`${DIR}/plan.md`]: "## Risks\n\nNone.\n" }))?.message).toMatch(/no '## Risks' table/);
    expect(refusal(repoWith({ [`${DIR}/tasks.yaml`]: TASKS(["AC-001", "AC-002", "AC-007"]) }))?.message).toMatch(
      /T-001 names AC-007, which the spec does not have/,
    );
    expect(refusal(repoWith({ [`${DIR}/tasks.yaml`]: TASKS(["AC-001"]) }))?.message).toMatch(/AC-002 is named by no task/);
    expect(refusal(repoWith({ [`${DIR}/tasks.yaml`]: TASKS(["AC-001"]) }))?.fix).toBe("string");
  });

  // @guard present/page-complete
  it("refuses a tasks file or a spec that does not match its schema, naming the problem", () => {
    expect(refusal(repoWith({ [`${DIR}/tasks.yaml`]: "- acs: [AC-001, AC-002]\n" }))?.message).toMatch(
      /tasks\.yaml .*required property 'id'/,
    );
    expect(refusal(repoWith({ [`${DIR}/spec.md`]: "no frontmatter\n" }))?.message).toMatch(/spec\.md has no YAML frontmatter/);
    expect(
      refusal(repoWith(specFiles("900", { slug: "fixture", acs: ["AC-001", "AC-002"], tasks: TASKS(), fm: { risk: "huge" } })))
        ?.message,
    ).toMatch(/spec\.md frontmatter \/risk/);
  });

  it("refuses an unsafe figures file, naming it", () => {
    expect(refusal(repoWith({ [`${DIR}/figures.html`]: "<svg onload=x></svg>" }))?.message).toMatch(
      /specs\/900-fixture\/figures\.html .*on…= event attribute/,
    );
  });
});

describe("present: figureProblems", () => {
  // @guard present/figures-safe
  it.each([
    ["a script element", "<svg><script>x()</script></svg>", "<script"],
    ["a script element in capitals", "<SCRIPT src=#a></SCRIPT>", "<script"],
    ["an event attribute", '<svg><rect onclick="x()"/></svg>', "on…= event attribute"],
    ["an event attribute after a slash", "<svg/onload=x>", "on…= event attribute"],
    ["an iframe", '<iframe srcdoc="x"></iframe>', "<iframe"],
    ["an object", "<object></object>", "<object"],
    ["an embed", "<embed>", "<embed"],
    ["a link element", '<link rel="stylesheet">', "<link"],
    ["a meta element", '<meta http-equiv="refresh">', "<meta"],
    ["a base element", "<base>", "<base"],
    ["an @import", "<style>@import 'x.css';</style>", "@import"],
    ["a javascript: URL", '<a href="#a" title="javascript:x">', "javascript:"],
    ["an external href", '<a href="https://example.test/">x</a>', 'href "https://example.test/"'],
    ["a relative href", "<a href=page.html>x</a>", 'href "page.html"'],
    ["an xlink:href", "<use xlink:href='other.svg#a'/>", 'xlink:href "other.svg#a"'],
    ["an image src", '<img src="pic.png">', 'src "pic.png"'],
    ["a srcset", '<img srcset="pic.png 2x">', 'srcset "pic.png 2x"'],
    [
      "an external URL in a later srcset candidate",
      '<img srcset="#a 1x, https://example.test/p.png 2x">',
      'srcset candidate "https://example.test/p.png"',
    ],
    ["a css image-set()", "<rect style='fill:image-set(\"https://example.test/p.png\" 1x)'/>", "image-set("],
    ["a css -webkit-image-set()", "<style>a{background:-webkit-image-set('p.png' 1x)}</style>", "image-set("],
    ["a css url()", '<rect style="fill:url(https://example.test/p)"/>', 'url("https://example.test/p")'],
    ["a quoted css url()", "<style>a{background:url( 'x.png' )}</style>", 'url("x.png")'],
    ["an animated href", '<set attributeName="href" to="https://example.test/"/>', "animates an href"],
    ["a css escape", "<style>a{background:\\75rl(x.png)}</style>", "backslash"],
    ["a numeric character reference", '<rect style="background:u&#114;l(https://example.test/p)"/>', "character reference"],
    ["an animated href spelt with a reference", '<set attributeName="h&#114;ef" to="java&#115;cript:x"/>', "character reference"],
    ["a named reference that spells punctuation", '<a href="javascript&colon;x">', "character reference"],
    ["an escaped @import", '<style>@\\import "https://example.test/x.css";</style>', "backslash"],
  ])("refuses %s", (_name, html, named) => {
    expect(figureProblems(html).join("\n")).toContain(named);
  });

  it("accepts inline SVG whose links are fragments", () => {
    const svg =
      '<figure><svg viewBox="0 0 10 10"><defs><marker id="m"/></defs><use href="#m"/><use xlink:href="#m"/>' +
      '<path marker-end="url(#m)" style="fill:url( \'#g\' )"/><text>depends on = T-001 &amp; &lt;T-002&gt; &quot;a&quot;&nbsp;b</text></svg></figure>';
    expect(figureProblems(svg)).toEqual([]);
  });
});

describe("present: renderPage", () => {
  const model = () => pageModel(repoWith(), "900");

  it("escapes every value taken from a file", () => {
    const m = model();
    m.title = "<i>t</i>";
    m.acs[0].text = "<img src=x>";
    m.tasks[0].files = ["<f>"];
    m.risks.rows = [["<r>", "`<c>`"]];
    const html = renderPage(m);
    expect(html.match(/<i>t<\/i>|<img|<f>|<r>|<c>/g)).toBe(null);
    expect(html).toContain("&lt;i&gt;t&lt;/i&gt;");
    expect(html).toContain("<code>&lt;c&gt;</code>");
  });

  it("puts the figures in as they are, and leaves the band's place right after the header", () => {
    const m = model();
    m.figures = "<svg><rect/></svg>";
    const html = renderPage(m);
    expect(html).toContain("<svg><rect/></svg>");
    expect(html.indexOf("<!-- band -->")).toBeGreaterThan(html.indexOf("</header>"));
    expect(html.indexOf("<!-- band -->")).toBeLessThan(html.indexOf('id="criteria"'));
  });

  it("is the same string for the same model", () => {
    expect(renderPage(model())).toBe(renderPage(model()));
  });
});
