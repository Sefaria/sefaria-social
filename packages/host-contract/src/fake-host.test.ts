// @vitest-environment jsdom
// The fake host behaves like the reader where the surface can observe it (plan 4.6; reader seam notes).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SegmentRange, SegmentRangeMark } from "./contract";

const modules = import.meta.glob<typeof import("./fake-host")>("./fake-host.ts");
async function load() {
  const mod = await modules["./fake-host.ts"]?.();
  expect(mod, "packages/host-contract/src/fake-host.ts exists").toBeDefined();
  return mod!;
}

describe("fake host: chrome insets (spec 036)", () => {
  // @feature HOST-008 SurfaceHost 1.2 chrome insets for the call window
  // @ac 036/AC-005
  it("offers ui.chrome with insets a test can set, and builds a 1.1 host without it", async () => {
    const { createFakeHost } = await load();
    const fake = createFakeHost({ chrome: { top: 60, inlineStart: 0, inlineEnd: 0, bottom: 0 } } as never) as ReturnType<
      typeof createFakeHost
    > & { setChrome?(v: unknown): void };
    const chrome = (fake.host.ui as { chrome?: { get(): unknown; subscribe(cb: () => void): () => void } }).chrome;
    expect(chrome, "fake host has ui.chrome").toBeDefined();
    expect(chrome!.get()).toEqual({ top: 60, inlineStart: 0, inlineEnd: 0, bottom: 0 });
    let heard = 0;
    chrome!.subscribe(() => heard++);
    fake.setChrome!({ top: 60, inlineStart: 0, inlineEnd: 420, bottom: 0 });
    expect([heard, chrome!.get()]).toEqual([1, { top: 60, inlineStart: 0, inlineEnd: 420, bottom: 0 }]);
    const old = createFakeHost({ chromeSupported: false } as never);
    expect((old.host.ui as { chrome?: unknown }).chrome).toBeUndefined();
    expect(old.host.contract.minor).toBeLessThan(2);
  });
});

describe("fake host: slices like the reader's", () => {
  it("filters moment slices, merges applied slices into the rest, and moves locally keeping ctx", async () => {
    const { createFakeHost } = await load();
    const fake = createFakeHost({
      url: "/Genesis.1?ctx=social.room.room-00001",
      slices: { "sefaria.settings": { v: 1, value: { font: 20 } }, "sefaria.scroll": { v: 1, value: { seg: 1 } } },
      sliceScopes: { "sefaria.settings": "personal" },
    });
    expect(Object.keys(fake.host.reader.state.getSnapshot({ scope: "moment" }).slices)).toEqual(["sefaria.scroll"]);
    await fake.host.reader.state.applySnapshot(
      { v: 1, url: "/Genesis.2", nav: null, slices: { "sefaria.scroll": { v: 1, value: { seg: 5 } } } },
      { origin: "follow", persist: false },
    );
    expect(fake.host.reader.state.getSnapshot().slices).toEqual({
      "sefaria.settings": { v: 1, value: { font: 20 } },
      "sefaria.scroll": { v: 1, value: { seg: 5 } },
    });
    const heard: string[] = [];
    fake.host.reader.state.subscribe((_c, s) => heard.push(`${s.url} ${Object.keys(s.slices).join(",")}`), { scope: "moment" });
    fake.localMove("/Genesis.3");
    expect([fake.url(), heard]).toEqual(["/Genesis.3?ctx=social.room.room-00001", ["/Genesis.3 sefaria.scroll"]]);
  });
});

