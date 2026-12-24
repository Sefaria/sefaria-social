// Unit and guard tests for factory/present.mjs (the plan page). Guards are tagged @guard present/<rule>; the end-to-end cases
// through the CLI are in acceptance-091.test.mjs.
import { chmodSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cli, exists, makeRepo, read, specFiles, write } from "./helpers.mjs";
import {
  COPY_SCRIPT,
  RULES,
  esc,
  evidenceProblems,
  figureProblems,
  markdownTable,
  pageModel,
  parseFigures,
  renderFigures,
  renderPage,
  reportProblems,
  STOP_REASONS,
  stopProblems,
} from "../present.mjs";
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

const model = (files) => () => pageModel(repoWith(files), "900");

describe("present: rules", () => {
  it("exports its rule ids", () => {
    expect(RULES).toEqual(["page-complete", "figures-safe", "report-valid", "evidence-valid", "stop-first"]);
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
    expect(renderFigures(m.figures)).toBe("<svg></svg>\n");
  });

  it("has no figures when the file is absent", () => {
    expect(pageModel(repoWith(), "900").figures).toBe(null);
  });

  // @guard present/page-complete
  it("refuses a missing plan, missing tasks, a plan without a Risks table, an unknown or an unplaced criterion", () => {
    expect(model({ [`${DIR}/plan.md`]: null })).toThrow(/no plan.*plan\.md is missing/);
    expect(model({ [`${DIR}/tasks.yaml`]: null })).toThrow(/no tasks.*tasks\.yaml is missing/);
    expect(model({ [`${DIR}/tasks.yaml`]: "[]\n" })).toThrow(/no tasks/);
    expect(model({ [`${DIR}/plan.md`]: "# Plan\n\n## Approach\n\nText.\n" })).toThrow(/no '## Risks' table/);
    expect(model({ [`${DIR}/plan.md`]: "## Risks\n\nNone.\n" })).toThrow(/no '## Risks' table/);
    expect(model({ [`${DIR}/tasks.yaml`]: TASKS(["AC-001", "AC-002", "AC-007"]) })).toThrow(
      /T-001 names AC-007, which the spec does not have/,
    );
    expect(model({ [`${DIR}/tasks.yaml`]: TASKS(["AC-001"]) })).toThrow(/AC-002 is named by no task/);
    expect(model({ [`${DIR}/tasks.yaml`]: TASKS(["AC-001"]) })).toThrow(FactoryError);
  });

  // @guard present/page-complete
  it("refuses a tasks file or a spec that does not match its schema, naming the problem", () => {
    expect(model({ [`${DIR}/tasks.yaml`]: "- acs: [AC-001, AC-002]\n" })).toThrow(/tasks\.yaml .*required property 'id'/);
    expect(model({ [`${DIR}/spec.md`]: "no frontmatter\n" })).toThrow(/spec\.md has no YAML frontmatter/);
    expect(model(specFiles("900", { slug: "fixture", acs: ["AC-001", "AC-002"], tasks: TASKS(), fm: { risk: "huge" } }))).toThrow(
      /spec\.md frontmatter \/risk/,
    );
  });

  // @guard present/page-complete
  it("refuses a task that depends on a task tasks.yaml does not have", () => {
    const tasks = TASKS().replace("depends_on: []", "depends_on: [T-999]");
    expect(model({ [`${DIR}/tasks.yaml`]: tasks })).toThrow(/T-001 depends on T-999, which tasks\.yaml does not have/);
  });

  it("refuses an unsafe figures file, naming the file and the attribute", () => {
    expect(model({ [`${DIR}/figures.html`]: '<svg onload="x()"></svg>' })).toThrow(
      /specs\/900-fixture\/figures\.html .*attribute "onload" on <svg>/,
    );
  });
});

