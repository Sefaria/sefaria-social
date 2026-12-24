// `factory present NNN [--out <file>] [--evidence <file>] [--pull-url <url>] | [--result --report <file>]`: render a spec's
// plan page, one self-contained HTML file, from the spec's own files (spec.md, acceptance.feature, plan.md's Risks and Test
// strategy tables, tasks.yaml and the optional figures.html). Zero dependencies beyond the factory's loaders, like
// atlas-build.mjs. No request to another host. Every value taken from a file passes through esc(); the figures file is parsed
// into a tree of allowed elements and written back from the tree, never inserted as it is.
// The band under the header is chosen by the command's inputs, never by the page: the approval band (from --evidence, the
// JSON `approval check` reads) or the result band (from --report). The only script the page may hold is COPY_SCRIPT, a fixed
// string, in the band of a spec that is not approved.
// Publishing the page is the agent's act, not this command's.
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { OWNERS_FILE, loadOwners } from "./approval.mjs";
import { approvalOf } from "./since-approval.mjs";
import { FactoryError, readJson, readText } from "./lib/repo.mjs";
import { loadSpec, loadTasks, normalizeId, sections } from "./lib/spec.mjs";

export const RULES = ["page-complete", "figures-safe", "report-valid", "evidence-valid", "stop-first"];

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
    hash: spec.sha,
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

