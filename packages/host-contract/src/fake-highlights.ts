// The fake host's SurfaceHost 1.4 members (spec 112): `reader.selection` and `reader.segments.ranges` over the segments the fake
// drew itself, as the reader's src/lib/surfaces/selection.ts and ranges.ts answer them at the pinned commit. Positions are UTF-16
// offsets into a segment's plain text; here a segment is one text node, so they are offsets in it.
//
// Where the fake differs from the reader:
// - It works at once instead of before the next paint. Subscribers of a range layer still hear after the call, never inside it.
// - A version key is a hash of the text it shows, as the reader's is, but a shorter one (`fakeVersionKey`): never expect a real key.
// - A segment shows one text at a time, where the reader can show a source and its translation together. So a real selection here has
//   one part per segment; two parts for one ref (two languages) can only be made with `select()`.
// - The colours are approximate (see `createPainter`).
import type { SegmentRange, SegmentRangeLayer, SegmentRangeMark, SegmentRangeStatus, SegmentSelectionApi } from "./contract";
import { segmentRangeLayerIdSchema, segmentRangeMarkSchema } from "./schemas";

/** One version of a segment's text. `version` is a name for `show` to pick it by; what the surface sees is `fakeVersionKey(text)`. */
export interface FakeText {
  lang: string;
  version: string;
  text: string;
}

/**
 * The `versionKey` the fake reports for a text, and matches marks by: another text has another key, the same text always the same one,
 * whatever its version is called. A test reads a segment's current key with it, from the text the segment shows.
 */