const FIGURE =
  '<figure><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60" role="img" aria-label="T-001 then T-002">' +
  '<defs><marker id="ar" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="strokeWidth">' +
  '<path d="M0,0 L6,3 L0,6 z" fill="currentColor"/></marker></defs>' +
  '<g class="task" transform="translate(4, 10) scale(1.5)"><rect x="0" y="0" width="60" height="30" rx="4" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
  '<text x="30" y="20" text-anchor="middle" font-size="12">T-001</text></g>' +
  '<path d=\'M64,25 L130,25\' stroke="currentColor" marker-end="url(#ar)"/>' +
  '<text x="134" y="30"><tspan>depends on = T-001 &amp; &lt;T-002&gt;</tspan><title>T-002 &quot;waits&quot;</title></text></svg>' +
  "<figcaption>The build &amp; its <b>order</b><br>in two steps</figcaption></figure>\n";

const FIGURE_OUT =
  '<figure><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60" role="img" aria-label="T-001 then T-002">' +
  '<defs><marker id="ar" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="strokeWidth">' +
  '<path d="M0,0 L6,3 L0,6 z" fill="currentColor"/></marker></defs>' +
  '<g class="task" transform="translate(4, 10) scale(1.5)"><rect x="0" y="0" width="60" height="30" rx="4" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
  '<text x="30" y="20" text-anchor="middle" font-size="12">T-001</text></g>' +
  '<path d="M64,25 L130,25" stroke="currentColor" marker-end="url(#ar)"/>' +
  '<text x="134" y="30"><tspan>depends on = T-001 &amp; &lt;T-002&gt;</tspan><title>T-002 &quot;waits&quot;</title></text></svg>' +
  "<figcaption>The build &amp; its <b>order</b><br>in two steps</figcaption></figure>\n";