describe("fake host", () => {
  // @feature HOST-002 Fake host for tests and the harness
  // @ac 001/AC-002
  it("keeps a browser-like history: push, replace, back, forward, and notifies after each change", async () => {
    const { createFakeHost } = await load();
    const fake = createFakeHost({ url: "/social" });
    const seen: string[] = [];
    fake.host.location.subscribe(() => seen.push(fake.url()));
    fake.host.navigate("/social/r/abcdefgh", { state: { mine: 1 } });
    fake.host.navigate("/social/r/abcdefgh?x=1", { replace: true, state: { mine: 2 } });
    fake.back();
    fake.forward();
    expect(seen).toEqual(["/social/r/abcdefgh", "/social/r/abcdefgh?x=1", "/social", "/social/r/abcdefgh?x=1"]);
    expect(fake.host.location.get().state).toEqual({ mine: 2 });
    expect(fake.calls.navigate.map((c) => c.replace)).toEqual([false, true]);
  });

  // @feature HOST-002 Fake host for tests and the harness
  // @ac 001/AC-002
  it("refuses and reports off-site navigation; href returns '#' for it", async () => {
    const { createFakeHost } = await load();
    const fake = createFakeHost({ url: "/social" });
    fake.host.navigate("https://evil.example/");
    fake.host.navigate("//evil.example/");
    expect(fake.url()).toBe("/social");
    expect(fake.calls.refused).toEqual(["https://evil.example/", "//evil.example/"]);
    expect(fake.calls.report.map((r) => r.name)).toEqual(["navigate-refused", "navigate-refused"]);
    expect([fake.host.href("/social/settings"), fake.host.href("javascript:alert(1)")]).toEqual(["/social/settings", "#"]);
  });

  // @feature HOST-002 Fake host for tests and the harness
  // @ac 001/AC-002
  it("exposes ctx like the reader: only well-formed values, subscribe fires on change, applySnapshot keeps it", async () => {
    const { createFakeHost } = await load();
    const fake = createFakeHost({ url: "/Genesis.1?ctx=bad value" });
    expect(fake.host.reader.context.get()).toBeNull();
    let changes = 0;
    fake.host.reader.context.subscribe(() => changes++);
    fake.host.navigate("/Genesis.1?ctx=social.room.abcdefgh");
    fake.host.navigate("/Genesis.2?ctx=social.room.abcdefgh");
    expect(fake.host.reader.context.get()).toBe("social.room.abcdefgh");
    expect(changes).toBe(1);
    await fake.host.reader.state.applySnapshot(
      { v: 1, url: "/Exodus.3", nav: null, slices: { a: { v: 1, value: 1 } } },
      { origin: "follow", persist: false },
    );
    expect(fake.url()).toBe("/Exodus.3?ctx=social.room.abcdefgh");
    expect(fake.host.reader.state.getSnapshot()).toEqual({
      v: 1,
      url: "/Exodus.3",
      nav: null,
      slices: { a: { v: 1, value: 1 } },
    });
    const refused = await fake.host.reader.state.applySnapshot(
      { v: 1, url: "https://evil.example/", nav: null, slices: {} },
      { origin: "follow", persist: false },
    );
    expect(refused.warnings.map((w) => w.code)).toEqual([103]);
  });

  // @feature HOST-002 Fake host for tests and the harness
  // @ac 001/AC-002
  it("mints a short-lived token for a signed-in viewer, rejects when signed out, and records sign-in requests", async () => {
    const { createFakeHost } = await load();
    const fake = createFakeHost({ url: "/social/s/abcdefgh" });
    await expect(fake.host.viewer.identityToken()).rejects.toMatchObject({ name: "SignedOutError" });
    fake.setViewer({ id: 7, name: "Test Learner" });
    const token = await fake.host.viewer.identityToken();
    const payload = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
    expect(payload).toMatchObject({ sub: "7", name: "Test Learner" });
    expect(payload.exp - payload.iat).toBe(300);
    fake.host.viewer.requestSignIn();
    expect(fake.calls.signIn).toBe(1);
    expect(fake.url()).toBe(`/login?next=${encodeURIComponent("/social/s/abcdefgh")}`);
  });
});

