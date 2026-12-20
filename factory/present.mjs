// `factory present NNN [--out <file>]`: render a spec's plan page, one self-contained HTML file, from the spec's own files
// (spec.md, acceptance.feature, plan.md's Risks and Test strategy tables, tasks.yaml and the optional figures.html).
// Zero dependencies beyond the factory's loaders, like atlas-build.mjs. No script, no request to another host. Every value
// taken from a file passes through esc(); the figures file is the only thing inserted as it is, after figureProblems().
// Publishing the page is the agent's act, not this command's.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FactoryError, readText } from "./lib/repo.mjs";
import { loadSpec, loadTasks, normalizeId, sections } from "./lib/spec.mjs";

export const RULES = ["page-complete", "figures-safe"];

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** A Markdown cell: escaped first, then `code` spans. The escaped text holds no markup, so the spans add the only tags. */
const inline = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");

/** The first Markdown table in `text` as { header, rows }, or null when there is no table with at least one row. */
export function markdownTable(text) {
  const lines = String(text ?? "").split("\n");
  const start = lines.findIndex((l) => l.trim().startsWith("|"));
  if (start < 0) return null;
  const block = [];
  for (let i = start; i < lines.length && lines[i].trim().startsWith("|"); i++) block.push(lines[i].trim());
  const cells = (line) =>
    line
      .replace(/^\|/, "")
      .replace(/(?<!\\)\|$/, "")
      .split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, "|"));
  if (block.length < 3 || !/^\|?[\s:|-]+$/.test(block[1])) return null;
  return { header: cells(block[0]), rows: block.slice(2).map(cells) };
}

/** Elements a figure may use: inline SVG shapes and text, and a few HTML elements to frame them. Nothing else. */
const ELEMENTS = new Set(
  "svg g defs marker path rect circle ellipse line polyline polygon text tspan title desc figure figcaption div p span code b i em strong br".split(
    " ",
  ),
);
/** Attributes a figure may use: presentation and geometry only. No style, no URL attribute, no event handler. */
const ATTRIBUTES = new Map(
  [
    "class id role aria-label aria-hidden viewBox xmlns width height x y x1 y1 x2 y2 cx cy r rx ry d points dx dy",
    "transform fill stroke stroke-width stroke-dasharray stroke-linecap stroke-linejoin opacity fill-opacity",
    "stroke-opacity font-size font-weight font-family text-anchor dominant-baseline marker-start marker-mid marker-end",
    "markerWidth markerHeight refX refY orient markerUnits preserveAspectRatio",
  ]
    .join(" ")
    .split(" ")
    .map((a) => [a.toLowerCase(), a]),
);
const SVG_NS = "http://www.w3.org/2000/svg";
const NAME = /[A-Za-z][A-Za-z0-9-]*/y;
const ATTR = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const SPACE = /\s*/y;

/** Match `re` (sticky) at `i` in `s`: the match, or null. */
const at = (re, s, i) => {
  re.lastIndex = i;
  return re.exec(s);
};