describe("present: the figures are parsed and rewritten, never inserted", () => {
  // @guard present/figures-safe
  it.each([
    // Elements outside the allowlist, refused by name.
    ["a script element", "<svg><script>x()</script></svg>", "element <script> is not allowed"],
    ["a script element in capitals", "<SCRIPT>x()</SCRIPT>", "element <SCRIPT> is not allowed"],
    ["an iframe", "<iframe></iframe>", "element <iframe> is not allowed"],
    ["an object", "<object></object>", "element <object> is not allowed"],
    ["an embed", "<embed>", "element <embed> is not allowed"],
    ["a link element", "<link>", "element <link> is not allowed"],
    ["a meta element", "<meta>", "element <meta> is not allowed"],
    ["a base element", "<base>", "element <base> is not allowed"],
    ["a style element", "<style></style>", "element <style> is not allowed"],
    ["an img", "<img>", "element <img> is not allowed"],
    ["an a", "<a>x</a>", "element <a> is not allowed"],
    ["an svg image", "<svg><image/></svg>", "element <image> is not allowed"],
    ["a use", "<svg><use/></svg>", "element <use> is not allowed"],
    ["a set", "<svg><set/></svg>", "element <set> is not allowed"],
    ["an animate", "<svg><animate/></svg>", "element <animate> is not allowed"],
    ["a foreignObject", "<svg><foreignObject></foreignObject></svg>", "element <foreignObject> is not allowed"],
    // Attributes outside the allowlist, on allowed elements.
    ["an event attribute", '<svg><rect onclick="x()"/></svg>', 'attribute "onclick" on <rect>: event handlers'],
    ["an event attribute in capitals", '<svg ONLOAD="x()"></svg>', 'attribute "ONLOAD" on <svg>: event handlers'],
    ["a style attribute", '<svg><rect style="fill:url(https://example.test/p)"/></svg>', 'attribute "style" on <rect>'],
    ["an href", '<svg><rect href="https://example.test/"/></svg>', 'attribute "href" on <rect>'],
    ["an xlink:href", "<svg><rect xlink:href='#a'/></svg>", 'attribute "xlink:href" on <rect>'],
    ["a src", '<svg><rect src="https://example.test/p.png"/></svg>', 'attribute "src" on <rect>'],
    ["a srcset", '<svg><rect srcset="#a 1x, https://example.test/p.png 2x"/></svg>', 'attribute "srcset" on <rect>'],
    [
      "nested quotes on a figure",
      `<figure title="src='#" src="https://example.test/p.png" alt="'"></figure>`,
      '"src" on <figure>',
    ],
    ["nested quotes on a rect", `<svg><rect class="src='#" src="https://example.test/p.png" id="'"/></svg>`, '"src" on <rect>'],
    ["a foreign namespace", '<svg xmlns="http://www.w3.org/1999/xhtml"></svg>', 'attribute "xmlns" on <svg> must be'],
    ["a foreign namespace in capitals", '<svg XMLNS="http://www.w3.org/1999/xhtml"></svg>', 'attribute "XMLNS" on <svg> must be'],
    // Values.
    ["an external url()", '<svg><rect fill="url(https://example.test/p)"/></svg>', '"fill" on <rect> holds a "("'],
    [
      "a fragment url() and another",
      '<svg><rect fill="url(#a) url(https://example.test/p)"/></svg>',
      '"fill" on <rect> holds a "("',
    ],
    ["an image-set()", "<svg><rect fill=\"-webkit-image-set('p.png' 1x)\"/></svg>", '"fill" on <rect> holds a "("'],
    [
      "a transform that is not a list of transforms",
      '<svg><g transform="translate(url(#a))"></g></svg>',
      '"transform" on <g> holds a "("',
    ],
    ["a backslash", '<svg><text font-family="\\75rl(x)">x</text></svg>', "backslash"],
    ["a numeric reference", '<svg><rect fill="u&#114;l(https://example.test/p)"/></svg>', "character reference"],
    ["a named reference", '<svg><rect fill="url&lpar;https://example.test/p&rpar;"/></svg>', "character reference"],
    ["a numeric reference in text", "<p>&#60;script&#62;</p>", "character reference"],
    ["a < in a value", '<svg><rect class="a<b"/></svg>', '"<" or ">"'],
    ["a > in a value", '<svg><rect class="a>b"/></svg>', '"<" or ">"'],
    ["a duplicate attribute", '<svg><rect x="1" X="2"/></svg>', 'attribute "X" on <rect> is given twice'],
    // What the tokenizer cannot read for certain.
    ["an unquoted attribute", "<svg><rect width=10/></svg>", "malformed"],
    ["an attribute with no value", "<svg><rect hidden/></svg>", "malformed"],
    ["an attribute after a slash", "<svg/onload=x>", "malformed"],
    ["a no-break space after =", `<svg class=\u00a0"a' onload='alert(1)' id='b'"></svg>`, "malformed"],
    ["a vertical tab after =", `<svg class=\x0b"a' onload='alert(1)' id='b'"></svg>`, "malformed"],
    ["a no-break space between attributes", '<svg class="a"\u00a0id="b"></svg>', "malformed"],
    ["a tag that never ends", '<svg width="10"', "malformed"],
    ["a comment", "<svg><!-- x --></svg>", "comment"],
    ["a CDATA section", "<svg><![CDATA[x]]></svg>", "CDATA"],
    ["a doctype", "<!doctype html><svg></svg>", "doctype"],
    ["a processing instruction", '<?xml version="1.0"?><svg></svg>', "processing instruction"],
    ["a stray <", "<p>a < b</p>", "well-formed tag"],
    // The tree: balance and nesting.
    ["an unclosed element", "<svg><g></svg>", "end tag </svg> does not close <g>"],
    ["a stray end tag", "<p>x</p></p>", "end tag </p> closes nothing"],
    ["an element left open at the end", "<figure><p>x</p>", "<figure> is never closed"],
    ["a self-closing group", "<svg><g/></svg>", "<g/> may not close itself"],
    ["a closing tag of a refused element", "</script>", "end tag </script> closes nothing"],
    ["a drawing element outside svg", '<rect width="1"/>', "<rect> is allowed only inside <svg>"],
    ["an HTML element inside svg", "<svg><p>x</p></svg>", "<p> is not allowed inside <svg>"],
    ["an svg inside svg", "<svg><svg></svg></svg>", "<svg> is not allowed inside <svg>"],
    ["a block inside a p", "<p><div>x</div></p>", "<div> is not allowed inside <p>"],
    ["an element inside a title", "<svg><title><tspan>x</tspan></title></svg>", "<title> may contain text only"],
    [
      "the title breakout",
      '<title><rect id="</title><script>window.executed=1</script>">',
      "<title> is allowed only inside <svg>",
    ],
    [
      "the title breakout with a p",
      '<title><p class="</title><script>alert(1)</script>">',
      "<title> is allowed only inside <svg>",
    ],
    [
      "the title breakout inside svg and desc",
      '<svg><desc><title><rect id="</title><script>window.executed=1</script>"/></title></desc></svg>',
      "<desc> may contain text only",
    ],
  ])("refuses %s", (_name, html, named) => {
    expect(figureProblems(html).join("\n")).toContain(named);
  });

  it("accepts a realistic figure and writes it back from the tree, exactly", () => {
    expect(figureProblems(FIGURE)).toEqual([]);
    expect(renderFigures(parseFigures(FIGURE).tree)).toBe(FIGURE_OUT);
  });

  it("writes every value in double quotes, escaped: a double quote inside single quotes comes out as &quot;", () => {
    expect(renderFigures(parseFigures(`<svg><text font-family='a"b' class="c&amp;d">x</text></svg>`).tree)).toBe(
      '<svg><text font-family="a&quot;b" class="c&amp;d">x</text></svg>',
    );
  });

  it("writes names in the allowlist's spelling, whatever case the file used", () => {
    expect(renderFigures(parseFigures('<SVG VIEWBOX="0 0 1 1"><Marker REFX="1"></Marker></SVG>').tree)).toBe(
      '<svg viewBox="0 0 1 1"><marker refX="1"></marker></svg>',
    );
  });

  it("refuses to write a tree from a file with problems", () => {
    expect(parseFigures("<svg><script></script></svg>").tree).toBe(null);
  });
});