// @ac 068/AC-007
describe("fake host: decorations beside segments (spec 068)", () => {
  // @feature HOST-010 SurfaceHost 1.3: decorations beside the reader's segments
  // @ac 068/AC-007
  it("offers reader.segments that decorates its segments like the reader's, and builds a 1.2 host without it", async () => {
    const { createFakeHost } = await load();
    const fake = createFakeHost() as ReturnType<typeof createFakeHost> & {
      renderSegments?(refs: string[], parent?: Element): HTMLElement[];
    };
    const segments = (
      fake.host.reader as { segments?: { layer(id: string, o: unknown): { set(r: string[]): void; dispose(): void } } }
    ).segments;
    expect(segments, "fake host has reader.segments").toBeDefined();
    expect(fake.host.contract.minor).toBe(4);
    const [a, b] = fake.renderSegments!(["Genesis 12:3", "Genesis 12:4"]);
    const cleanups: string[] = [];
    const layer = segments!.layer("social.presence", {
      slot: "inline-end",
      mount: (el: HTMLElement, ref: string) => {
        el.textContent = `mark ${ref}`;
        return () => void cleanups.push(ref);
      },
    });
    layer.set(["Genesis 12:3"]);
    const marks = (seg: Element) => [...seg.querySelectorAll("[data-decorations] > [data-decoration]")].map((e) => e.textContent);
    expect([marks(a!), marks(b!)]).toEqual([["mark Genesis 12:3"], []]);
    a!.remove();
    fake.renderSegments!([]); // the fake settles when segments change, as the reader does on its own
    expect(cleanups).toEqual(["Genesis 12:3"]);
    const [again] = fake.renderSegments!(["Genesis 12:3"]);
    expect(marks(again!)).toEqual(["mark Genesis 12:3"]);
    layer.dispose();
    expect([marks(again!), cleanups]).toEqual([[], ["Genesis 12:3", "Genesis 12:3"]]);
    for (const el of document.querySelectorAll("[data-ref]")) el.remove();

    const old = createFakeHost({ segmentsSupported: false } as never);
    expect((old.host.reader as { segments?: unknown }).segments).toBeUndefined();
    expect(old.host.contract.minor).toBe(2);
  });
});

