// @vitest-environment jsdom
// Spec 114: the shiur page while Sefaria stores the pinned assets: one that cannot be opened stands in its place and says why, and
// one whose page loads content from outside Sefaria says so before it is opened, in English and Hebrew.
// @feature SHIUR-017 A shiur pins assets that Sefaria stores
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { SocialApiContext, SocialApiError, type Shiur, type SocialApi } from "~/features/api/social-api";
import { HostContext } from "~/features/host/host-context";
import { ShiurPage } from "./ShiurPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

const uuid = (n: number) => `1c7f6a2e-3c1d-4e5f-8a9b-${n.toString(16).padStart(12, "0")}`;
const S = uuid(1);
const NOTICE = {
  english: "This page loads content from outside Sefaria.",
  hebrew: "הדף הזה טוען תוכן מחוץ לספריא.",
};
const GONE = { english: "This asset is no longer available.", hebrew: "הנכס הזה כבר לא זמין." };
const NOT_NOW = { english: "This asset cannot be opened right now.", hebrew: "לא ניתן לפתוח את הנכס הזה כרגע." };
type Lang = keyof typeof NOTICE;
const LANGS: Lang[] = ["english", "hebrew"];

const asset = (position: number, title: string, over: Partial<Shiur["assets"][number]> = {}): Shiur["assets"][number] => ({
  assetId: uuid(10 + position),
  versionId: uuid(20 + position),
  n: 1,
  title,
  description: "",
  refs: ["Genesis 1:1-5"],
  firstRef: "Genesis 1:1-5",
  position,
  contentUrl: `https://assets.example.test/${uuid(20 + position)}`,
  shiurUrl: null,
  ...over,
});
type Unavailable = NonNullable<Shiur["unavailableAssets"]>[number];
const unavailable = (position: number, reason: Unavailable["reason"], title: string | null): Unavailable => ({
  assetId: uuid(10 + position),
  versionId: uuid(20 + position),
  position,
  reason,
  title,
});
const shiurWith = (over: Partial<Shiur>): Shiur => ({
  id: S,
  title: "Bereshit",
  visibility: "unlisted",
  owner: { name: "Rav U", profileId: null },
  recordings: [],
  assets: [],
  createdAt: "2026-01-02T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
  ...over,
});

async function mount(api: Partial<SocialApi>, interfaceLang: Lang = "english") {
  const fake = createFakeHost({ ui: { interfaceLang }, viewer: { id: 7, name: "Test Owner" } });
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  const page = createElement(ShiurPage, { shiurId: S });
  await act(async () =>
    root.render(
      createElement(
        HostContext.Provider,
        { value: fake.host },
        createElement(SocialApiContext.Provider, { value: api as SocialApi }, page),
      ),
    ),
  );
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  return box;
}
const open = (over: Partial<Shiur>, lang?: Lang) => mount({ shiur: async () => shiurWith(over) }, lang);
const cards = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>("[data-shiur-assets] li")];
/** The text of each paragraph of a card. */
const lines = (card: HTMLElement) => [...card.querySelectorAll("p")].map((p) => p.textContent);