describe("present: renderPage", () => {
  const plain = () => pageModel(repoWith(), "900");

  it("escapes every value taken from a file", () => {
    const m = plain();
    m.title = "<i>t</i>";
    m.acs[0].text = "<img src=x>";
    m.tasks[0].files = ["<f>"];
    m.risks.rows = [["<r>", "`<c>`"]];
    const html = renderPage(m);
    expect(html.match(/<i>t<\/i>|<img|<f>|<r>|<c>/g)).toBe(null);
    expect(html).toContain("&lt;i&gt;t&lt;/i&gt;");
    expect(html).toContain("<code>&lt;c&gt;</code>");
  });

  it("writes the figures from their tree, and the band right after the header", () => {
    const m = plain();
    m.figures = parseFigures("<svg><rect/></svg>").tree;
    const html = renderPage(m);
    expect(html).toContain('<section id="figures"><h2>Figures</h2>\n<svg><rect/></svg>\n</section>');
    expect(html.indexOf('<section id="band"')).toBeGreaterThan(html.indexOf("</header>"));
    expect(html.indexOf('<section id="band"')).toBeLessThan(html.indexOf('id="criteria"'));
  });

  it("starts with the doctype and then the marker that names the spec", () => {
    expect(renderPage(plain()).startsWith("<!doctype html>\n<!-- factory:present 900 -->\n")).toBe(true);
  });

  it("writes the copy script as the fixed string, only in the band of a spec that is not approved", () => {
    const m = plain();
    expect(renderPage(m).split(COPY_SCRIPT).length).toBe(2);
    m.band = { kind: "approved", by: "owner-one", commit: "abcdef0", url: "https://github.com/o/r/pull/1#issuecomment-1" };
    expect(renderPage(m).includes("<script")).toBe(false);
  });

  it("escapes the approver and links only to a github.com URL", () => {
    const m = plain();
    m.band = { kind: "approved", by: "<b>x</b>", commit: "abcdef0", url: "javascript:alert(1)" };
    const html = renderPage(m);
    expect(html).toContain("@&lt;b&gt;x&lt;/b&gt;");
    expect(html.includes("javascript:")).toBe(false);
  });

  it("links the result band's pull request only when it is a github.com URL", () => {
    const m = plain();
    const report = { spec: "900", tasks: [{ id: "T-001", state: "ready" }], differences: [] };
    m.band = { kind: "result", report: { ...report, pull_url: "https://github.com/o/r/pull/3" } };
    expect(renderPage(m)).toContain('<a href="https://github.com/o/r/pull/3">');
    m.band = { kind: "result", report: { ...report, pull_url: null } };
    expect(renderPage(m)).toContain("No pull request to main yet");
  });

  it("is the same string for the same model", () => {
    expect(renderPage(plain())).toBe(renderPage(plain()));
  });
});

