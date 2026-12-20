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

  it("refuses an unsafe figures file, naming the file and the attribute", () => {
    expect(refusal(repoWith({ [`${DIR}/figures.html`]: '<svg onload="x()"></svg>' }))?.message).toMatch(
      /specs\/900-fixture\/figures\.html .*attribute "onload" on <svg>/,
    );
  });

  // @guard present/page-complete
  it("refuses a task that depends on a task tasks.yaml does not have", () => {
    const tasks = TASKS().replace("depends_on: []", "depends_on: [T-999]");
    expect(refusal(repoWith({ [`${DIR}/tasks.yaml`]: tasks }))?.message).toMatch(
      /T-001 depends on T-999, which tasks\.yaml does not have/,
    );
  });
});

const FIGURE =
  '<figure><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60" role="img" aria-label="T-001 then T-002">' +
  '<defs><marker id="ar" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="strokeWidth">' +
  '<path d="M0,0 L6,3 L0,6 z" fill="currentColor"/></marker></defs>' +
  '<g class="task"><rect x="4" y="10" width="60" height="30" rx="4" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
  '<text x="34" y="30" text-anchor="middle" font-size="12">T-001</text></g>' +
  '<path d=\'M64,25 L130,25\' stroke="currentColor" marker-end="url(#ar)"/>' +
  '<text x="134" y="30"><tspan>depends on = T-001 &amp; &lt;T-002&gt;</tspan></text></svg>' +
  "<figcaption>The build &amp; its <b>order</b></figcaption></figure>\n";

describe("present: figureProblems", () => {
  // @guard present/figures-safe
  it.each([
    ["a script element", "<svg><script>x()</script></svg>", "<script>"],
    ["a script element in capitals", "<SCRIPT>x()</SCRIPT>", "<SCRIPT>"],
    ["an event attribute", '<svg><rect onclick="x()"/></svg>', 'attribute "onclick" on <rect>'],
    ["an event attribute after a slash", "<svg/onload=x>", "malformed"],
    ["an iframe", '<iframe srcdoc="x"></iframe>', "<iframe>"],
    ["an object", "<object></object>", "<object>"],
    ["an embed", "<embed>", "<embed>"],
    ["a link element", '<link rel="stylesheet">', "<link>"],
    ["a meta element", '<meta http-equiv="refresh">', "<meta>"],
    ["a base element", "<base>", "<base>"],
    ["a style element with an @import", "<style>@import 'x.css';</style>", "<style>"],
    ["an escaped @import", '<style>@\\import "https://example.test/x.css";</style>', "<style>"],
    ["a css image-set() in a style element", "<style>a{background:-webkit-image-set('p.png' 1x)}</style>", "<style>"],
    ["a style attribute", '<rect style="fill:url(https://example.test/p)"/>', 'attribute "style" on <rect>'],
    ["a style attribute with image-set()", "<rect style='fill:image-set(\"https://example.test/p.png\" 1x)'/>", '"style"'],
    ["a link", '<a href="https://example.test/">x</a>', "<a>"],
    ["an href on an allowed element", '<rect href="https://example.test/"/>', 'attribute "href" on <rect>'],
    ["an xlink:href", "<svg><use xlink:href='other.svg#a'/></svg>", "<use>"],
    ["an image", '<img src="pic.png">', "<img>"],
    ["an svg image", '<svg><image href="pic.png"/></svg>', "<image>"],
    ["a srcset with a later external candidate", '<img srcset="#a 1x, https://example.test/p.png 2x">', "<img>"],
    ["a src on an allowed element", '<rect src="https://example.test/p.png"/>', 'attribute "src" on <rect>'],
    ["an animated href", '<svg><set attributeName="href" to="https://example.test/"/></svg>', "<set>"],
    ["an animation", '<svg><animate attributeName="x" values="0;1"/></svg>', "<animate>"],
    ["a foreignObject", "<svg><foreignObject><p>x</p></foreignObject></svg>", "<foreignObject>"],
    ["an external url() in a presentation attribute", '<rect fill="url(https://example.test/p)"/>', "url(#id)"],
    ["a fragment url() followed by another", '<rect fill="url(#a) url(https://example.test/p)"/>', "url(#id)"],
    ["a backslash in a value", '<text font-family="\\75rl">x</text>', "backslash"],
    ["a numeric character reference", '<rect fill="u&#114;l(https://example.test/p)"/>', "character reference"],
    ["a named reference that spells punctuation", '<rect fill="url&lpar;https://example.test/p&rpar;"/>', "character reference"],
    ["nested quotes", `<img title="src='#" src="https://example.test/p.png" alt="'">`, "<img>"],
    ["nested quotes on an allowed element", `<rect class="src='#" src="https://example.test/p.png" id="'"/>`, '"src"'],
    ["an unquoted attribute", "<rect width=10/>", "malformed"],
    ["an attribute with no value", "<rect hidden/>", "malformed"],
    ["a tag that never ends", '<rect width="10"', "malformed"],
    ["a comment", "<svg><!-- x --></svg>", "comment"],
    ["a CDATA section", "<svg><![CDATA[x]]></svg>", "CDATA"],
    ["a doctype", "<!doctype html><svg></svg>", "doctype"],
    ["a processing instruction", '<?xml version="1.0"?><svg></svg>', "processing instruction"],
    ["a stray <", "<p>a < b</p>", "well-formed tag"],
    ["a foreign namespace", '<svg xmlns="http://www.w3.org/1999/xhtml"></svg>', 'attribute "xmlns" on <svg>'],
    ["a closing tag of a refused element", "</script>", "</script>"],
  ])("refuses %s", (_name, html, named) => {
    expect(figureProblems(html).join("\n")).toContain(named);
  });

  it("accepts a realistic figure: svg with a marker, shapes, text and a caption", () => {
    expect(figureProblems(FIGURE)).toEqual([]);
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
