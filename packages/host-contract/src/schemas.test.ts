// The runtime schemas guard every value that crosses the contract (plan 4.2). Loaded through import.meta.glob so each test
// fails on an assertion, not an import, where the module does not exist (prove-red).
import { describe, expect, it } from "vitest";

const modules = import.meta.glob<typeof import("./schemas")>("./schemas.ts");
async function load() {
  const mod = await modules["./schemas.ts"]?.();
  expect(mod, "packages/host-contract/src/schemas.ts exists").toBeDefined();
  return mod!;
}

describe("SurfaceHost 1.2 (spec 036)", () => {
  // @feature HOST-008 SurfaceHost 1.2 chrome insets for the call window
  // @ac 036/AC-001
  it("keeps 1.2's optional ui.chrome in the pinned contract (now 1.4), and checks inset values at run time", async () => {
    const m = await load();
    const { SURFACE_HOST_CONTRACT } = await import("./contract");
    expect(SURFACE_HOST_CONTRACT).toEqual({ major: 1, minor: 4 });
    const insets = (m as unknown as { chromeInsetsSchema?: { safeParse(v: unknown): { success: boolean } } }).chromeInsetsSchema;
    expect(insets, "chromeInsetsSchema is exported").toBeDefined();
    expect(insets!.safeParse({ top: 60, inlineStart: 0, inlineEnd: 420, bottom: 0 }).success).toBe(true);
    for (const bad of [
      { top: -1, inlineStart: 0, inlineEnd: 0, bottom: 0 },
      { top: Infinity, inlineStart: 0, inlineEnd: 0, bottom: 0 },
      { top: 1 },
      null,
    ])
      expect(insets!.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    const fn = () => undefined;
    const ui = { interfaceLang: "english", theme: "light", subscribe: fn };
    const shape = m.surfaceHostShapeSchema.shape.ui;
    expect(shape.safeParse(ui).success, "1.1 ui without chrome").toBe(true);
    expect(shape.safeParse({ ...ui, chrome: { get: fn, subscribe: fn } }).success, "1.2 ui with chrome").toBe(true);
    expect(shape.safeParse({ ...ui, chrome: { get: 1 } }).success, "a malformed chrome").toBe(false);
  });
});

describe("contract schemas", () => {
  // @feature HOST-001 Pinned SurfaceHost contract with runtime schemas
  // @ac 001/AC-001
  it("accepts a valid snapshot and refuses one that is foreign, carries ctx, or leaves the site", async () => {
    const { readerSnapshotSchema } = await load();
    const ok = { v: 1, url: "/Genesis.1.3?lang=bi", nav: { panel: "p0" }, slices: { scroll: { v: 1, value: { y: 2 } } } };
    expect(readerSnapshotSchema.safeParse(ok).success).toBe(true);
    const bad = [
      { ...ok, v: 2 },
      { ...ok, url: "/Genesis.1?ctx=social.room.abcdefgh" },
      { ...ok, url: "//evil.example/x" },
      { ...ok, url: "https://evil.example/x" },
      { ...ok, slices: { scroll: { value: 1 } } },
      "not an object",
    ];
    expect(bad.map((b) => readerSnapshotSchema.safeParse(b).success)).toEqual([false, false, false, false, false, false]);
  });

  // @feature HOST-001 Pinned SurfaceHost contract with runtime schemas
  // @ac 001/AC-001
  it("checks the host's shape and major version, the location, the viewer and the ctx grammar", async () => {
    const s = await load();
    expect(s.contractVersionSchema.safeParse({ major: 1, minor: 7 }).success).toBe(true);
    expect(s.contractVersionSchema.safeParse({ major: 2, minor: 0 }).success).toBe(false);
    expect(s.hostLocationSchema.safeParse({ pathname: "/social", search: "?a=1", hash: "", state: null }).success).toBe(true);
    expect(s.hostLocationSchema.safeParse({ pathname: "social", search: "a=1", hash: "", state: null }).success).toBe(false);
    expect(s.viewerSchema.safeParse(null).success).toBe(true);
    expect(s.viewerSchema.safeParse({ id: 0, name: "" }).success).toBe(false);
    expect(["social.room.abcdefgh", "x.y"].map((v) => s.readerContextSchema.safeParse(v).success)).toEqual([true, true]);
    expect(["Social.room.x", "social", "social.", "a.b c"].map((v) => s.readerContextSchema.safeParse(v).success)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(s.surfaceHostShapeSchema.safeParse({ contract: { major: 1, minor: 0 } }).success).toBe(false);
  });

  // @feature HOST-001 Pinned SurfaceHost contract with runtime schemas
  // @ac 001/AC-001
  it("accepts the reader's empty apiOrigin and relayOrigin (not configured) and still refuses a value that is not a URL", async () => {
    const { hostConfigSchema } = await load();
    const ok = (apiOrigin: string, relayOrigin: string) =>
      hostConfigSchema.safeParse({ apiOrigin, relayOrigin, environment: "local" }).success;
    // the contract types both as string, and the reader passes "" when PUBLIC_SOCIAL_API_ORIGIN or _RELAY_ORIGIN is unset
    expect([
      ok("", ""),
      ok("https://social.example", ""),
      ok("", "wss://relay.example"),
      ok("http://localhost:3200", "ws://localhost:8787"),
    ]).toEqual([true, true, true, true]);
    expect([ok("not a url", ""), ok("", "relay"), ok(" ", "")]).toEqual([false, false, false]);
  });
});

// @ac 068/AC-001
describe("SurfaceHost 1.3 decoration values (spec 068)", () => {
  // @feature HOST-010 SurfaceHost 1.3: decorations beside the reader's segments
  // @ac 068/AC-001
  it("checks a layer id and the refs social sends before they reach the reader", async () => {
    const { SURFACE_HOST_CONTRACT } = await import("./contract");
    expect(SURFACE_HOST_CONTRACT).toEqual({ major: 1, minor: 4 });
    const s = (await load()) as unknown as Record<string, { safeParse(x: unknown): { success: boolean } }>;
    expect(s.segmentLayerIdSchema, "schemas.ts has segmentLayerIdSchema").toBeDefined();
    const ok = (k: string, x: unknown) => s[k]!.safeParse(x).success;
    expect([
      ok("segmentLayerIdSchema", "social.presence"),
      ok("segmentLayerIdSchema", "presence"),
      ok("segmentLayerIdSchema", "Social.X"),
    ]).toEqual([true, false, false]);
    expect(ok("segmentRefsSchema", ["Genesis 12:3", "Rashi on Genesis 1:1:2"])).toBe(true);
    expect(ok("segmentRefsSchema", ["Genesis\u000012:3"])).toBe(false);
    expect(ok("segmentRefsSchema", ["x".repeat(201)])).toBe(false);
    expect(
      ok(
        "segmentRefsSchema",
        Array.from({ length: 501 }, (_, i) => `Psalms ${i}`),
      ),
    ).toBe(false);
  });
});

describe("SurfaceHost 1.4 selection and range values (spec 112)", () => {
  type Schema = { safeParse(x: unknown): { success: boolean; data?: unknown } };
  const part = { ref: "Genesis 12:3", lang: "he", versionKey: "p1-2s-abc.D_9", start: 4, end: 17 };
  const mark = { ...part, tone: "#7a5cc0" };
  const badParts = [
    null,
    { ...part, ref: "" },
    { ...part, ref: "x".repeat(201) },
    { ...part, ref: "Genesis\u000012:3" },
    { ...part, lang: "" },
    { ...part, lang: "x".repeat(17) },
    { ...part, lang: "<b>" },
    { ...part, versionKey: "" },
    { ...part, versionKey: "k".repeat(65) },
    { ...part, versionKey: "in the beginning" },
    { ...part, start: -1 },
    { ...part, start: 4.5 },
    { ...part, start: "4" },
    { ...part, start: 17 },
    { ...part, start: 18 },
    { ...part, end: 100_001 },
    { ref: part.ref, lang: part.lang, start: 4, end: 17 },
  ];

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-001
  it("checks what the reader reports as selected: null or 1 to 50 parts by the contract's rules, and no other field", async () => {
    const schema = ((await load()) as unknown as { segmentSelectionSchema?: Schema }).segmentSelectionSchema;
    expect(schema, "schemas.ts has segmentSelectionSchema").toBeDefined();
    const ok = (x: unknown) => schema!.safeParse(x).success;
    expect(schema!.safeParse(null)).toEqual({ success: true, data: null });
    const widest = { ref: "x".repeat(200), lang: "x".repeat(16), versionKey: "k".repeat(64), start: 0, end: 100_000 };
    expect(schema!.safeParse([part, widest])).toEqual({ success: true, data: [part, widest] });
    expect(schema!.safeParse([{ ...part, text: "the words" }]).data, "words are not kept").toEqual([part]);
    expect([ok(Array(50).fill(part)), ok(Array(51).fill(part)), ok([]), ok(undefined), ok(part)]).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    for (const bad of badParts) expect(ok([part, bad]), JSON.stringify(bad)).toBe(false);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-001
  it("checks the marks social sends: at most 400, each a part with a #rrggbb tone, and the range layer's id", async () => {
    const s = (await load()) as unknown as Record<string, Schema | undefined>;
    expect(s.segmentRangeMarksSchema, "schemas.ts has segmentRangeMarksSchema").toBeDefined();
    const ok = (x: unknown) => s.segmentRangeMarksSchema!.safeParse(x).success;
    expect([ok([]), ok([mark, { ...mark, tone: "#7A5CC0" }]), ok(Array(400).fill(mark)), ok(Array(401).fill(mark))]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    for (const bad of badParts) expect(ok([bad && { ...bad, tone: mark.tone }]), JSON.stringify(bad)).toBe(false);
    for (const tone of [undefined, "", "red", "7a5cc0", "#7a5", "#7a5cc080", "#7a5cc0;x"])
      expect(ok([{ ...mark, tone }]), String(tone)).toBe(false);
    const id = (x: unknown) => s.segmentRangeLayerIdSchema!.safeParse(x).success;
    expect([id("social.highlights"), id("highlights"), id("other.highlights"), id(`social.${"x".repeat(58)}`)]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-001
  it("checks the range layer the reader hands back, and how it says each mark is drawn", async () => {
    const s = (await load()) as unknown as Record<string, Schema | undefined>;
    expect(s.segmentRangeLayerSchema, "schemas.ts has segmentRangeLayerSchema").toBeDefined();
    const fn = () => undefined;
    const layer = { set: fn, status: fn, subscribe: fn, dispose: fn };
    expect(s.segmentRangeLayerSchema!.safeParse(layer).success).toBe(true);
    for (const member of Object.keys(layer))
      expect(s.segmentRangeLayerSchema!.safeParse({ ...layer, [member]: undefined }).success, `without ${member}`).toBe(false);
    const status = (x: unknown) => s.segmentRangeStatusesSchema!.safeParse(x).success;
    expect([status([]), status(["words", "segment", "absent", "refused"]), status(["drawn"]), status(null)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  // @feature HOST-013 SurfaceHost 1.4: the viewer's selection, and marks on words inside segments
  // @ac 112/AC-001
  it("accepts a reader with both members, with either, and a 1.3 reader with neither, and refuses a malformed one", async () => {
    const { shape } = (await load()).surfaceHostShapeSchema;
    const fn = () => undefined;
    const reader = {
      state: { getSnapshot: fn, applySnapshot: fn, subscribe: fn, onLocalInput: fn },
      commands: { current: fn, go: fn, href: fn, canonicalize: fn },
      context: { get: fn, subscribe: fn },
      segments: { layer: fn },
    };
    const ok = (more: object) => shape.reader.safeParse({ ...reader, ...more }).success;
    const ranges = { segments: { layer: fn, ranges: fn } };
    const selection = { selection: { get: fn, subscribe: fn } };
    expect(
      [ok({ segments: { layer: fn, ranges: 1 } }), ok({ selection: { get: fn } }), ok({ selection: null })],
      "malformed",
    ).toEqual([false, false, false]);
    expect([ok({}), ok(ranges), ok(selection), ok({ ...ranges, ...selection })]).toEqual([true, true, true, true]);
    expect(shape.contract.safeParse({ major: 1, minor: 3 }).success, "a 1.3 reader").toBe(true);
  });
});