const REPORT = {
  spec: "900",
  tasks: [{ id: "T-001", state: "merged" }],
  differences: [{ kind: "plan-changed", detail: "plan.md changed" }],
  pull_url: "https://github.com/o/r/pull/3",
  extra: { later: "a key the report does not know" },
};

describe("present: the report a result page is rendered from", () => {
  it("accepts a well-formed report, ignoring unknown top-level keys", () => {
    expect(reportProblems(REPORT, "900")).toEqual([]);
    expect(reportProblems({ ...REPORT, pull_url: null, differences: [] }, "900")).toEqual([]);
  });

  // @guard present/report-valid
  it.each([
    ["not an object", [], "the report must be a JSON object"],
    ["a report for another spec", { ...REPORT, spec: "901" }, 'spec must be "900"'],
    ["no tasks list", { ...REPORT, tasks: "T-001" }, "tasks must be a list"],
    ["a task id that is not T-NNN", { ...REPORT, tasks: [{ id: "one", state: "merged" }] }, "tasks[0].id"],
    ["an unknown task state", { ...REPORT, tasks: [{ id: "T-001", state: "done" }] }, "tasks[0].state"],
    ["no differences list", { ...REPORT, differences: null }, "differences must be a list"],
    ["an unknown difference kind", { ...REPORT, differences: [{ kind: "other", detail: "x" }] }, "differences[0].kind"],
    ["a difference with no detail", { ...REPORT, differences: [{ kind: "plan-changed" }] }, "differences[0].detail"],
    ["a pull_url on another host", { ...REPORT, pull_url: "https://example.test/o/r/pull/3" }, "pull_url"],
    ["a pull_url that is missing", { ...REPORT, pull_url: undefined }, "pull_url"],
  ])("refuses %s, naming the field", (_name, report, named) => {
    expect(reportProblems(report, "900").join("\n")).toContain(named);
  });
});

const SIGNAL = {
  kind: "comment",
  id: 1,
  url: "https://github.com/o/r/pull/7#issuecomment-1",
  login: "owner-one",
  type: "User",
  via_app: null,
  body: "approve spec 900",
  created_at: "2026-01-02T10:00:00Z",
  updated_at: "2026-01-02T10:00:00Z",
};
const REVIEW = { ...SIGNAL, kind: "review", id: 2, body: "", state: "APPROVED" };
const PULL = { number: 7, url: "https://github.com/o/r/pull/7", author: "owner-one", comments: [SIGNAL], reviews: [REVIEW] };
const withPull = (o) => ({ pulls: [{ ...PULL, ...o }] });
const withComment = (o) => withPull({ comments: [{ ...SIGNAL, ...o }] });
const omit = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

