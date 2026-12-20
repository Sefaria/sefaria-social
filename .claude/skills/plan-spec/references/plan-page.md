# The plan page

`npm run factory -- present NNN` renders one self-contained HTML page from the spec's files, by default to
`.factory/pages/NNN/index.html`. The owner reads it and approves from it. Its facts come from `spec.md`,
`acceptance.feature`, `plan.md` and `tasks.yaml`; the only thing the planner adds by hand is the optional drawing in
`figures.html`. Never edit the rendered page: render it again.

## Writing `plan.md` so the page renders

- A `## Risks` section with a Markdown table of at least one row (header row, separator row, rows). Without it `present`
  refuses. Two columns read well: the risk, and what the plan does about it.
- A `## Test strategy` section with a Markdown table: criterion, and the test that proves it and why it fails today. It is
  shown when present.
- Only the first table of each section is read. Cells are text with `` `code` `` spans; anything else (links, bold, HTML)
  is shown as written, escaped. Write `\|` for a pipe inside a cell.
- `tasks.yaml` must name only criteria the spec has, every criterion at least once, and depend only on its own tasks;
  otherwise the page cannot place them and `present` refuses, naming each one.

When `present` refuses, fix what it names in `plan.md`, `tasks.yaml` or `figures.html`. Never edit the spec to make the page
render; a spec that is wrong stops the planning (critical rule 1 of the skill).

## `figures.html`: what it may hold

`present` parses the file into a tree of allowed elements and attributes and writes the page from that tree
(`parseFigures` in `factory/present.mjs`). Anything else is refused and nothing is written:

- **HTML elements, outside any `<svg>` only:** `figure`, `figcaption`, `div`, `p`, `span`, `code`, `b`, `i`, `em`,
  `strong`, `br`. No `div`, `figure`, `figcaption` or `p` inside a `<p>`.
- **`<svg>`**, not nested in another `<svg>`.
- **Drawing elements, inside an `<svg>` only:** `g`, `defs`, `marker`, `path`, `rect`, `circle`, `ellipse`, `line`,
  `polyline`, `polygon`, `text`, `tspan`, `title`, `desc` (`title` and `desc` hold text only).
- **Attributes, presentation and geometry only:** `class id role aria-label aria-hidden viewBox xmlns width height x y x1
y1 x2 y2 cx cy r rx ry d points dx dy transform fill stroke stroke-width stroke-dasharray stroke-linecap stroke-linejoin
opacity fill-opacity stroke-opacity font-size font-weight font-family text-anchor dominant-baseline marker-start
marker-mid marker-end markerWidth markerHeight refX refY orient markerUnits preserveAspectRatio`. No `style`, no
  `href`, no event handler (`on…`). `xmlns`, if given, is `http://www.w3.org/2000/svg`.
- **Values:** quoted, each attribute once, no `<`, `>` or backslash. A `(` only in exactly `url(#id)` or a list of
  numeric transforms (`translate(10 20) rotate(45)`). So no URL but a fragment: nothing loads from another host.
- **Text:** the only character references are `&amp; &lt; &gt; &quot; &apos;`.
- **Not at all:** `<script>`, `<style>`, `<a>`, `<img>`, `<foreignObject>`, `<use>`, comments, CDATA, doctypes,
  processing instructions, unquoted attributes. Every element is closed by its own end tag; only `path rect circle ellipse
line polyline polygon` may close themselves with `/>`, and `br` takes no end tag.

The page has its own stylesheet but no classes for drawings, so style with presentation attributes. Use `currentColor` for
`fill` and `stroke` (and `fill="none"` on outlined shapes) so the drawing reads in light and dark. Muted labels: `opacity`.

## What makes a good figure

One drawing per plan: a sketch of the mechanism (boxes and arrows, the path a request or a change takes, where it can
stop), or a swim-lane drawing when the plan is about who does what in which order. It should show what the text cannot
show at a glance: the branch, the loop, the order. Rich but concise: label every box and every arrow that is not obvious,
give the `<svg>` a `role="img"` and an `aria-label` that says the whole drawing in one sentence, and end with a
`<figcaption>` of two or three sentences. No decoration, and no fact the spec's files do not support.

The worked example `plan-page-example.html` is a figures file that `present` accepts (a test keeps it so): one `<figure>`
with an `<svg>` flow sketch, a `<marker>` arrowhead and a caption.

## `page.json`

After publishing `.factory/pages/NNN/index.html` as a private artifact, write `specs/NNN-slug/page.json` and commit it:

```json
{ "url": "https://claude.ai/…", "slug": "…" }
```

`url` is the address the publish result gives, `slug` the artifact's slug (to publish a new version later). The file is
outside the spec's content hash, so writing or updating it does not end an approval. Rendering again after a change to the
plan, publish a new version of the same artifact and keep `page.json` as it is.