describe("spec 114: an asset of a shiur that cannot be opened", () => {
  // @ac 114/AC-003
  it("shows one that is gone in its place, with no title and nothing to open", async () => {
    for (const lang of LANGS) {
      const box = await open(
        { assets: [asset(0, "First"), asset(2, "Third")], unavailableAssets: [unavailable(1, "gone", null)] },
        lang,
      );
      const [first, gone, third, ...more] = cards(box);
      expect([first && lines(first)[0]?.startsWith("First"), gone && lines(gone), more.length], lang).toEqual([
        true,
        [GONE[lang]],
        0,
      ]);
      expect(lines(third!)[0]).toMatch(/^Third/);
      expect(gone!.querySelector("a, button, iframe"), lang).toBeNull();
      expect(gone!.outerHTML).not.toMatch(/assets\.example|https?:/);
    }
  });

  // @ac 114/AC-003
  it("does not show the title of one that is gone, even if the answer has it", async () => {
    const box = await open({ unavailableAssets: [unavailable(0, "gone", "Made private")] });
    expect(cards(box).map(lines)).toEqual([[GONE.english]]);
    expect(box.innerHTML).not.toContain("Made private");
  });

  // @ac 114/AC-004
  it("shows the kept title of one that Sefaria cannot give right now, and nothing to open", async () => {
    for (const lang of LANGS) {
      const box = await open(
        {
          assets: [asset(1, "Second")],
          unavailableAssets: [unavailable(0, "source_unavailable", "The Seven Days"), unavailable(2, "source_unavailable", null)],
        },
        lang,
      );
      const [kept, , untitled, ...more] = cards(box);
      expect([kept && lines(kept), untitled && lines(untitled), more.length], lang).toEqual([
        ["The Seven Days", NOT_NOW[lang]],
        [NOT_NOW[lang]],
        0,
      ]);
      expect(kept!.querySelector("p")!.getAttribute("dir")).toBe("auto");
      for (const card of [kept!, untitled!]) {
        expect(card.querySelector("a, button, iframe"), lang).toBeNull();
        expect(card.outerHTML).not.toMatch(/assets\.example|https?:/);
      }
    }
  });

  // @ac 114/AC-004
  it("shows them to the owner of a private shiur too, which only their own list answers", async () => {
    const mine = shiurWith({
      visibility: "private",
      unavailableAssets: [unavailable(0, "source_unavailable", "The Seven Days"), unavailable(1, "gone", null)],
    });
    const box = await mount({
      shiur: async () => {
        throw new SocialApiError(404, "shiur.not_found");
      },
      myShiurim: async () => [mine],
    });
    await vi.waitFor(() => expect(box.querySelector("h1")?.textContent).toBe("Bereshit"));
    expect(cards(box).map(lines)).toEqual([["The Seven Days", NOT_NOW.english], [GONE.english]]);
  });

  // @ac 114/AC-004
  it("shows one with a reason it does not know as one that cannot be opened right now, without its title", async () => {
    for (const reason of ["under_review", 7, undefined]) {
      const unknown = { ...unavailable(1, "gone", "Kept title"), reason } as unknown as Unavailable;
      const box = await open({ assets: [asset(0, "First")], unavailableAssets: [unknown] });
      expect(cards(box).map(lines), String(reason)).toEqual([["First · version 1"], [NOT_NOW.english]]);
      expect(box.innerHTML).not.toContain("Kept title");
    }
  });

  it("does not render an answer with a field of another type, whichever answer it came from", async () => {
    const wrong = [
      { unavailableAssets: [{ ...unavailable(0, "gone", null), position: "first" }] },
      { unavailableAssets: [{ ...unavailable(0, "gone", null), title: 7 }] },
      { assets: [{ ...asset(0, "First"), outsideContent: "https://outside.example" }] },
      { assets: [{ ...asset(0, "First"), title: null }] },
      { owner: null },
      { recordings: "none" },
    ] as unknown as Partial<Shiur>[];
    for (const over of wrong) {
      const myShiurim = vi.fn(async () => [shiurWith(over)]);
      const answered = await open(over);
      const own = await mount({
        shiur: async () => {
          throw new SocialApiError(404, "shiur.not_found");
        },
        myShiurim,
      });
      await vi.waitFor(() => expect(myShiurim).toHaveBeenCalledTimes(1));
      await act(async () => void (await myShiurim.mock.results[0]!.value));
      for (const box of [answered, own])
        expect([box.querySelector("[data-shiur]"), box.querySelector("h1")?.textContent], JSON.stringify(over)).toEqual([
          null,
          "Shiur",
        ]);
    }
  });
});

describe("spec 114: content from outside Sefaria", () => {
  // @ac 114/AC-011
  it("says on the asset's card, before anything that opens it, that the page loads content from outside Sefaria", async () => {
    for (const lang of LANGS) {
      const box = await open({ assets: [asset(0, "First", { outsideContent: true }), asset(1, "Second")] }, lang);
      const [marked, plain] = cards(box);
      const notice = [...marked!.querySelectorAll("p")].find((p) => p.textContent === NOTICE[lang]);
      expect(notice?.textContent, lang).toBe(NOTICE[lang]);
      expect(notice!.id).not.toBe("");
      const openers = [...marked!.querySelectorAll("[data-action=open-asset], [data-action=open-beside]")];
      expect(openers).toHaveLength(2);
      for (const link of openers) {
        expect(link.getAttribute("aria-describedby"), lang).toBe(notice!.id);
        expect(notice!.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      }
      expect(plain!.textContent).not.toContain(NOTICE[lang]);
      expect(plain!.querySelector("[aria-describedby]"), lang).toBeNull();
    }
  });

  it("says nothing about it, of either kind, on an asset with no report", async () => {
    const box = await open({ assets: [asset(0, "First")] });
    expect(cards(box).map(lines)).toEqual([["First · version 1"]]);
  });
});