describe("present: the evidence the approval band reads", () => {
  it("accepts the shape approval evidence writes", () => {
    expect(evidenceProblems({ pulls: [PULL] })).toEqual([]);
    expect(evidenceProblems({ pulls: [] })).toEqual([]);
  });

  // @guard present/evidence-valid
  it.each([
    ["not an object", "x", "the evidence must be a JSON object"],
    ["no pulls list", {}, "pulls must be a list"],
    ["a pull that is not an object", { pulls: [null] }, "pulls[0] must be an object"],
    ["a pull with no url", { pulls: [omit(PULL, "url")] }, "pulls[0].url must be a text"],
    ["a pull with no author", { pulls: [omit(PULL, "author")] }, "pulls[0].author must be a text"],
    ["comments that are not a list", withPull({ comments: {} }), "pulls[0].comments must be a list"],
    ["no reviews list", { pulls: [omit(PULL, "reviews")] }, "pulls[0].reviews must be a list"],
    ["a review that is not an object", withPull({ reviews: [1] }), "pulls[0].reviews[0] must be an object"],
    ["a comment of another kind", withComment({ kind: "review" }), 'pulls[0].comments[0].kind must be "comment"'],
    ["a signal with no id", withPull({ comments: [omit(SIGNAL, "id")] }), "pulls[0].comments[0].id"],
    ["a signal with no url", withPull({ comments: [omit(SIGNAL, "url")] }), "pulls[0].comments[0].url"],
    ["a signal with no login", withPull({ comments: [omit(SIGNAL, "login")] }), "pulls[0].comments[0].login"],
    ["a signal with no type", withPull({ comments: [omit(SIGNAL, "type")] }), "pulls[0].comments[0].type"],
    ["a via_app that is not text or null", withComment({ via_app: 3 }), "pulls[0].comments[0].via_app"],
    ["a signal with no body", withPull({ comments: [omit(SIGNAL, "body")] }), "pulls[0].comments[0].body"],
    ["no created_at", withPull({ comments: [omit(SIGNAL, "created_at")] }), "pulls[0].comments[0].created_at"],
    ["no updated_at", withPull({ comments: [omit(SIGNAL, "updated_at")] }), "pulls[0].comments[0].updated_at"],
    ["a review with no state", withPull({ reviews: [omit(REVIEW, "state")] }), "pulls[0].reviews[0].state"],
  ])("refuses %s, naming the field", (_name, evidence, named) => {
    expect(evidenceProblems(evidence).join("\n")).toContain(named);
  });
});

describe("present: --out is read with care", () => {
  it("refuses, naming the error, when the output path cannot be examined", () => {
    const root = repoWith({ "out/locked/keep.txt": "x\n" });
    chmodSync(path.join(root, "out/locked"), 0o000);
    const r = cli(root, ["present", "900", "--out", "out/locked/page.html"]);
    chmodSync(path.join(root, "out/locked"), 0o755);
    expect(r.code).toBe(1);
    expect(r.out).toContain("present: FAIL");
    expect(r.out).toContain("out/locked/page.html cannot be examined (EACCES)");
  });
});

