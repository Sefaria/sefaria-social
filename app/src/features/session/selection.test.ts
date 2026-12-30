import { describe, expect, it, vi } from "vitest";
import type { SurfaceHost } from "@sefaria-social/host-contract";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";

const mods = import.meta.glob<typeof import("./selection")>("./selection.ts");
async function load() {
  const mod = await mods["./selection.ts"]?.();
  expect(mod, "app/src/features/session/selection.ts exists").toBeDefined();
  return mod!;
}

const part = { ref: "Genesis 12:3", lang: "he", versionKey: "k1", start: 4, end: 9 };

describe("the reader's selection, for the room (spec 112)", () => {
  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-002
  it("answers the reader's parts as positions, two for a segment in two languages, and says when they change", async () => {
    const { selectionSource } = await load();
    const fake = createFakeHost();
    const source = selectionSource(fake.host)!;
    const changed = vi.fn();
    const off = source.subscribe(changed);
    const both = [part, { ...part, lang: "en", versionKey: "k2" }];
    fake.select(both.map((p) => ({ ...p, text: "bless" })));
    expect(source.get()).toEqual(both);
    expect(changed).toHaveBeenCalled();
    off();
    changed.mockClear();
    fake.select(null);
    expect(changed).toHaveBeenCalledTimes(0);
  });

  // @ac 112/AC-007
  it("answers null when nothing in the text is selected, and reports nothing", async () => {
    const { selectionSource } = await load();
    const fake = createFakeHost();
    const source = selectionSource(fake.host)!;
    expect(source.get()).toBeNull();
    fake.select([part]);
    fake.select(null);
    expect(source.get()).toBeNull();
    expect(fake.calls.report).toEqual([]);
  });

  // @ac 112/AC-008
  it("answers null for what breaks the contract, with one report that holds none of it", async () => {
    const { selectionSource } = await load();
    const fake = createFakeHost();
    const source = selectionSource(fake.host)!;
    fake.select([{ ...part, start: 9, end: 4 }]);
    expect(source.get()).toBeNull();
    fake.select([]);
    expect(source.get()).toBeNull();
    expect(fake.calls.report).toEqual([{ kind: "error", name: "selection_invalid" }]);
    fake.select([part]);
    expect(source.get()).toEqual([part]);
  });

  // @ac 112/AC-008
  it("survives a reader whose selection throws, with one report", async () => {
    const { selectionSource } = await load();
    const fake = createFakeHost();
    const broken = () => {
      throw new Error("broken");
    };
    const host: SurfaceHost = {
      ...fake.host,
      reader: { ...fake.host.reader, selection: { get: broken, subscribe: broken } },
    };
    const source = selectionSource(host)!;
    expect(source.get()).toBeNull();
    source.subscribe(() => undefined)();
    expect(fake.calls.report).toEqual([{ kind: "error", name: "selection_invalid" }]);
  });

  // @ac 112/AC-009
  it("is null, and reports nothing, on a reader without both new members", async () => {
    const { selectionSource } = await load();
    const older = createFakeHost({ highlightsSupported: false });
    expect(selectionSource(older.host)).toBeNull();
    const now = createFakeHost();
    const { ranges: _ranges, ...segments } = now.host.reader.segments!;
    const half: SurfaceHost = { ...now.host, reader: { ...now.host.reader, segments } };
    expect(selectionSource(half)).toBeNull();
    expect([...older.calls.report, ...now.calls.report]).toEqual([]);
  });
});
