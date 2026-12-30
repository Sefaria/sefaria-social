// Spec 068 AC-008: social reaches the reader's segments only through host.reader.segments, never by querying the reader's markup.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { makeTree } from "./fixture";
import * as rules from "./rules";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
type Check = (root: string) => { rule: string; file: string; line: number; message: string }[];
const check = () => {
  const fn = (rules as unknown as { checkReaderMarkup?: Check }).checkReaderMarkup;
  expect(fn, "rules.ts exports checkReaderMarkup").toBeDefined();
  return fn!;
};

const VIOLATIONS: Record<string, string> = {
  "querySelector [data-ref]": 'document.querySelector(`[data-ref="Genesis 1:1"]`);',
  "querySelectorAll role=group": "document.querySelectorAll('[role=\"group\"]');",
  "closest [data-ref]": 'el.closest("[data-ref]");',
  "the reader's slot": 'document.querySelector("[data-decorations]");',
  "a selector kept in a constant": 'const SEL = "[data-ref]";',
  "a selector built from parts": 'el.querySelector(`[data-ref="${String(el.id)}"] span`);',
  "getAttribute data-ref": 'el.getAttribute("data-ref");',
  "hasAttribute data-decorations": 'el.hasAttribute("data-decorations");',
  "dataset.ref": "(el as HTMLElement).dataset.ref;",
};

describe("(e) social never reads the reader's segment markup: negative tests", () => {
  // @feature HOST-010 SurfaceHost 1.3: decorations beside the reader's segments
  // @ac 068/AC-008
  it.each(Object.entries(VIOLATIONS))("reports %s", (_name, code) => {
    const root = makeTree({ "app/src/features/presence/peek.ts": `export function peek(el: Element) {\n  ${code}\n}\n` });
    const vs = check()(root);
    expect(vs.map((v) => [v.rule, v.file, v.line])).toEqual([["reader-markup", "app/src/features/presence/peek.ts", 2]]);
    expect(vs[0]?.message).toContain("host.reader.segments");
  });

  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-007
  it("reports the page's own selection and highlights, however they are reached", () => {
    const uses = [
      "window.getSelection();",
      "const { getSelection } = window;",
      'document["getSelection"]();',
      'document.addEventListener("selectionchange", () => {});',
      "document.onselectionchange = () => {};",
      "document.createRange();",
      "new Range();",
      'CSS.highlights.delete("social");',
      "window.CSS.highlights.clear();",
      'CSS["highlights"].clear();',
      "new Highlight();",
      "new window.Highlight();",
    ];
    const vs = check()(makeTree({ "app/src/features/presence/peek.ts": uses.join("\n") }));
    expect(vs.map((v) => [v.rule, v.line])).toEqual(uses.map((_, i) => ["reader-markup", i + 1]));
    expect(vs.filter((v) => !v.message.includes("host.reader.selection"))).toEqual([]);
    expect(vs.filter((v) => !v.message.includes("host.reader.segments.ranges"))).toEqual([]);
  });

  it("allows the host's selection, a field's own, and other things of these names", () => {
    const root = makeTree({
      "app/src/features/presence/ok.ts":
        "host.reader.selection.get();\ninput.selectionStart;\nstate.highlights;\nnew SegmentHighlights();\n// getSelection\n",
    });
    expect(check()(root)).toEqual([]);
  });

  it("allows social's own data-ref-free selectors, and its own data attributes", () => {
    const root = makeTree({
      "app/src/features/presence/ok.ts":
        'document.querySelector("[data-social-presence]");\nel.querySelector("[data-place] a");\nel.getAttribute("data-circle");\n(el as HTMLElement).dataset.circle;\n',
    });
    expect(check()(root)).toEqual([]);
  });

  it("holds in this repository", () => {
    expect(check()(REPO_ROOT).map((v) => v.message)).toEqual([]);
  });
});