describe("present: the commit of the approval record", () => {
  // @guard present/evidence-valid
  it("refuses a matching record whose commit is not a hex commit, naming the field, and writes nothing", () => {
    const root = repoWith({ "factory/owners.json": { owners: ["owner-one"] } });
    const hash = pageModel(root, "900").hash;
    const record = { v: 1, spec: "900", hash, by: "owner-one", source: "comment", source_id: 1, commit: 1234567 };
    const recorder = {
      ...SIGNAL,
      id: 9,
      url: "https://github.com/o/r/pull/7#issuecomment-9",
      login: "github-actions[bot]",
      type: "Bot",
      via_app: "github-actions",
      body: `Recorded.\n<!-- factory:spec-approval ${JSON.stringify(record)} -->`,
    };
    write(root, { ".factory/evidence.json": withPull({ comments: [SIGNAL, recorder], reviews: [] }) });
    const r = cli(root, ["present", "900", "--evidence", ".factory/evidence.json", "--out", "out/page.html"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("pulls[0]: the approval record's commit must be a hex commit of 7 to 40 characters");
    expect(exists(root, "out/page.html")).toBe(false);
  });
});

describe("present: an option given twice", () => {
  it("refuses --result given twice as a usage error, writing nothing", () => {
    const root = repoWith();
    const r = cli(root, ["present", "900", "--result", "--result", "--report", "r.json", "--out", "out/page.html"]);
    expect([r.code, r.out.split("\n")[0]]).toEqual([2, "present: --result is given twice"]);
    expect(exists(root, "out/page.html")).toBe(false);
  });

  it("refuses a valued option given twice as a usage error", () => {
    const r = cli(repoWith(), ["present", "900", "--out", "out/a.html", "--out", "out/b.html"]);
    expect([r.code, r.out.split("\n")[0]]).toEqual([2, "present: --out is given twice"]);
  });
});

describe("present: the approval band's commit is the one approvalFromEvidence answers", () => {
  it("shows the commit of the newest plan-covering record, not the first matching record's", () => {
    const root = repoWith({ "factory/owners.json": { owners: ["owner-one"] } });
    const hash = pageModel(root, "900").hash;
    const plan = `sha256:${"a".repeat(64)}`;
    const recorder = (id, at, rec) => ({
      ...SIGNAL,
      id,
      url: `https://github.com/o/r/pull/7#issuecomment-${id}`,
      login: "github-actions[bot]",
      type: "Bot",
      via_app: "github-actions",
      created_at: at,
      updated_at: at,
      body: `Recorded.\n<!-- factory:spec-approval ${JSON.stringify({ v: 1, spec: "900", hash, by: "owner-one", source: "comment", source_id: 1, ...rec })} -->`,
    });
    write(root, {
      ".factory/evidence.json": withPull({
        comments: [
          SIGNAL,
          recorder(8, "2026-01-02T10:00:00Z", { commit: "1111111111111111111111111111111111111111" }),
          recorder(9, "2026-01-03T10:00:00Z", { commit: "2222222222222222222222222222222222222222", plan_hash: plan }),
        ],
        reviews: [],
      }),
    });
    const r = cli(root, ["present", "900", "--evidence", ".factory/evidence.json", "--out", "out/page.html"]);
    expect(r.code).toBe(0);
    const html = read(root, "out/page.html");
    expect([html.includes("<code>2222222</code>"), html.includes("1111111")]).toEqual([true, false]);
  });
});

const STOP = { reason: "ci-red", task: "T-002", detail: "CI is red after two fixes", at: "2026-12-20T10:00:00.000Z" };
const RESULT = { spec: "900", tasks: [{ id: "T-001", state: "merged" }], differences: [], pull_url: null };

describe("present: a stop on the result page", () => {
  it("lists the stop reasons: the owner's, and the four of stops recorded before spec 094", () => {
    expect(STOP_REASONS).toEqual(["review-limit", "ci-red", "file-outside-task", "spec-change", "owner-asked"]);
  });

  it("accepts a report with no stop, a null stop, or a well-formed one", () => {
    expect([reportProblems(RESULT, "900"), reportProblems({ ...RESULT, stop: null }, "900")]).toEqual([[], []]);
    expect(reportProblems({ ...RESULT, stop: STOP }, "900")).toEqual([]);
  });

  it.each([
    ["a stop that is not an object", "stop", "stop must be null or an object { reason, task, detail, at }"],
    [
      "an unknown reason",
      { ...STOP, reason: "tired" },
      "stop.reason must be one of review-limit, ci-red, file-outside-task, spec-change, owner-asked",
    ],
    ["a task that is not T-NNN", { ...STOP, task: "2" }, "stop.task must be T-NNN"],
    ["an empty detail", { ...STOP, detail: "" }, "stop.detail must be a non-empty text"],
    ["a time that is not ISO", { ...STOP, at: "yesterday" }, "stop.at must be an ISO time"],
  ])("refuses %s, naming the field", (_name, stop, named) => {
    expect(reportProblems({ ...RESULT, stop }, "900")).toEqual([named]);
  });

  it("checks a stop on its own with stopProblems", () => {
    expect([stopProblems(STOP), stopProblems({ ...STOP, reason: "x" }).length]).toEqual([[], 1]);
  });

  // @guard present/stop-first
  it("shows the stop first in the result band, before the task states, and does not say built as planned", () => {
    const html = renderPage({ ...pageModel(repoWith(), "900"), band: { kind: "result", report: { ...RESULT, stop: STOP } } });
    const band = html.slice(html.indexOf('<section id="band"'), html.indexOf("</section>", html.indexOf('<section id="band"')));
    const stopAt = band.indexOf('<div class="stop">');
    expect([stopAt > 0, stopAt < band.indexOf('<ul class="states">')]).toEqual([true, true]);
    expect(band.slice(0, stopAt).replace(/\s+/g, " ")).toBe('<section id="band" class="band result stopped"><h2>Result</h2> ');
    expect(band).toContain("<b>ci-red</b> at <b>T-002</b>: CI is red after two fixes");
    expect(band.includes("built as planned")).toBe(false);
  });
});