/** The problems with one attribute value, beyond its name: a namespace, a url( that is not url(#id), decoding tricks. */
function valueProblems(attr, value, where) {
  const problems = [];
  if (attr === "xmlns" && value !== SVG_NS) problems.push(`attribute "xmlns" on ${where} must be ${SVG_NS}`);
  if (/url\(/i.test(value) && !/^url\(#[A-Za-z_][\w.-]*\)$/.test(value.trim()))
    problems.push(`attribute "${attr}" on ${where} holds a url( that is not exactly url(#id)`);
  if (value.includes("\\")) problems.push(`attribute "${attr}" on ${where} holds a backslash`);
  if (/&(?!(?:amp|lt|gt|quot|apos);)/i.test(value))
    problems.push(`attribute "${attr}" on ${where} holds a character reference that could spell new text`);
  return problems;
}

/**
 * What makes a figures file unsafe to insert as it is. A small tokenizer reads it as text, tags and their quoted
 * attributes, in order, and allows only the elements and attributes above. Anything it cannot read for certain (a
 * comment, CDATA, a doctype, a processing instruction, an unquoted or malformed attribute, a `<` that starts no tag) is
 * refused, and reading stops there, so what is checked is what a browser parses.
 */
export function figureProblems(html) {
  const s = String(html);
  const problems = [];
  let i = 0;
  while ((i = s.indexOf("<", i)) >= 0) {
    if (s.startsWith("<!--", i)) return [...problems, `holds a comment at offset ${i}`];
    if (/^<!\[CDATA\[/i.test(s.slice(i, i + 9))) return [...problems, `holds a CDATA section at offset ${i}`];
    if (s.startsWith("<!", i)) return [...problems, `holds a doctype or declaration at offset ${i}`];
    if (s.startsWith("<?", i)) return [...problems, `holds a processing instruction at offset ${i}`];
    const closing = s[i + 1] === "/";
    const name = at(NAME, s, i + (closing ? 2 : 1));
    if (!name) return [...problems, `holds a "<" that does not start a well-formed tag at offset ${i}`];
    const where = `<${closing ? "/" : ""}${name[0]}>`;
    if (!ELEMENTS.has(name[0].toLowerCase())) problems.push(`holds element ${where}, which is not allowed`);
    let j = NAME.lastIndex;
    for (;;) {
      j = at(SPACE, s, j) ? SPACE.lastIndex : j;
      if (s.startsWith("/>", j) && !closing) {
        j += 2;
        break;
      }
      if (s[j] === ">") {
        j += 1;
        break;
      }
      const attr = closing ? null : at(ATTR, s, j);
      if (!attr || (j > 0 && !/\s/.test(s[j - 1])))
        return [...problems, `holds a malformed or unquoted attribute in ${where} at offset ${j}`];
      j = ATTR.lastIndex;
      const attrName = attr[1];
      const value = attr[2] ?? attr[3];
      if (/^on/i.test(attrName)) problems.push(`holds attribute "${attrName}" on ${where}: event handlers are not allowed`);
      else if (!ATTRIBUTES.has(attrName.toLowerCase()))
        problems.push(`holds attribute "${attrName}" on ${where}, which is not allowed`);
      else problems.push(...valueProblems(attrName, value, where).map((p) => `holds ${p}`));
    }
    i = j;
  }
  return problems;
}

/** Every fact the page shows, from the spec's files only. Throws FactoryError (nothing written) when the page cannot be made. */
export function pageModel(root, id) {
  const nnn = normalizeId(id);
  const spec = loadSpec(root, nnn);
  const planRel = `${spec.dir}/plan.md`;
  const plan = readText(root, planRel);
  if (plan === null)
    throw new FactoryError(`spec ${nnn} has no plan: ${planRel} is missing`, `Plan the spec first: /plan-spec ${nnn}.`);
  const tasksRel = `${spec.dir}/tasks.yaml`;
  if (readText(root, tasksRel) === null)
    throw new FactoryError(`spec ${nnn} has no tasks: ${tasksRel} is missing`, `Plan the spec first: /plan-spec ${nnn}.`);
  const { tasks: raw, problems: taskProblems } = loadTasks(root, spec.dir);
  if (!Array.isArray(raw) || raw.length === 0)
    throw new FactoryError(
      `spec ${nnn} has no tasks: ${tasksRel} lists none`,
      `List the tasks in ${tasksRel} (/plan-spec ${nnn}).`,
    );
  const problems = [...spec.problems, ...taskProblems];
  if (problems.length)
    throw new FactoryError(
      `spec ${nnn}'s files do not match their schemas: ${problems.join("; ")}`,
      `Fix ${spec.specRel} and ${tasksRel} (npm run factory -- compile ${nnn} --draft names the same problems).`,
    );

  const planSections = sections(plan.replace(/\r\n/g, "\n"));
  const risks = markdownTable(planSections.Risks);
  if (!risks)
    throw new FactoryError(
      `${planRel} has no '## Risks' table`,
      `Add a '## Risks' section to ${planRel} with a Markdown table of at least one row (risk, what the plan does about it).`,
    );
  const testStrategy = markdownTable(planSections["Test strategy"]);

  const tasks = raw.map((t) => ({
    id: String(t?.id ?? ""),
    title: String(t?.title ?? ""),
    acs: (Array.isArray(t?.acs) ? t.acs : []).map(String),
    files: (Array.isArray(t?.files) ? t.files : []).map(String),
    depends_on: (Array.isArray(t?.depends_on) ? t.depends_on : []).map(String),
  }));
  const known = new Set(spec.acs.map((a) => a.id));
  const named = new Set(tasks.flatMap((t) => t.acs));
  const unknown = tasks.flatMap((t) =>
    t.acs.filter((a) => !known.has(a)).map((a) => `${t.id || "a task"} names ${a}, which the spec does not have`),
  );
  const unplaced = spec.acs.filter((a) => !named.has(a.id)).map((a) => `${a.id} is named by no task`);
  const ids = new Set(tasks.map((t) => t.id));
  const dangling = tasks.flatMap((t) =>
    t.depends_on.filter((d) => !ids.has(d)).map((d) => `${t.id} depends on ${d}, which tasks.yaml does not have`),
  );
  if (unknown.length || unplaced.length || dangling.length)
    throw new FactoryError(
      `spec ${nnn}'s page cannot place every criterion and task: ${[...unknown, ...unplaced, ...dangling].join("; ")}`,
      `Make ${tasksRel} name only criteria in ${spec.specRel}, every one of them at least once, and depend only on its own tasks.`,
    );

  const figuresRel = `${spec.dir}/figures.html`;
  const figures = readText(root, figuresRel);
  if (figures !== null) {
    const problems = figureProblems(figures);
    if (problems.length)
      throw new FactoryError(
        `${figuresRel} is not safe to put in the page: it ${problems.join("; ")}`,
        "Figures are inline SVG with a few HTML frames: only the elements and attributes factory/present.mjs allows, quoted, and no URL but url(#id).",
      );
  }

  return {
    id: nnn,
    dir: spec.dir,
    title: String(spec.frontmatter.title ?? ""),
    acs: spec.acs.map((a) => ({
      id: a.id,
      text: a.text,
      scenarios: spec.feature.scenarios.filter((s) => s.acs.includes(a.id)).map((s) => s.name),
    })),
    tasks,
    risks,
    testStrategy,
    figures,
  };
}

const table = (t) =>
  `<div class="w"><table><thead><tr>${t.header.map((h) => `<th>${inline(h)}</th>`).join("")}</tr></thead><tbody>\n${t.rows
    .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
    .join("\n")}\n</tbody></table></div>`;

/**
 * The band under the header: the approval band before the build, the result band after it. Spec 091 T-002 fills this in;
 * until then the place is marked and empty.
 */
function band() {
  return "<!-- band -->";
}

/** One self-contained HTML page for the model. Deterministic: the same model gives the same string. */
export function renderPage(model) {
  const acs = model.acs
    .map(
      (a) =>
        `<li id="${esc(a.id)}"><b>${esc(a.id)}</b> ${inline(a.text)}${
          a.scenarios.length ? `<ul class="sc">${a.scenarios.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""
        }</li>`,
    )
    .join("\n");
  const tasks = model.tasks
    .map(
      (t) =>
        `<section class="task" id="${esc(t.id)}"><h3><b>${esc(t.id)}</b> ${inline(t.title)}</h3>
<p>Criteria: ${t.acs.map((a) => `<a href="#${esc(a)}">${esc(a)}</a>`).join(", ")}${
          t.depends_on.length ? ` · after ${t.depends_on.map((d) => `<a href="#${esc(d)}">${esc(d)}</a>`).join(", ")}` : ""
        }</p>
<ul class="files">${t.files.map((f) => `<li><code>${esc(f)}</code></li>`).join("")}</ul></section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spec ${esc(model.id)}: ${esc(model.title)}</title>
<style>
:root{--bg:#fff;--fg:#1a1a1a;--muted:#666;--line:#ddd;--box:#f6f6f6}
@media (prefers-color-scheme: dark){:root{--bg:#141414;--fg:#eee;--muted:#aaa;--line:#333;--box:#1e1e1e}}
body{margin:0 auto;max-width:960px;padding:16px;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
header p,.sc,.files{color:var(--muted)}h1{font-size:22px;margin:0 0 4px}h2{font-size:18px;margin:24px 0 8px}h3{font-size:16px;margin:0 0 4px}
.task{border:1px solid var(--line);border-radius:6px;padding:10px 12px;margin:0 0 10px;background:var(--box)}
.files{margin:4px 0 0;padding-left:20px;font-size:13px}.sc{font-size:13px}
.w{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
code{font-size:13px}a{color:inherit}figure{margin:0}svg{max-width:100%;height:auto}
</style></head><body>
<header><h1>Spec ${esc(model.id)}: ${esc(model.title)}</h1>
<p>Rendered from <code>${esc(model.dir)}</code>: ${model.acs.length} criteria, ${model.tasks.length} task(s).</p></header>
${band(model)}
<section id="criteria"><h2>Acceptance criteria</h2><ul>
${acs}
</ul></section>
<section id="tasks"><h2>Tasks</h2>
${tasks}
</section>
<section id="risks"><h2>Risks</h2>
${table(model.risks)}
</section>
${model.testStrategy ? `<section id="test-strategy"><h2>Test strategy</h2>\n${table(model.testStrategy)}\n</section>\n` : ""}${
    model.figures !== null ? `<section id="figures"><h2>Figures</h2>\n${model.figures}\n</section>\n` : ""
  }</body></html>
`;
}

export function runPresent(root, args, out) {
  const id = args.find((a, j) => !a.startsWith("--") && args[j - 1] !== "--out");
  if (!id) throw new FactoryError("present needs a spec number", "Run: npm run factory -- present NNN [--out <file>]");
  const i = args.indexOf("--out");
  if (i >= 0 && !args[i + 1]) throw new FactoryError("--out needs a file", "Run: npm run factory -- present NNN --out <file>");
  const model = pageModel(root, id);
  const html = renderPage(model);
  const outFile = path.resolve(root, i >= 0 ? args[i + 1] : `.factory/pages/${model.id}/index.html`);
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, html);
  out.log(`present: wrote ${path.relative(root, outFile)}`);
  return 0;
}
