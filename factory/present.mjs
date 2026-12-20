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

const URL_ATTR =
  /(?:^|[\s"'/])(xlink:href|href|src|srcset|action|formaction|poster|background|data)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const CSS_URL = /url\(\s*("([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;
const REFUSED = [
  [/<script/i, "<script"],
  [/\bon[a-z]+\s*=/i, "an on…= event attribute"],
  [/<iframe/i, "<iframe"],
  [/<object/i, "<object"],
  [/<embed/i, "<embed"],
  [/<link/i, "<link"],
  [/<meta/i, "<meta"],
  [/<base/i, "<base"],
  [/@import/i, "@import"],
  [/image-set\(/i, "image-set( (its candidates are URLs)"],
  [/javascript:/i, "javascript:"],
  [/attributeName\s*=\s*["']?\s*(xlink:)?href/i, "an element that animates an href"],
  [/\\/, "a backslash (a CSS escape can spell url( or @import)"],
  [
    /&(?!(?:amp|lt|gt|quot|apos|nbsp);)/i,
    "a character reference other than &amp; &lt; &gt; &quot; &apos; &nbsp; (a reference can spell a URL or a script)",
  ],
];

/**
 * What makes a figures file unsafe to insert as it is: scripts, event attributes, embedding, and any URL but a #fragment.
 * The checks read the raw text, so anything that decodes into new text (CSS escapes, character references other than the
 * five markup ones and &nbsp;) is refused outright: what is checked is what the browser parses.
 */
export function figureProblems(html) {
  const problems = REFUSED.filter(([re]) => re.test(html)).map(([, what]) => `holds ${what}`);
  for (const m of html.matchAll(URL_ATTR)) {
    const value = (m[3] ?? m[4] ?? m[5] ?? "").trim();
    if (!value.startsWith("#")) problems.push(`holds ${m[1].toLowerCase()} "${value}", which is not a #fragment`);
    if (m[1].toLowerCase() !== "srcset") continue;
    // Each srcset candidate is a URL and an optional descriptor, separated by commas: every URL must be a #fragment.
    for (const candidate of value.split(",").map((c) => c.trim().split(/\s+/)[0]))
      if (candidate && !candidate.startsWith("#"))
        problems.push(`holds srcset candidate "${candidate}", which is not a #fragment`);
  }
  for (const m of html.matchAll(CSS_URL)) {
    const value = (m[2] ?? m[3] ?? m[4] ?? "").trim();
    if (!value.startsWith("#")) problems.push(`holds url("${value}"), which is not a #fragment`);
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
  if (unknown.length || unplaced.length)
    throw new FactoryError(
      `spec ${nnn}'s page cannot place every criterion: ${[...unknown, ...unplaced].join("; ")}`,
      `Make ${tasksRel} name only criteria in ${spec.specRel}, and every one of them at least once.`,
    );

  const figuresRel = `${spec.dir}/figures.html`;
  const figures = readText(root, figuresRel);
  if (figures !== null) {
    const problems = figureProblems(figures);
    if (problems.length)
      throw new FactoryError(
        `${figuresRel} is not safe to put in the page: it ${problems.join("; ")}`,
        "Figures are inline SVG and HTML only: no script, no event attributes, no embedding, and no URL but a #fragment.",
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
