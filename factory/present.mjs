// `factory present NNN [--out <file>]`: render a spec's plan page, one self-contained HTML file, from the spec's own files
// (spec.md, acceptance.feature, plan.md's Risks and Test strategy tables, tasks.yaml and the optional figures.html).
// Zero dependencies beyond the factory's loaders, like atlas-build.mjs. No script, no request to another host. Every value
// taken from a file passes through esc(); the figures file is parsed into a tree of allowed elements and written back from
// the tree, never inserted as it is.
// Publishing the page is the agent's act, not this command's.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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

/** HTML elements a figure may use to frame its drawings: only outside any <svg>. */
const HTML_ELEMENTS = ["figure", "figcaption", "div", "p", "span", "code", "b", "i", "em", "strong", "br"];
/** Drawing elements: only inside an <svg>. */
const DRAWING_ELEMENTS = [
  "g",
  "defs",
  "marker",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "title",
  "desc",
];
/** Elements that may close themselves with `/>`; `br` is void and needs no end tag at all. */
const SELF_CLOSING = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "br"]);
/** Elements that may hold text only. */
const TEXT_ONLY = new Set(["title", "desc"]);
/** Elements that end an open <p> in a browser's parser, so they may not sit inside one. */
const CLOSES_P = new Set(["div", "figure", "figcaption", "p"]);
const ELEMENTS = new Map(["svg", ...HTML_ELEMENTS, ...DRAWING_ELEMENTS].map((e) => [e, e]));
/** Attributes a figure may use, in their canonical spelling: presentation and geometry only. */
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
/** HTML whitespace (tab, LF, FF, CR, space), never `\s`: a browser treats nothing else as a separator. */
const WS = /[\t\n\f\r ]*/y;
const NAME = /[A-Za-z][A-Za-z0-9-]*/y;
const ATTR_NAME = /[^\t\n\f\r "'<>/=]+/y;
/** The five references a figure may use; anything else could decode into text the checks did not see. */
const BASIC_REFS = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
const OTHER_REF = /&(?!(?:amp|lt|gt|quot|apos);)/;
const decode = (s) => s.replace(/&(?:amp|lt|gt|quot|apos);/g, (r) => BASIC_REFS[r]);
const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
const TRANSFORM = new RegExp(
  String.raw`^[\t\n\f\r ]*(?:(?:translate|rotate|scale|matrix|skewX|skewY)[\t\n\f\r ]*\([\t\n\f\r ]*${NUM}(?:(?:[\t\n\f\r ]*,[\t\n\f\r ]*|[\t\n\f\r ]+)${NUM})*[\t\n\f\r ]*\)[\t\n\f\r ,]*)+$`,
);
const FRAGMENT_URL = /^url\(#[A-Za-z_][\w.-]*\)$/;

/** Match the sticky `re` at `i` in `s`: the match, or null. */
const at = (re, s, i) => {
  re.lastIndex = i;
  return re.exec(s);
};

/** The problems with one attribute value. */
function valueProblems(canonical, written, value, where) {
  const problems = [];
  const a = `attribute "${written}" on ${where}`;
  if (canonical === "xmlns" && value !== SVG_NS) problems.push(`${a} must be ${SVG_NS}`);
  if (/[<>]/.test(value)) problems.push(`${a} holds a "<" or ">" (write &lt; or &gt;)`);
  if (value.includes("\\")) problems.push(`${a} holds a backslash`);
  if (OTHER_REF.test(value)) problems.push(`${a} holds a character reference other than &amp; &lt; &gt; &quot; &apos;`);
  const decoded = decode(value);
  if (decoded.includes("(") && !(canonical === "transform" ? TRANSFORM.test(decoded) : FRAGMENT_URL.test(decoded)))
    problems.push(`${a} holds a "(" that is neither exactly url(#id) nor a list of numeric transforms`);
  return problems;
}

/**
 * Parse a figures file into a tree of allowed elements, attributes and text. A small tokenizer reads text, tags and their
 * quoted attributes in order, separated by HTML whitespace only; anything it cannot read for certain (a comment, CDATA, a
 * doctype, a processing instruction, an unquoted or malformed attribute, a `<` that starts no tag) is refused and reading
 * stops there. Every start tag must be closed by its own end tag, and elements nest as a browser would keep them.
 * Returns { tree, problems }: tree is null when there is any problem.
 */
export function parseFigures(html) {
  const s = String(html);
  const problems = [];
  const root = { name: null, children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const inSvg = () => stack.some((n) => n.name === "svg");
  const fail = (p) => ({ tree: null, problems: [...problems, p] });
  let i = 0;
  while (i < s.length) {
    if (s[i] !== "<") {
      const end = s.indexOf("<", i) < 0 ? s.length : s.indexOf("<", i);
      const text = s.slice(i, end);
      if (OTHER_REF.test(text))
        problems.push(`text at offset ${i} holds a character reference other than &amp; &lt; &gt; &quot; &apos;`);
      top().children.push({ text: decode(text) });
      i = end;
      continue;
    }
    if (s.startsWith("<!--", i)) return fail(`a comment at offset ${i}`);
    if (s.slice(i, i + 9).toUpperCase() === "<![CDATA[") return fail(`a CDATA section at offset ${i}`);
    if (s.startsWith("<!", i)) return fail(`a doctype or declaration at offset ${i}`);
    if (s.startsWith("<?", i)) return fail(`a processing instruction at offset ${i}`);
    const closing = s[i + 1] === "/";
    const name = at(NAME, s, i + (closing ? 2 : 1));
    if (!name) return fail(`a "<" that does not start a well-formed tag at offset ${i}`);
    const written = name[0];
    const canonical = ELEMENTS.get(written.toLowerCase());
    let j = NAME.lastIndex;

    if (closing) {
      j = at(WS, s, j) ? WS.lastIndex : j;
      if (s[j] !== ">") return fail(`a malformed end tag </${written}> at offset ${i}`);
      const open = stack.findIndex((n, k) => k > 0 && n.name === canonical);
      if (!canonical || open < 0) return fail(`end tag </${written}> closes nothing (offset ${i})`);
      if (top().name !== canonical) return fail(`end tag </${written}> does not close <${top().name}> (offset ${i})`);
      stack.pop();
      i = j + 1;
      continue;
    }

    const where = `<${written}>`;
    if (!canonical) problems.push(`element ${where} is not allowed`);
    else if (canonical === "svg" && inSvg()) problems.push(`element <svg> is not allowed inside <svg>`);
    else if (HTML_ELEMENTS.includes(canonical) && inSvg()) problems.push(`element ${where} is not allowed inside <svg>`);
    else if (DRAWING_ELEMENTS.includes(canonical) && !inSvg()) problems.push(`element ${where} is allowed only inside <svg>`);
    if (TEXT_ONLY.has(top().name)) problems.push(`element <${top().name}> may contain text only, not ${where}`);
    if (CLOSES_P.has(canonical) && stack.some((n) => n.name === "p")) problems.push(`element ${where} is not allowed inside <p>`);

    const node = { name: canonical ?? written.toLowerCase(), attrs: [], children: [], selfClosed: false };
    const seen = new Set();
    for (;;) {
      const before = j;
      j = at(WS, s, j) ? WS.lastIndex : j;
      if (s.startsWith("/>", j)) {
        if (!SELF_CLOSING.has(node.name)) problems.push(`element <${written}/> may not close itself`);
        node.selfClosed = true;
        j += 2;
        break;
      }
      if (s[j] === ">") {
        j += 1;
        break;
      }
      const attr = j > before ? at(ATTR_NAME, s, j) : null;
      if (!attr) return fail(`a malformed or unquoted attribute in ${where} at offset ${j}`);
      j = at(WS, s, ATTR_NAME.lastIndex) ? WS.lastIndex : ATTR_NAME.lastIndex;
      if (s[j] !== "=") return fail(`a malformed or unquoted attribute in ${where} at offset ${j}`);
      j = at(WS, s, j + 1) ? WS.lastIndex : j + 1;
      const quote = s[j];
      const close = quote === '"' || quote === "'" ? s.indexOf(quote, j + 1) : -1;
      if (close < 0) return fail(`a malformed or unquoted attribute in ${where} at offset ${j}`);
      const value = s.slice(j + 1, close);
      j = close + 1;
      const attrWritten = attr[0];
      const attrCanonical = ATTRIBUTES.get(attrWritten.toLowerCase());
      if (seen.has(attrWritten.toLowerCase())) problems.push(`attribute "${attrWritten}" on ${where} is given twice`);
      seen.add(attrWritten.toLowerCase());
      if (/^on/i.test(attrWritten)) problems.push(`attribute "${attrWritten}" on ${where}: event handlers are not allowed`);
      else if (!attrCanonical) problems.push(`attribute "${attrWritten}" on ${where} is not allowed`);
      else {
        problems.push(...valueProblems(attrCanonical.toLowerCase(), attrWritten, value, where));
        node.attrs.push([attrCanonical, decode(value)]);
      }
    }
    top().children.push(node);
    if (!node.selfClosed && node.name !== "br") stack.push(node);
    i = j;
  }
  if (stack.length > 1) problems.push(`element <${top().name}> is never closed`);
  return problems.length ? { tree: null, problems } : { tree: root.children, problems };
}

/** What makes a figures file unsafe to put in the page: the problems parseFigures finds, each naming what and where. */
export function figureProblems(html) {
  return parseFigures(html).problems;
}

/** Write a parsed figures tree as HTML: names in their canonical spelling, values double-quoted and escaped, text escaped. */
export function renderFigures(tree) {
  const node = (n) => {
    if ("text" in n) return esc(n.text);
    const attrs = n.attrs.map(([a, v]) => ` ${a}="${esc(v)}"`).join("");
    if (n.name === "br") return `<br${attrs}>`;
    if (n.selfClosed) return `<${n.name}${attrs}/>`;
    return `<${n.name}${attrs}>${n.children.map(node).join("")}</${n.name}>`;
  };
  return tree.map(node).join("");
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
  const figuresText = readText(root, figuresRel);
  let figures = null;
  if (figuresText !== null) {
    const parsed = parseFigures(figuresText);
    figures = parsed.tree;
    if (parsed.problems.length)
      throw new FactoryError(
        `${figuresRel} is not safe to put in the page: ${parsed.problems.join("; ")}`,
        "Figures are inline SVG framed by a few HTML elements: only the elements and attributes factory/present.mjs allows, values quoted, no URL but url(#id).",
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
    model.figures !== null ? `<section id="figures"><h2>Figures</h2>\n${renderFigures(model.figures)}\n</section>\n` : ""
  }</body></html>
`;
}

const USAGE = "usage: npm run factory -- present NNN [--out <file>]";

/** The arguments as { id, out }, or { usage } naming what is wrong with them. */
function presentArgs(root, args) {
  const ids = [];
  let out;
  for (let k = 0; k < args.length; k++) {
    if (args[k] === "--out") {
      if (args[k + 1] === undefined || args[k + 1].startsWith("-")) return { usage: "--out needs a file" };
      out = args[++k];
    } else if (args[k].startsWith("-")) return { usage: `unknown argument '${args[k]}'` };
    else ids.push(args[k]);
  }
  if (ids.length !== 1) return { usage: "give one spec number" };
  const outFile = path.resolve(root, out ?? `.factory/pages/${ids[0].padStart(3, "0")}/index.html`);
  const rel = path.relative(root, outFile);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel))
    return { usage: `--out must name a file inside the repository (got ${out})` };
  const first = rel.split(path.sep)[0];
  if (first === "specs" || first === ".git") return { usage: `--out must name a file outside specs/ and .git/ (got ${out})` };
  return { id: ids[0], outFile };
}

export function runPresent(root, args, out) {
  const a = presentArgs(root, args);
  if (a.usage) {
    out.err(`present: ${a.usage}\n${USAGE}`);
    return 2;
  }
  let html;
  try {
    html = renderPage(pageModel(root, a.id));
  } catch (e) {
    // A refusal writes nothing, and leaves no page from an earlier run that would show what can no longer be shown.
    rmSync(a.outFile, { force: true });
    throw e;
  }
  mkdirSync(path.dirname(a.outFile), { recursive: true });
  writeFileSync(a.outFile, html);
  out.log(`present: wrote ${path.relative(root, a.outFile)}`);
  return 0;
}