describe("fake host: the selection, and marks on words (spec 112)", () => {
  const REF = "Genesis 12:3";
  const HE = { lang: "he", version: "vowels", text: "וַאֲבָֽרְכָה֙ מְבָ֣רְכֶ֔יךָ וּמְקַלֶּלְךָ֖ אָאֹ֑ר" };
  const HE_OTHER = { lang: "he", version: "consonants", text: "ואברכה מברכיך ומקללך אאר" };
  const EN = { lang: "en", version: "jps", text: "And I will bless them that bless thee" };
  const TONE = "#d04040";
  /** The key the fake reports for a text; read from the module by `fakeReader`. */
  let keyOf: typeof import("./fake-host").fakeVersionKey;
  const part = (over: Partial<SegmentRange> = {}): SegmentRange => ({
    ref: REF,
    lang: "en",
    versionKey: keyOf(EN.text),
    start: 6,
    end: 16,
    ...over,
  });
  const mark = (over: Partial<SegmentRangeMark> = {}): SegmentRangeMark => ({ ...part(), tone: TONE, ...over });
  /** Selection events, the observer and the reader's own notifications arrive after the call that caused them. */
  const later = () => new Promise((r) => setTimeout(r));
  const textNode = (segment: Element) => segment.querySelector("p")!.firstChild as Text;
  const column = () => document.body.appendChild(document.createElement("section"));

  async function fakeReader() {
    const { createFakeHost, fakeVersionKey } = await load();
    const fake = createFakeHost();
    expect(fake.select, "the fake host has select()").toBeDefined();
    expect(fakeVersionKey, "the module exports fakeVersionKey").toBeDefined();
    keyOf = fakeVersionKey;
    return { fake, selection: fake.host.reader.selection!, ranges: fake.host.reader.segments!.ranges! };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    getSelection()?.removeAllRanges();
    document.body.replaceChildren();
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("select() is what reader.selection answers, and its subscribers hear each change once", async () => {
    const { fake, selection } = await fakeReader();
    expect(selection.get()).toBeNull();
    let heard = 0;
    const off = selection.subscribe(() => heard++);
    fake.select([part()]);
    const got = selection.get();
    expect([heard, got]).toEqual([1, [part()]]);
    fake.select([part()]);
    expect(heard).toBe(1);
    expect(selection.get()).toBe(got);
    fake.select(null);
    expect([heard, selection.get()]).toEqual([2, null]);
    off();
    fake.select([part()]);
    expect(heard).toBe(2);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("builds a 1.3 host without the two members, which still decorates segments", async () => {
    const { createFakeHost } = await load();
    const old = createFakeHost({ highlightsSupported: false } as never).host;
    expect(old.contract.minor).toBe(3);
    expect(Object.keys(old.reader.segments!)).toEqual(["layer"]);
    expect(old.reader).not.toHaveProperty("selection");
    const older = createFakeHost({ segmentsSupported: false }).host;
    expect(older.reader).not.toHaveProperty("selection");
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("draws a segment's text in the language and version show() asks for; a bare ref is its own text", async () => {
    const { fake } = await fakeReader();
    const [seg, bare] = fake.renderSegments([{ ref: REF, texts: [HE, HE_OTHER, EN] }, "Genesis 12:4"], column());
    const shown = (s: Element) => {
      const p = s.querySelector("p")!;
      return [p.lang, p.dir, p.textContent];
    };
    expect([shown(seg!), shown(bare!)]).toEqual([
      ["he", "rtl", HE.text],
      ["en", "ltr", "Genesis 12:4"],
    ]);
    fake.show({ lang: "he", version: "consonants" });
    expect(shown(seg!)).toEqual(["he", "rtl", HE_OTHER.text]);
    fake.show({ lang: "en" });
    expect(shown(seg!)).toEqual(["en", "ltr", EN.text]);
    // no such text in this segment: it keeps the one it shows
    fake.show({ lang: "fr" });
    expect(shown(seg!)).toEqual(["en", "ltr", EN.text]);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("follows a real selection inside its own segments, as positions rounded to whole letters", async () => {
    const { fake, selection } = await fakeReader();
    const col = column();
    const [a, b] = fake.renderSegments(
      [
        { ref: REF, texts: [HE] },
        { ref: "Genesis 12:4", texts: [EN] },
      ],
      col,
    );
    a!.querySelector("[data-decorations]")!.textContent = "circle";
    let heard = 0;
    selection.subscribe(() => heard++);
    const word = HE.text.indexOf("מְבָ");
    const end = HE.text.indexOf(" וּמְ");
    // both ends inside a letter's marks
    getSelection()!.setBaseAndExtent(textNode(a!), end - 1, textNode(a!), word + 1);
    await later();
    expect(selection.get()).toEqual([{ ref: REF, lang: "he", versionKey: keyOf(HE.text), start: word, end }]);
    expect(heard).toBe(1);
    // a triple click: the end is at the start of what follows
    getSelection()!.setBaseAndExtent(textNode(a!), 0, textNode(b!), 0);
    expect(selection.get()).toEqual([{ ref: REF, lang: "he", versionKey: keyOf(HE.text), start: 0, end: HE.text.length }]);
    getSelection()!.setBaseAndExtent(textNode(a!), end + 1, textNode(b!), 3);
    expect(selection.get()!.map((p) => [p.ref, p.lang, p.start, p.end])).toEqual([
      [REF, "he", end + 1, HE.text.length],
      ["Genesis 12:4", "en", 0, 3],
    ]);
    await later();
    expect(heard).toBe(2);
    col.remove();
    await later();
    expect([heard, selection.get()]).toEqual([3, null]);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("gives each text a key of its own, the same for the same text, and never marks words by another verse's key", async () => {
    const { fake, selection, ranges } = await fakeReader();
    const [a] = fake.renderSegments([{ ref: REF, texts: [EN] }], column());
    const [b] = fake.renderSegments(["Genesis 12:4", { ref: "Genesis 12:5", texts: [HE, EN] }], a!.parentElement!).slice(-1);
    fake.show({ lang: "en" });
    getSelection()!.setBaseAndExtent(textNode(a!), 0, textNode(b!), 3);
    const keys = selection.get()!.map((p) => p.versionKey);
    expect(keys).toEqual([keyOf(EN.text), keyOf("Genesis 12:4"), keyOf(EN.text)]);
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys.filter((k) => !/^[A-Za-z0-9._-]{1,64}$/.test(k))).toEqual([]);
    const layer = ranges("social.highlights");
    layer.set([mark({ versionKey: keys[1]! }), mark({ versionKey: keys[2]! })]);
    expect(layer.status()).toEqual(["segment", "words"]);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("answers null for a selection that ends outside its segments, spans two columns, is only spaces or is over 50 parts", async () => {
    const { fake, selection } = await fakeReader();
    const header = document.body.appendChild(document.createElement("header"));
    header.textContent = "Texts Topics";
    const [a] = fake.renderSegments([{ ref: REF, texts: [EN] }], column());
    const [other] = fake.renderSegments([{ ref: REF, texts: [EN] }], column());
    const many = fake.renderSegments(
      Array.from({ length: 51 }, (_, i) => `Genesis 1:${i + 1}`),
      column(),
    );
    const select = (from: Text, start: number, to: Text, end: number) => {
      getSelection()!.setBaseAndExtent(from, start, to, end);
      return selection.get()?.length ?? null;
    };
    const head = header.firstChild as Text;
    expect(select(head, 0, head, 5)).toBeNull();
    expect(select(head, 0, textNode(a!), 5)).toBeNull();
    expect(select(textNode(a!), 0, textNode(other!), 5)).toBeNull();
    expect(select(textNode(a!), 3, textNode(a!), 4)).toBeNull();
    expect(select(textNode(many[0]!), 0, textNode(many[50]!), 3)).toBeNull();
    expect(select(textNode(many[1]!), 0, textNode(many[50]!), 3)).toBe(50);
    expect(select(textNode(a!), 0, textNode(a!), 3)).toBe(1);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("marks exactly the words where the text is the mark's, and the whole segment anywhere else", async () => {
    const { fake, selection, ranges } = await fakeReader();
    fake.renderSegments([{ ref: REF, texts: [EN, HE] }], column());
    fake.select([part({ start: 0, end: 3 })]);
    const text = document.body.textContent;
    const layer = ranges("social.highlights");
    const marks = [
      mark(),
      mark({ versionKey: keyOf("other words") }),
      mark({ lang: "he" }),
      mark({ end: EN.text.length + 1 }),
      mark({ ref: "Genesis 12:9" }),
    ];
    layer.set(marks);
    expect(layer.status()).toEqual(["words", "segment", "segment", "segment", "absent"]);
    expect(fake.markedRanges()).toEqual(marks.map((m, i) => ({ ...m, layer: "social.highlights", drawn: layer.status()[i] })));
    expect(document.body.textContent).toBe(text);
    expect(selection.get()).toEqual([part({ start: 0, end: 3 })]);
    fake.show({ lang: "he" });
    expect(layer.status()).toEqual(["segment", "segment", "segment", "segment", "absent"]);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("keeps a mark for a segment that comes later, and tells subscribers when the status changes, never inside set()", async () => {
    const { fake, ranges } = await fakeReader();
    const layer = ranges("social.highlights");
    const heard: string[] = [];
    layer.subscribe(() => heard.push(layer.status().join()));
    layer.set([mark()]);
    expect(heard).toEqual([]);
    await later();
    expect(heard).toEqual(["absent"]);
    const before = layer.status();
    layer.set([mark({ start: 0 })]);
    await later();
    expect(layer.status()).toBe(before);
    const [seg] = fake.renderSegments([{ ref: REF, texts: [EN, HE] }], column());
    await later();
    fake.show({ lang: "he" });
    await later();
    seg!.remove();
    await later();
    expect(heard).toEqual(["absent", "words", "segment", "absent"]);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("refuses what the reader refuses, in place, reports it once, and draws at most 400 marks", async () => {
    const { fake, ranges } = await fakeReader();
    fake.renderSegments([{ ref: REF, texts: [EN] }], column());
    const layer = ranges("social.highlights");
    const bad = [
      null,
      mark({ ref: "" }),
      mark({ ref: "x".repeat(201) }),
      mark({ lang: "<b>" }),
      mark({ versionKey: "a b" }),
      mark({ start: -1 }),
      mark({ start: 1.5 }),
      mark({ start: 16 }),
      mark({ end: 100_001 }),
      mark({ tone: "red" }),
    ] as SegmentRangeMark[];
    layer.set([...bad, mark({ tone: "#D04040" })]);
    expect(layer.status()).toEqual([...bad.map(() => "refused"), "words"]);
    expect(fake.markedRanges().map((m) => m.drawn)).toEqual(layer.status());
    layer.set("nope" as never);
    expect(layer.status()).toHaveLength(bad.length + 1);
    layer.set([...bad, ...Array.from({ length: 401 }, () => mark())]);
    expect(layer.status().filter((s) => s === "words")).toHaveLength(400);
    expect(layer.status().at(-1)).toBe("refused");
    const none = ranges("other.highlights");
    none.set([mark()]);
    expect([none.status(), fake.markedRanges().some((m) => m.layer === "other.highlights")]).toEqual([[], false]);
    ranges("Social.x");
    expect(fake.calls.report.map((r) => [r.kind, r.name])).toEqual([
      ["error", "ranges-marks-refused"],
      ["error", "ranges-layer-refused"],
    ]);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("keeps layers apart, closes a layer opened again, and dispose removes its marks", async () => {
    const { fake, ranges } = await fakeReader();
    const [seg] = fake.renderSegments([{ ref: REF, texts: [EN] }], column());
    const layers = () => fake.markedRanges().map((m) => `${m.layer} ${m.start}`);
    const first = ranges("social.highlights");
    const other = ranges("social.other");
    first.set([mark({ start: 1 })]);
    other.set([mark({ start: 2, versionKey: keyOf("other words") })]);
    expect(layers()).toEqual(["social.highlights 1", "social.other 2"]);
    const again = ranges("social.highlights");
    first.set([mark({ start: 3 })]);
    expect([first.status(), layers()]).toEqual([[], ["social.other 2"]]);
    first.dispose(); // a closed layer's handle does not touch the new one
    again.set([mark({ start: 4 })]);
    expect(layers()).toEqual(["social.other 2", "social.highlights 4"]);
    expect(seg!.hasAttribute("data-surface-marks")).toBe(true);
    other.dispose();
    again.dispose();
    expect([layers(), again.status(), seg!.getAttribute("style")]).toEqual([[], [], null]);
    expect(seg!.hasAttribute("data-surface-marks")).toBe(false);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-010
  it("draws with the browser's highlights, leaving the markup alone, and on the whole segment where there are none", async () => {
    const { fake, ranges } = await fakeReader();
    const highlights = new Map<string, Set<Range>>();
    vi.stubGlobal("CSS", { highlights });
    vi.stubGlobal(
      "Highlight",
      class extends Set<Range> {
        constructor(...ranges: Range[]) {
          super(ranges);
        }
      },
    );
    vi.stubGlobal(
      "CSSStyleSheet",
      class {
        replaceSync() {}
      },
    );
    Object.assign(document, { adoptedStyleSheets: [] });
    const [seg] = fake.renderSegments([{ ref: REF, texts: [HE, EN] }], column());
    const markup = document.body.innerHTML;
    const layer = ranges("social.highlights");
    const start = HE.text.indexOf("מְבָ");
    const end = HE.text.indexOf(" וּמְ");
    // both ends inside a letter's marks: the whole letters are drawn, and the mark is reported as it was given
    const given = mark({ lang: "he", versionKey: keyOf(HE.text), start: start + 1, end: end - 1 });
    layer.set([given, { ...given, tone: "#2040d0" }]);
    expect([...highlights.values()].map((h) => [...h].map(String))).toEqual([["מְבָ֣רְכֶ֔יךָ"], ["מְבָ֣רְכֶ֔יךָ"]]);
    expect(fake.markedRanges()[0]).toEqual({ ...given, layer: "social.highlights", drawn: "words" });
    expect(document.body.innerHTML).toBe(markup);
    vi.stubGlobal("CSS", {});
    layer.set([given]);
    expect([layer.status(), seg!.hasAttribute("data-surface-marks")]).toEqual([["segment"], true]);
    vi.stubGlobal("CSS", { highlights });
    layer.dispose();
    expect([highlights.size, document.body.innerHTML]).toEqual([0, markup]);
  });
});