export function fakeVersionKey(text: string): string {
  let hash = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `fake-${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

/** A segment for `renderSegments`: its texts, of which it shows one (the first, until `show` asks for another). */
export interface FakeSegment {
  ref: string;
  texts: readonly [FakeText, ...FakeText[]];
}

/** A mark a surface set, where it set it, and how it is drawn now. A refused one is as it was given. */
export interface FakeMarkedRange extends SegmentRangeMark {
  layer: string;
  drawn: SegmentRangeStatus;
}

/** What `show` asks for. Without a `version`, a segment's first text in that language. */
export interface FakeShown {
  lang: string;
  version?: string;
}

interface Drawn {
  ref: string;
  /** Null for a segment made of a ref alone: its text is its ref, in whatever language is shown. */
  texts: FakeSegment["texts"] | null;
  now: FakeText;
  root: HTMLElement;
}

interface Layer {
  id: string;
  given: readonly unknown[];
  /** In the order given; null where the mark was refused. */
  marks: (SegmentRangeMark | null)[];
  status: readonly SegmentRangeStatus[];
  /** What the subscribers were last told. */
  told: readonly SegmentRangeStatus[];
  subs: Set<() => void>;
}

const MAX_PARTS = 50;
const MAX_MARKS = 400;
const MARKS_ATTR = "data-surface-marks";
const MARKS_VAR = "--_surface-marks";
const NONE: readonly SegmentRangeStatus[] = [];
const NOOP_LAYER: SegmentRangeLayer = { set() {}, status: () => NONE, subscribe: () => () => {}, dispose() {} };
/** On the page, but not anyone's text: a selection's end in one is not an end anywhere. */
const NOT_TEXT = '[data-no-select], [aria-hidden="true"], script, style';
const RTL = new Set(["he", "arc", "yi", "ar"]);

const INSIDE_LETTER = /[\p{M}\udc00-\udfff]/u;
/** Moved outwards to whole letters: a letter with its vowels, a surrogate pair. */
function roundOut(text: string, start: number, end: number): [number, number] {
  const inside = (i: number) => i > 0 && i < text.length && INSIDE_LETTER.test(text[i]!);
  while (inside(start)) start--;
  while (inside(end)) end++;
  return [start, end];
}

export function createFakeHighlights(report: (name: string, message: string) => void) {
  const segments = new WeakMap<Element, Drawn>();
  const layers = new Map<string, Layer>();
  const reported = new Set<string>();
  const selectionSubs = new Set<() => void>();
  const painter = createPainter();
  let shown: FakeShown | null = null;
  let observer: MutationObserver | null = null;

  const reportOnce = (name: string, message: string) => {
    if (reported.has(name)) return;
    reported.add(name);
    report(name, message);
  };

  // ——— segments ———

  function textFor(texts: Drawn["texts"], ref: string, now?: FakeText): FakeText {
    if (!texts) return { lang: shown?.lang ?? "en", version: "ref", text: ref };
    const asked = texts.find((t) => t.lang === shown?.lang && (shown.version ?? t.version) === t.version);
    return asked ?? now ?? texts[0];
  }

  function draw(d: Drawn, next: FakeText): void {
    d.now = next;
    d.root.lang = next.lang;
    d.root.dir = RTL.has(next.lang) ? "rtl" : "ltr";
    if (d.root.textContent !== next.text) d.root.textContent = next.text;
  }

  /** Puts a segment's text in `root` and remembers it as the fake's own. */
  function fill(segment: Element, root: HTMLElement, made: string | FakeSegment): void {
    const { ref, texts } = typeof made === "string" ? { ref: made, texts: null } : made;
    const d: Drawn = { ref, texts, now: textFor(texts, ref), root };
    segments.set(segment, d);
    draw(d, d.now);
  }

  /** The fake's own segments on the page, in order. A hidden column is a page without them. */
  function onPage(): { el: HTMLElement; d: Drawn }[] {
    if (typeof document === "undefined") return [];
    return [...document.querySelectorAll<HTMLElement>('[role="group"][data-ref]')].flatMap((el) => {
      const d = segments.get(el);
      return d && !el.closest("[hidden]") ? [{ el, d }] : [];
    });
  }

  // ——— reader.selection ———

  /** A selection a test made with `select`; a real one replaces it. */
  let made: readonly SegmentRange[] | null = null;
  let answer: readonly SegmentRange[] | null = null;
  let sig = "null";
  let told = "null";

  const get = () => {
    const real = readSelection(onPage());
    if (real) made = null;
    const now = real ?? made;
    const s = JSON.stringify(now);
    if (s !== sig) {
      sig = s;
      answer = now;
    }
    return answer;
  };
  const tellSelection = () => {
    if (!selectionSubs.size) return;
    get();
    if (sig === told) return;
    told = sig;
    for (const cb of [...selectionSubs]) cb();
  };

  const selection: SegmentSelectionApi = {
    get,
    subscribe(cb) {
      const sub = () => cb(); // each subscription is its own, even for one function subscribed twice
      if (!selectionSubs.size) {
        get();
        told = sig;
        if (typeof document !== "undefined") document.addEventListener("selectionchange", tellSelection);
      }
      selectionSubs.add(sub);
      watch();
      return () => {
        if (!selectionSubs.delete(sub) || selectionSubs.size) return;
        if (typeof document !== "undefined") document.removeEventListener("selectionchange", tellSelection);
        watch();
      };
    },
  };

  // ——— reader.segments.ranges ———

  let telling = false;
  function tellRanges(): void {
    if (telling) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      for (const layer of [...layers.values()]) {
        if (layer.told === layer.status) continue;
        layer.told = layer.status;
        for (const cb of [...layer.subs]) cb();
      }
    });
  }

  /** Brings the page in line with every layer's marks, and works out each mark's status. */
  function mark(): void {
    const words = new Map<string, Range[]>();
    const whole = new Map<HTMLElement, Set<string>>();
    const places = layers.size ? onPage() : [];
    const canMarkWords = painter.canMarkWords();
    const add = <K, V>(map: Map<K, V>, key: K, empty: V): V => {
      if (!map.has(key)) map.set(key, empty);
      return map.get(key)!;
    };
    for (const layer of layers.values()) {
      const status = layer.marks.map((m): SegmentRangeStatus => {
        if (!m) return "refused";
        const here = places.filter((p) => p.d.ref === m.ref);
        const tone = m.tone.toLowerCase();
        let onWords = false;
        for (const { el, d } of here) {
          const node = d.root.firstChild;
          const { lang, text } = d.now;
          if (canMarkWords && node && lang === m.lang && fakeVersionKey(text) === m.versionKey && m.end <= text.length) {
            const [start, end] = roundOut(text, m.start, m.end);
            const range = document.createRange();
            range.setStart(node, start);
            range.setEnd(node, end);
            add(words, tone, [] as Range[]).push(range);
            onWords = true;
          } else add(whole, el, new Set<string>()).add(tone);
        }
        return onWords ? "words" : here.length ? "segment" : "absent";
      });
      if (status.length !== layer.status.length || status.some((s, i) => s !== layer.status[i])) layer.status = status;
    }
    painter.paint(words, whole);
    tellRanges();
  }

  function close(layer: Layer): void {
    if (layers.get(layer.id) !== layer) return;
    layers.delete(layer.id);
    layer.subs.clear();
    watch();
    mark();
  }

  const ranges = (id: string): SegmentRangeLayer => {
    if (!segmentRangeLayerIdSchema.safeParse(id).success) {
      reportOnce("ranges-layer-refused", "a layer id is the surface's id, a dot and a name");
      return NOOP_LAYER;
    }
    const before = layers.get(id);
    if (before) close(before);
    const layer: Layer = { id, given: [], marks: [], status: NONE, told: NONE, subs: new Set() };
    layers.set(id, layer);
    watch();
    const open = () => layers.get(id) === layer;
    return {
      set(marks) {
        if (!open()) return;
        if (!Array.isArray(marks)) {
          reportOnce("ranges-marks-refused", "marks is a list of marks");
          return;
        }
        let kept = 0;
        layer.given = [...(marks as unknown[])];
        layer.marks = layer.given.map((m) => {
          const parsed = kept < MAX_MARKS ? segmentRangeMarkSchema.safeParse(m) : null;
          if (!parsed?.success) return null;
          kept++;
          return parsed.data;
        });
        if (kept < marks.length) reportOnce("ranges-marks-refused", `a mark is malformed, or there are more than ${MAX_MARKS}`);
        mark();
      },
      status: () => (open() ? layer.status : NONE),
      subscribe(cb) {
        if (!open()) return () => {};
        const sub = () => cb();
        layer.subs.add(sub);
        return () => void layer.subs.delete(sub);
      },
      dispose: () => close(layer),
    };
  };

  // ——— the page changing ———

  function settle(): void {
    mark();
    tellSelection();
  }

  /** Segments come and go on their own in the harness; the reader watches for that only while someone asks, and so does the fake. */
  function watch(): void {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
    const wanted = layers.size > 0 || selectionSubs.size > 0;
    if (wanted && !observer) {
      observer = new MutationObserver(settle);
      observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ["hidden"] });
    } else if (!wanted && observer) {
      observer.disconnect();
      observer = null;
    }
  }

  return {
    selection,
    ranges,
    fill,
    settle,
    show(next: FakeShown): void {
      shown = { ...next };
      if (typeof document === "undefined") return;
      // every segment of the fake's, a hidden one too
      for (const el of document.querySelectorAll('[role="group"][data-ref]')) {
        const d = segments.get(el);
        if (d) draw(d, textFor(d.texts, d.ref, d.now));
      }
      settle();
    },
    select(parts: readonly SegmentRange[] | null): void {
      if (readSelection(onPage())) document.getSelection()?.removeAllRanges();
      made = parts && parts.map((p) => ({ ...p }));
      tellSelection();
    },
    markedRanges(): FakeMarkedRange[] {
      mark();
      return [...layers.values()].flatMap((layer) =>
        layer.marks.map((m, i) => ({
          ...(m ?? (layer.given[i] as SegmentRangeMark)),
          layer: layer.id,
          drawn: layer.status[i]!,
        })),
      );
    },
  };
}

// ——— reading the browser's own selection ———

/** The characters of a text node inside the range. */
function selectedIn(range: Range, node: Text): [number, number] {
  if (!range.intersectsNode(node)) return [0, 0];
  return [
    node === range.startContainer ? range.startOffset : 0,
    node === range.endContainer ? range.endOffset : node.data.length,
  ];
}
const hasWords = (range: Range, node: Text) => /\S/.test(node.data.slice(...selectedIn(range, node)));

/**
 * What is selected, when its first and last characters are both text of segments in one column (the segments' parent). The ends are
 * judged by the characters selected, not by the browser's boundary points: a triple click ends at the start of what follows.
 */
function readSelection(places: { el: HTMLElement; d: Drawn }[]): SegmentRange[] | null {
  const sel = typeof document === "undefined" ? null : document.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const root = range.commonAncestorContainer;
  const selected: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n: Node | null = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); n; n = walker.nextNode())
    if (hasWords(range, n as Text) && !n.parentElement?.closest(NOT_TEXT)) selected.push(n as Text);
  const placeOf = (node: Text | undefined) => (node ? places.findIndex((p) => p.d.root.contains(node)) : -1);
  const [first, last] = [placeOf(selected[0]), placeOf(selected.at(-1))];
  const column = places[first]?.el.parentElement;
  if (!column || places[last]?.el.parentElement !== column) return null;
  const parts = places.slice(first, last + 1).flatMap(({ el, d }) => {
    const node = d.root.firstChild as Text | null;
    if (el.parentElement !== column || !node || !hasWords(range, node)) return [];
    const [start, end] = roundOut(d.now.text, ...selectedIn(range, node));
    return [{ ref: d.ref, lang: d.now.lang, versionKey: fakeVersionKey(d.now.text), start, end }];
  });
  return parts.length > MAX_PARTS ? null : parts;
}

// ——— drawing ———

/**
 * Words with the CSS Custom Highlight API and a whole segment with an attribute and a wash, as the reader draws them: neither changes
 * the text, the selection, a copy or the layout. jsdom has no `CSS` and no layout, so there a mark's place is only worked out; a real
 * browser without highlights marks whole segments, as the reader does.
 *
 * The washes are approximate: the reader brings every tone to one luminance per theme and gives the marked words its strongest text
 * colour, and the fake does neither. Never judge a highlight's contrast from the harness.
 */
function createPainter() {
  const washed = new Set<HTMLElement>();
  const names = new Set<string>();
  let sheet: CSSStyleSheet | null = null;
  const wash = (tone: string, percent: number) => `color-mix(in srgb, ${tone} ${percent}%, transparent)`;
  const registry = () => (typeof CSS === "undefined" ? undefined : (CSS.highlights as HighlightRegistry | undefined));

  function style(tones: Iterable<string>): void {
    if (!("adoptedStyleSheets" in document)) return;
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    const rules = [...tones].map((t) => `::highlight(surface-mark-${t.slice(1)}) { background-color: ${wash(t, 45)}; }`);
    sheet.replaceSync(`@media screen { [${MARKS_ATTR}] { background-image: var(${MARKS_VAR}); } ${rules.join(" ")} }`);
  }

  return {
    canMarkWords: () => typeof CSS === "undefined" || !!registry(),
    paint(words: ReadonlyMap<string, Range[]>, whole: ReadonlyMap<HTMLElement, Set<string>>): void {
      const highlights = registry();
      if (words.size || whole.size) style(words.keys());
      if (highlights) {
        for (const name of names) highlights.delete(name);
        names.clear();
        for (const [tone, ranges] of words) {
          const name = `surface-mark-${tone.slice(1)}`;
          highlights.set(name, new Highlight(...ranges));
          names.add(name);
        }
      }
      for (const el of washed) {
        if (whole.has(el)) continue;
        el.removeAttribute(MARKS_ATTR);
        el.style.removeProperty(MARKS_VAR);
        if (!el.getAttribute("style")) el.removeAttribute("style");
        washed.delete(el);
      }
      for (const [el, tones] of whole) {
        const layers = [...tones].map((t) => `linear-gradient(${wash(t, 20)}, ${wash(t, 20)})`);
        el.style.setProperty(MARKS_VAR, layers.join(", "));
        el.setAttribute(MARKS_ATTR, "");
        washed.add(el);
      }
    },
  };
}
