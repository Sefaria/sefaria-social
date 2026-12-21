// @vitest-environment jsdom
// Spec 063 AC-007: a shiur page lists its recordings and its pinned Claude assets, each opening (its signed shiur URL) in a new
// tab; a private or unknown shiur keeps the placeholder and says so.
// @feature FEED-077 Claude assets as post cards and on profile and shiur pages
// @feature SHIUR-014 A finished recording becomes a shiur its recorder finds on their profile and shares by link
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { SocialApiContext, SocialApiError, type SocialApi } from "~/features/api/social-api";
import { HostContext } from "~/features/host/host-context";
import { ShiurPage } from "./ShiurPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

const SHIUR = "11111111-2222-4333-8444-555555555555";
const REC = "22222222-2222-4333-8444-555555555555";
const ASSET = "33333333-2222-4333-8444-555555555555";

async function mount(el: ReactElement, api: Partial<SocialApi>, viewer: { id: number; name: string } | null = null) {
  const fake = createFakeHost(viewer ? { viewer } : {});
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

describe("spec 063: the shiur page", () => {
  // @ac 063/AC-007
  it("lists the shiur's recordings and pinned assets, and says when it is private or unknown", async () => {
    const shiur = vi.fn(async () => ({
      id: SHIUR,
      title: "Bereshit",
      visibility: "unlisted" as const,
      owner: { name: "Rav U", profileId: null },
      recordings: [{ id: REC, title: "Week 1", startedAt: "2026-11-27T00:00:00Z", durationMs: 1000 }],
      assets: [
        {
          assetId: ASSET,
          versionId: "v1",
          n: 1,
          title: "The Seven Days",
          description: "Creation, day by day.",
          refs: ["Genesis 1:1-5"],
          firstRef: "Genesis 1:1-5",
          position: 0,
          contentUrl: "https://assets.example.test/c/v1",
          shiurUrl: "https://assets.example.test/c/v1/shiur/grant",
        },
      ],
      createdAt: "2026-11-27T00:00:00Z",
      updatedAt: "2026-11-27T00:00:00Z",
    }));
    const box = await mount(createElement(ShiurPage, { shiurId: SHIUR }), { shiur });
    await vi.waitFor(() => expect(box.querySelector("h1")?.textContent).toBe("Bereshit"));
    expect(shiur).toHaveBeenCalledWith(SHIUR);
    expect(box.querySelector("[data-action=share]")?.textContent).toBe("Share"); // spec 079 AC-009
    const open = box.querySelector<HTMLAnchorElement>("[data-shiur-assets] [data-action=open-asset]")!;
    expect([
      box.querySelector(`[data-shiur-recording="${REC}"] a`)?.getAttribute("href"),
      box.querySelector(`[data-claude-asset="${ASSET}"]`)?.textContent?.includes("The Seven Days · version 1"),
      open.getAttribute("href"),
      open.target,
    ]).toEqual([`/social/rec/${REC}`, true, "https://assets.example.test/c/v1/shiur/grant", "_blank"]);

    const missing = await mount(createElement(ShiurPage, { shiurId: SHIUR }), {
      shiur: vi.fn(async () => {
        throw new SocialApiError(404, "shiur.not_found");
      }),
    });
    await vi.waitFor(() =>
      expect(missing.querySelector("[data-shiur-missing]")?.textContent).toBe("This shiur is private or does not exist."),
    );
  });
});

const notFound = () =>
  vi.fn(async () => {
    throw new SocialApiError(404, "shiur.not_found");
  });
const mineList = (visibility: "private" | "unlisted" | "public" = "private") =>
  vi.fn(async () => [
    {
      id: SHIUR,
      title: "My private shiur",
      createdAt: "2026-11-27T00:00:00Z",
      updatedAt: "2026-11-27T00:00:00Z",
      visibility,
      owner: { name: "Rachel", profileId: null },
      assets: [],
      recordings: [{ id: REC, title: "Week 1", startedAt: "2026-11-27T00:00:00Z", durationMs: 1000 }],
    },
  ]);

describe("spec 079: sharing a shiur and opening one's own private shiur", () => {
  // @ac 079/AC-009
  it("offers Share, and Copy link puts the shiur page's own address on the clipboard", async () => {
    const writeText = vi.fn(async (_link: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const shiur = vi.fn(async () => ({
      id: SHIUR,
      title: "Bereshit",
      visibility: "unlisted" as const,
      owner: { name: "Rav U", profileId: null },
      recordings: [],
      assets: [],
      createdAt: "2026-11-27T00:00:00Z",
      updatedAt: "2026-11-27T00:00:00Z",
    }));
    const box = await mount(createElement(ShiurPage, { shiurId: SHIUR }), { shiur });
    await vi.waitFor(() => expect(box.querySelector("[data-action=share]")).not.toBeNull());
    await act(async () => box.querySelector<HTMLButtonElement>("[data-action=share]")!.click());
    await act(async () => box.querySelector<HTMLButtonElement>("[data-share-item=copy]")!.click());
    expect(writeText.mock.calls.map((c) => new URL(c[0]).pathname)).toEqual([`/social/s/${SHIUR}`]);
  });

  // @ac 079/AC-011
  it("shows the owner their own private shiur, which the public read answers 404", async () => {
    const myShiurim = mineList();
    const box = await mount(
      createElement(ShiurPage, { shiurId: SHIUR }),
      { shiur: notFound(), myShiurim },
      { id: 7, name: "Rachel" },
    );
    await vi.waitFor(() => expect(box.querySelector("h1")?.textContent).toBe("My private shiur"));
    expect([
      myShiurim.mock.calls.length,
      box.querySelector("[data-shiur-missing]"),
      box.querySelector(`[data-shiur-recording="${REC}"] a`)?.getAttribute("href"),
      box.querySelector("[data-action=share]") !== null,
    ]).toEqual([1, null, `/social/rec/${REC}`, true]);
  });

  // @ac 079/AC-011
  it("keeps the not-found page for a signed-in viewer whose list lacks the shiur, and for a signed-out one", async () => {
    const other = vi.fn(async () => []);
    const signedIn = await mount(
      createElement(ShiurPage, { shiurId: SHIUR }),
      { shiur: notFound(), myShiurim: other },
      { id: 8, name: "Ben" },
    );
    await vi.waitFor(() =>
      expect(signedIn.querySelector("[data-shiur-missing]")?.textContent).toBe("This shiur is private or does not exist."),
    );
    expect(other).toHaveBeenCalledTimes(1);
    const myShiurim = mineList();
    const out = await mount(createElement(ShiurPage, { shiurId: SHIUR }), { shiur: notFound(), myShiurim });
    await vi.waitFor(() =>
      expect(out.querySelector("[data-shiur-missing]")?.textContent).toBe("This shiur is private or does not exist."),
    );
    expect([out.querySelector("h1")?.textContent, myShiurim.mock.calls.length]).toEqual(["Shiur", 0]);
  });

  // @ac 079/AC-011
  it("does not render an entry of the owner's list that lacks the fields the page shows", async () => {
    const broken = vi.fn(async () => [{ id: SHIUR, title: "No owner", createdAt: "x", visibility: "private", recordings: [] }]);
    const box = await mount(
      createElement(ShiurPage, { shiurId: SHIUR }),
      { shiur: notFound(), myShiurim: broken as unknown as SocialApi["myShiurim"] },
      { id: 7, name: "Rachel" },
    );
    await vi.waitFor(() => expect(broken).toHaveBeenCalledTimes(1));
    expect([
      box.querySelector("[data-social-page=shiur]")?.hasAttribute("data-shiur"),
      box.querySelector("h1")?.textContent,
    ]).toEqual([false, "Shiur"]);
  });
});