/** A GitHub pull request URL, the only kind --pull-url and a report's pull_url may be. */
export const PULL_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/;
/** A github.com URL that may be written into an href: no whitespace, quote, angle bracket or backslash. */
const GITHUB_URL = /^https:\/\/github\.com\/[^\s"'<>\\`]*$/;
/** A link to a github.com URL, or nothing when the URL is anything else. */
const link = (url, text) => (typeof url === "string" && GITHUB_URL.test(url) ? `<a href="${esc(url)}">${text}</a>` : "");

/**
 * The only script a page may hold: the copy button of the approval band. A fixed string; no value from any file is ever
 * written into it. It reads the text to copy from the button's data-copy attribute.
 */
export const COPY_SCRIPT =
  '<script>document.querySelectorAll("button[data-copy]").forEach(function(b){b.addEventListener("click",function(){navigator.clipboard.writeText(b.getAttribute("data-copy")).then(function(){b.textContent="Copied"})})})</script>';

export const TASK_STATES = ["merged", "ready", "waiting", "set-aside"];
export const DIFFERENCE_KINDS = [
  "spec-changed",
  "task-set-aside",
  "criterion-not-built",
  "test-changed",
  "task-added",
  "task-dropped",
  "task-reordered",
  "plan-changed",
  "file-outside-tasks",
  "criterion-untested",
  "finding-open",
];

/**
 * Why a task is set aside while the rest of the build goes on (spec 094): the review still blocks at its limit, CI is still
 * red after six fixes, or the task cannot be built as the spec has it.
 */
export const ASIDE_REASONS = ["review-limit", "ci-red", "cannot-build"];

/**
 * Why a build is stopped. Since spec 094 a session stops one only when the owner says so (`owner-asked`); the others are
 * read in stops recorded before it (spec 091, AC-012): the review still blocks at its limit, CI is red after two fixes, a task needs a file
 * outside its list, the spec would have to change. Defined here, not in build.mjs, so present.mjs imports nothing of the build
 * and build.mjs may import present.mjs without a cycle.
 */
export const STOP_REASONS = ["review-limit", "ci-red", "file-outside-task", "spec-change", "owner-asked"];
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** What is wrong with a stop, or a task set aside, { reason, task, detail, at }, each problem naming its field under `where`. */
export function stopProblems(stop, where = "stop", reasons = STOP_REASONS) {
  if (!isObject(stop)) return [`${where} must be null or an object { reason, task, detail, at }`];
  const problems = [];
  if (!reasons.includes(stop.reason)) problems.push(`${where}.reason must be one of ${reasons.join(", ")}`);
  if (typeof stop.task !== "string" || !/^T-\d{3}$/.test(stop.task)) problems.push(`${where}.task must be T-NNN`);
  if (typeof stop.detail !== "string" || stop.detail.trim() === "") problems.push(`${where}.detail must be a non-empty text`);
  if (typeof stop.at !== "string" || !ISO_TIME.test(stop.at) || Number.isNaN(Date.parse(stop.at)))
    problems.push(`${where}.at must be an ISO time`);
  return problems;
}

/**
 * What is wrong with a build report (what `factory report NNN --json` prints) for spec `id`, each problem naming its field:
 * { spec: "NNN", tasks: [{ id: "T-001", state: merged|ready|waiting|set-aside }], differences: [{ kind, detail }],
 *   pull_url: "https://github.com/<owner>/<repo>/pull/<n>" | null, stop?: null | { reason, task, detail, at } }.
 * Other top-level keys are allowed and ignored.
 */
export function reportProblems(report, id) {
  if (!isObject(report)) return ["the report must be a JSON object"];
  const problems = [];
  if (report.spec !== id)
    problems.push(`spec must be "${id}", the spec being rendered (got ${JSON.stringify(report.spec) ?? "nothing"})`);
  if (!Array.isArray(report.tasks)) problems.push("tasks must be a list of { id, state }");
  else
    report.tasks.forEach((t, i) => {
      if (!isObject(t)) return problems.push(`tasks[${i}] must be an object { id, state }`);
      if (typeof t.id !== "string" || !/^T-\d{3}$/.test(t.id)) problems.push(`tasks[${i}].id must be T-NNN`);
      if (!TASK_STATES.includes(t.state)) problems.push(`tasks[${i}].state must be one of ${TASK_STATES.join(", ")}`);
    });
  if (!Array.isArray(report.differences)) problems.push("differences must be a list of { kind, detail }");
  else
    report.differences.forEach((d, i) => {
      if (!isObject(d)) return problems.push(`differences[${i}] must be an object { kind, detail }`);
      if (!DIFFERENCE_KINDS.includes(d.kind))
        problems.push(`differences[${i}].kind must be one of ${DIFFERENCE_KINDS.join(", ")}`);
      if (typeof d.detail !== "string" || d.detail === "") problems.push(`differences[${i}].detail must be a non-empty text`);
    });
  if (report.pull_url !== null && !(typeof report.pull_url === "string" && PULL_URL.test(report.pull_url)))
    problems.push("pull_url must be a GitHub pull request URL (https://github.com/<owner>/<repo>/pull/<n>) or null");
  if (report.stop !== undefined && report.stop !== null) problems.push(...stopProblems(report.stop));
  return problems;
}

const isText = (v) => typeof v === "string";
const isFilledText = (v) => typeof v === "string" && v !== "";

/** What is wrong with one comment or review of the evidence, each problem naming its field. */
function signalProblems(s, where, kind) {
  if (!isObject(s)) return [`${where} must be an object`];
  const problems = [];
  if (s.kind !== kind) problems.push(`${where}.kind must be "${kind}"`);
  if (!(Number.isInteger(s.id) || isFilledText(s.id))) problems.push(`${where}.id must be a number or a non-empty text`);
  if (!isFilledText(s.url)) problems.push(`${where}.url must be a non-empty text`);
  if (!isText(s.login)) problems.push(`${where}.login must be a text`);
  if (!isText(s.type)) problems.push(`${where}.type must be a text`);
  if (!(s.via_app === null || isText(s.via_app))) problems.push(`${where}.via_app must be a text or null`);
  if (!isText(s.body)) problems.push(`${where}.body must be a text`);
  for (const k of ["created_at", "updated_at"]) if (!isFilledText(s[k])) problems.push(`${where}.${k} must be a non-empty text`);
  if (kind === "review" && !isText(s.state)) problems.push(`${where}.state must be a text`);
  return problems;
}

/**
 * What is wrong with approval evidence (what `approval evidence` writes and approvalFromEvidence reads), each problem naming
 * its field: { pulls: [{ url, author, comments: [signal], reviews: [signal] }] }, every signal with kind, id, url, login,
 * type, via_app, body, created_at and updated_at, and a review with its state.
 */
export function evidenceProblems(evidence) {
  if (!isObject(evidence)) return ["the evidence must be a JSON object"];
  if (!Array.isArray(evidence.pulls)) return ["pulls must be a list"];
  const problems = [];
  evidence.pulls.forEach((pull, i) => {
    if (!isObject(pull)) return problems.push(`pulls[${i}] must be an object`);
    if (!isFilledText(pull.url)) problems.push(`pulls[${i}].url must be a text`);
    if (!isText(pull.author)) problems.push(`pulls[${i}].author must be a text`);
    for (const [k, kind] of [
      ["comments", "comment"],
      ["reviews", "review"],
    ]) {
      if (!Array.isArray(pull[k])) problems.push(`pulls[${i}].${k} must be a list`);
      else pull[k].forEach((s, j) => problems.push(...signalProblems(s, `pulls[${i}].${k}[${j}]`, kind)));
    }
  });
  return problems;
}

/**
 * The short commit of an approval approvalFromEvidence accepted: the commit it answers, so the band shows the record that
 * decided. A commit that is not a hex commit is refused, naming the pull request it was recorded on.
 */
function approvalCommit(evidence, approval) {
  const commit = approval.commit;
  if (commit === undefined || commit === null || commit === "") return "";
  if (typeof commit !== "string" || !/^[0-9a-f]{7,40}$/.test(commit)) {
    const i = evidence.pulls.findIndex((p) => p.url === approval.pull);
    throw new FactoryError(
      `pulls[${i}]: the approval record's commit must be a hex commit of 7 to 40 characters (the record of ${approval.url})`,
      "Pass the evidence the recording workflow's comments hold, unchanged.",
    );
  }
  return commit.slice(0, 7);
}

/** The approval band's facts: approved (by, commit, url) when the evidence holds an owner's approval of this content. */
function approvalBand(root, evidenceRel, model, pullUrl) {
  const pending = { kind: "pending", pullUrl: pullUrl ?? null };
  if (!evidenceRel) return pending;
  const evidence = readJson(root, evidenceRel, null);
  if (evidence === null)
    throw new FactoryError(`${evidenceRel} is missing`, "Write the evidence: npm run factory -- approval evidence …");
  const problems = evidenceProblems(evidence);
  if (problems.length)
    throw new FactoryError(
      `${evidenceRel} is not approval evidence: ${problems.join("; ")}`,
      "Pass the JSON that `approval evidence` writes and `approval check --evidence` reads.",
    );
  const { owners, problems: ownerProblems } = loadOwners(root);
  if (ownerProblems.length) throw new FactoryError(ownerProblems.join("; "), `List the owners' GitHub logins in ${OWNERS_FILE}.`);
  const r = approvalOf(root, loadSpec(root, model.id), evidence, { owners });
  if (!r.ok) return pending;
  return { kind: "approved", by: r.by, url: r.url, commit: approvalCommit(evidence, r), changes: r.changes };
}

/** The result band's facts: the report, checked. */
function resultBand(root, reportRel, id) {
  const report = readJson(root, reportRel, null);
  if (report === null) throw new FactoryError(`${reportRel} is missing`, `Write it: npm run factory -- report ${id} --json`);
  const problems = reportProblems(report, id);
  if (problems.length)
    throw new FactoryError(
      `${reportRel} is not a build report for spec ${id}: ${problems.join("; ")}`,
      `Pass the JSON that npm run factory -- report ${id} --json prints.`,
    );
  return { kind: "result", report };
}

/** The band under the header: the approval band before the build, the result band after it. Pending when none is given. */
function band(model) {
  const b = model.band ?? { kind: "pending", pullUrl: null };
  const id = esc(model.id);
  if (b.kind === "approved")
    return `<section id="band" class="band approved"><h2>Approval</h2>
<p>Approved by <b>@${esc(b.by)}</b> ${
      b.commit ? `at commit <code>${esc(b.commit)}</code>` : "at a commit the record does not name"
    }. ${link(b.url, "The approval")}</p>${
      b.changes?.length
        ? `\n<p>Changed since, by the build:</p>\n<ul class="diff">${b.changes
            .map((c) => `<li><code>${esc(c.commit.slice(0, 7))}</code> ${esc(c.why)}</li>`)
            .join("")}</ul>`
        : ""
    }
</section>`;
  if (b.kind === "result") {
    const r = b.report;
    // A stopped build shows the stop first, before anything else in the band, and is never "built as planned".
    const stop = r.stop
      ? `<div class="stop"><p>The build stopped: <b>${esc(r.stop.reason)}</b> at <b>${esc(r.stop.task)}</b>: ${esc(r.stop.detail)}</p>
<p>Recorded ${esc(r.stop.at)}. A person clears it by deleting the spec's <code>stop.json</code>.</p></div>
`
      : "";
    const diffs = r.differences.length
      ? `<p>${r.differences.length} difference(s) from the approved plan:</p>
<ul class="diff">${r.differences.map((d) => `<li><b>${esc(d.kind)}</b> ${esc(d.detail)}</li>`).join("")}</ul>`
      : r.stop
        ? "<p>No difference from the approved plan so far.</p>"
        : `<p>Spec ${id} was built as planned: no difference from the approved plan.</p>`;
    return `<section id="band" class="band result${r.stop ? " stopped" : ""}"><h2>Result</h2>
${stop}${diffs}
<ul class="states">${r.tasks.map((t) => `<li><b>${esc(t.id)}</b> ${esc(t.state)}</li>`).join("")}</ul>
<p>${link(r.pull_url, "The pull request to main") || "No pull request to main yet."}</p>
</section>`;
  }
  return `<section id="band" class="band pending"><h2>Approval</h2>
<p>Spec ${id} is not approved. A code owner approves it by commenting exactly this on its pull request:</p>
<p><code>approve spec ${id}</code> <button type="button" data-copy="approve spec ${id}">Copy</button></p>
<p>${link(b.pullUrl, "The spec's pull request") || "The spec's pull request was not given (--pull-url)."}</p>
</section>
${COPY_SCRIPT}`;
}

/** The page's first lines: the doctype, then the marker that lets a later refusal know the file is this spec's page. */
const pageHead = (id) => `<!doctype html>\n<!-- factory:present ${id} -->\n`;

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
  return `${pageHead(esc(model.id))}<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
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
.band{border:2px solid var(--line);border-radius:6px;padding:10px 12px;margin:16px 0}.band h2{margin:0 0 6px}
.pending{border-color:#c80}.approved{border-color:#2a2}.stopped{border-color:#c22}.stop{font-weight:600}button{font:inherit}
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

const USAGE =
  "usage: npm run factory -- present NNN [--out <file>] [--evidence <file>] [--pull-url <url>] | [--result --report <file>]";
const VALUED = { "--out": "a file", "--evidence": "a file", "--pull-url": "a URL", "--report": "a file" };

/**
 * The lstat of `p`, or null when nothing is there. Any other failure (no permission, an I/O error, a file where a directory
 * should be) is a refusal naming the path and the error code.
 */
function lstatOrNull(root, p) {
  try {
    return lstatSync(p);
  } catch (e) {
    if (e?.code === "ENOENT") return null;
    throw new FactoryError(
      `${path.relative(root, p) || "."} cannot be examined (${e?.code ?? e})`,
      "Fix the path's permissions, or pass another --out.",
    );
  }
}

/** The nearest path at or above `p` that exists (a dangling symlink counts as existing). */
function nearestExisting(root, p) {
  let d = p;
  while (lstatOrNull(root, d) === null && path.dirname(d) !== d) d = path.dirname(d);
  return d;
}

/** What is wrong with the output file, or null: an .html file inside the repository, outside specs/ and .git/, no symlink. */
function outProblem(root, outFile, given) {
  if (!outFile.endsWith(".html")) return `--out must name an .html file (got ${given})`;
  const st = lstatOrNull(root, outFile);
  if (st?.isSymbolicLink()) return `--out must not be a symlink (got ${given})`;
  if (st && !st.isFile()) return `--out must name a file (got ${given})`;
  const parent = nearestExisting(root, path.dirname(outFile));
  let real;
  try {
    real = path.join(realpathSync(parent), path.relative(parent, outFile));
  } catch (e) {
    return `--out must name a file inside the repository (got ${given}: ${path.relative(root, parent)} cannot be resolved, ${e?.code ?? e})`;
  }
  const rel = path.relative(realpathSync(root), real);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel))
    return `--out must name a file inside the repository (got ${given})`;
  const first = rel.split(path.sep)[0].toLowerCase();
  if (first === "specs" || first === ".git") return `--out must name a file outside specs/ and .git/ (got ${given})`;
  return null;
}

/** The arguments as { id, outFile, result, report, evidence, pullUrl }, or { usage } naming what is wrong with them. */
function presentArgs(root, args) {
  const ids = [];
  const opt = {};
  let result = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a in VALUED) {
      if (opt[a] !== undefined) return { usage: `${a} is given twice` };
      if (args[k + 1] === undefined || args[k + 1].startsWith("-")) return { usage: `${a} needs ${VALUED[a]}` };
      opt[a] = args[++k];
    } else if (a === "--result") {
      if (result) return { usage: "--result is given twice" };
      result = true;
    } else if (a.startsWith("-")) return { usage: `unknown argument '${a}'` };
    else ids.push(a);
  }
  if (ids.length !== 1) return { usage: "give one spec number" };
  if (!/^\d{1,3}$/.test(ids[0])) return { usage: `'${ids[0]}' is not a spec number` };
  if (result && opt["--report"] === undefined) return { usage: "--result needs --report <file>" };
  if (!result && opt["--report"] !== undefined) return { usage: "--report needs --result" };
  if (result && opt["--evidence"] !== undefined) return { usage: "--result and --evidence cannot be given together" };
  if (result && opt["--pull-url"] !== undefined)
    return { usage: "--result and --pull-url cannot be given together (the report holds the pull request)" };
  if (opt["--pull-url"] !== undefined && !PULL_URL.test(opt["--pull-url"]))
    return {
      usage: `--pull-url must be a GitHub pull request URL, https://github.com/<owner>/<repo>/pull/<n> (got ${opt["--pull-url"]})`,
    };
  const id = ids[0].padStart(3, "0");
  const given = opt["--out"];
  const outFile = path.resolve(root, given ?? `.factory/pages/${id}/index.html`);
  const problem = outProblem(root, outFile, given ?? path.relative(root, outFile));
  if (problem) return { usage: problem };
  return { id, outFile, result, report: opt["--report"], evidence: opt["--evidence"], pullUrl: opt["--pull-url"] };
}

/** Remove the page an earlier run wrote for spec `id` at `file`; anything else there (or a symlink) is left alone. */
function removeStalePage(root, file, id) {
  const st = lstatOrNull(root, file);
  if (!st?.isFile()) return;
  if (readFileSync(file, "utf8").startsWith(pageHead(id))) rmSync(file);
}

export function runPresent(root, args, out) {
  const a = presentArgs(root, args);
  if (a.usage) {
    out.err(`present: ${a.usage}\n${USAGE}`);
    return 2;
  }
  let html;
  try {
    const model = pageModel(root, a.id);
    model.band = a.result ? resultBand(root, a.report, model.id) : approvalBand(root, a.evidence, model, a.pullUrl);
    html = renderPage(model);
  } catch (e) {
    // A refusal writes nothing, and leaves no page of this spec from an earlier run that would show what can no longer be
    // shown. Only a file this command wrote for this spec is removed.
    removeStalePage(root, a.outFile, a.id);
    throw e;
  }
  mkdirSync(path.dirname(a.outFile), { recursive: true });
  writeFileSync(a.outFile, html);
  out.log(`present: wrote ${path.relative(root, a.outFile)}`);
  return 0;
}
