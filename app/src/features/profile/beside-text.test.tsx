// @vitest-environment jsdom
// Spec 065: "Open beside the text" on the profile, own-asset and shiur lists opens the reader at the asset's first ref with the
// asset as panel 2 linked to the text. Modules load through import.meta.glob, so on a base without them the first assertion
// fails.
// @feature SHIUR-013 Open a Claude asset beside the text it covers, from the profile and shiur pages
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { SocialApiContext, type SocialApi } from "~/features/api/social-api";
import { HostContext } from "~/features/host/host-context";
import type * as AssetsModule from "./ClaudeAssets";
import type * as BesideModule from "./beside-text";
import type * as ShiurModule from "~/features/shiur/ShiurPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const besideModules = import.meta.glob<typeof BesideModule>("./beside-text.ts");
const assetModules = import.meta.glob<typeof AssetsModule>("./ClaudeAssets.tsx");
const shiurModules = import.meta.glob<typeof ShiurModule>("../shiur/ShiurPage.tsx");
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

const A = "0b6f8f7e-3f43-4a36-9b8e-7e1f6c2a9d10";
const P = "11111111-2222-4333-8444-555555555555";
const C = "22222222-2222-4333-8444-555555555555";
const V = "33333333-2222-4333-8444-555555555555";
const CONTENT = "https://assets.example.test/api/v1/claude-assets/content/";
const href = (version: string) => `/Genesis.1.1-5?a2=${A}@${version}&link=2-1`;

async function mount(el: ReactElement, api: Partial<SocialApi>, interfaceLang: "english" | "hebrew" = "english") {
  const fake = createFakeHost({ ui: { interfaceLang } });
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  await act(async () =>
    root.render(
      createElement(
        HostContext.Provider,
        { value: fake.host },
        createElement(SocialApiContext.Provider, { value: api as SocialApi }, el),
      ),
    ),
  );
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  return box;
}

const beside = (box: HTMLElement) => box.querySelector<HTMLAnchorElement>("[data-action=open-beside]");

const published = {
  id: A,
  title: "The Seven Days",
  description: "",
  refs: ["Genesis 1:1-5", "Genesis 1:6-8"],
  versionId: P,
  contentUrl: `${CONTENT}${P}`,
  publishedAt: "2026-11-27T00:00:00Z",
};

const mine = (manifestRefs: string[]) => ({
  id: A,
  title: "The Seven Days",
  description: "",
  lang: "en",
  sourceUrl: null,
  author: { name: "Me", profileId: null, verified: false },
  currentVersionId: C,
  publishedVersionId: null,
  publishedAt: null,
  versions: [{ id: C, n: 1, sha256: "a".repeat(64), bytes: 1, createdAt: "2026-11-27T00:00:00Z", contentUrl: `${CONTENT}${C}` }],
  manifest: {
    v: 1 as const,
    title: "The Seven Days",
    description: "",
    lang: "en",
    refs: manifestRefs.map((ref) => ({ ref, label: ref })),
  },
  createdAt: "2026-11-27T00:00:00Z",
  updatedAt: "2026-11-27T00:00:00Z",
  hidden: false,
});

describe("spec 065: open a Claude asset beside the text", () => {
  // @ac 065/AC-001
  it("links a profile's public asset to the reader at its first ref, the published version linked to the text", async () => {
    expect(besideModules["./beside-text.ts"], "beside-text exists").toBeDefined();
    const { besideTextHref, readerUrlRef } = await besideModules["./beside-text.ts"]!();
    expect([
      readerUrlRef("Genesis 1:30-2:2"),
      readerUrlRef("Rashi on Genesis 1:1:1"),
      readerUrlRef("Berakhot 2a:3"),
      besideTextHref(null, A, P),
      besideTextHref("Genesis 1:1-5", A, null),
    ]).toEqual(["Genesis.1.30-2.2", "Rashi_on_Genesis.1.1.1", "Berakhot.2a.3", null, null]);

    const { ProfileAssets } = await assetModules["./ClaudeAssets.tsx"]!();
    const box = await mount(createElement(ProfileAssets, { profileId: "p1" }), {
      profileAssets: vi.fn(async () => [published]),
    });
    await vi.waitFor(() => expect(beside(box)).not.toBeNull());
    const link = beside(box)!;
    expect([link.getAttribute("href"), link.target, link.textContent]).toEqual([href(P), "", "Open beside the text"]);
  });

  // @ac 065/AC-002
  it("links one's own asset at its current version and first manifest ref, and shows no link without a ref", async () => {
    const { OwnAssets } = await assetModules["./ClaudeAssets.tsx"]!();
    const box = await mount(createElement(OwnAssets), { myAssets: vi.fn(async () => [mine(["Genesis 1:1-5"])]) as never });
    await vi.waitFor(() => expect(box.querySelector("[data-own-asset]")).not.toBeNull());
    expect(beside(box)?.getAttribute("href")).toBe(href(C));

    const none = await mount(createElement(OwnAssets), { myAssets: vi.fn(async () => [mine([])]) as never });
    await vi.waitFor(() => expect(none.querySelector("[data-own-asset]")).not.toBeNull());
    expect(beside(none)).toBeNull();
  });

  // @ac 065/AC-003
  it("links a shiur's pinned asset at its pinned version", async () => {
    const { ShiurPage } = await shiurModules["../shiur/ShiurPage.tsx"]!();
    const shiur = vi.fn(async () => ({
      id: "s1",
      title: "Bereshit",
      visibility: "unlisted" as const,
      owner: { name: "Rav U", profileId: null },
      recordings: [],
      assets: [
        {
          assetId: A,
          versionId: V,
          n: 1,
          title: "The Seven Days",
          description: "",
          refs: ["Genesis 1:1-5"],
          firstRef: "Genesis 1:1-5",
          position: 0,
          contentUrl: `${CONTENT}${V}`,
          shiurUrl: null,
        },
      ],
      createdAt: "2026-11-27T00:00:00Z",
      updatedAt: "2026-11-27T00:00:00Z",
    }));
    const box = await mount(createElement(ShiurPage, { shiurId: "s1" }), { shiur });
    await vi.waitFor(() => expect(box.querySelector("[data-shiur-assets]")).not.toBeNull());
    expect(beside(box)?.getAttribute("href")).toBe(href(V));
  });

  // @ac 065/AC-004
  it("names the link after the asset, in English and in Hebrew", async () => {
    const { ProfileAssets } = await assetModules["./ClaudeAssets.tsx"]!();
    const en = await mount(createElement(ProfileAssets, { profileId: "p1" }), {
      profileAssets: vi.fn(async () => [published]),
    });
    await vi.waitFor(() => expect(beside(en)).not.toBeNull());
    expect(beside(en)!.getAttribute("aria-label")).toBe("Open The Seven Days beside the text");

    const he = await mount(
      createElement(ProfileAssets, { profileId: "p1" }),
      { profileAssets: vi.fn(async () => [published]) },
      "hebrew",
    );
    await vi.waitFor(() => expect(beside(he)).not.toBeNull());
    expect([beside(he)!.textContent, beside(he)!.getAttribute("aria-label")]).toEqual([
      "פתיחה לצד הטקסט",
      "פתיחת The Seven Days לצד הטקסט",
    ]);
  });
});
