// @vitest-environment jsdom
// Spec 078 in the surface: a profile lists the person's public shiurim, and the viewer's own page all of theirs with a labelled
// choice of who can see each (AC-004); the shiur page offers Share with its own address (AC-005); the choice works by keyboard
// and is labelled in Hebrew (AC-007).
// @feature SHIUR-014 A recorded session becomes a shiur that its recorder finds on their profile, shares by link, and anyone replays
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { SocialApiContext, type Shiur, type SocialApi } from "~/features/api/social-api";
import { HostContext } from "~/features/host/host-context";
import { ShiurPage } from "~/features/shiur/ShiurPage";
import type * as ShiurimModule from "~/features/profile/Shiurim";

// Loaded through import.meta.glob: on a base without the module, each test fails on its first assertion (prove-red).
const shiurimModules = import.meta.glob<typeof ShiurimModule>("../features/profile/Shiurim.tsx");
let profileShiurim: Partial<typeof ShiurimModule> = {};
beforeAll(async () => {
  profileShiurim = (await shiurimModules["../features/profile/Shiurim.tsx"]?.()) ?? {};
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

const PROFILE = "11111111-2222-4333-8444-000000000001";
const PUBLIC = "11111111-2222-4333-8444-000000000002";
const UNLISTED = "11111111-2222-4333-8444-000000000003";
const REC = "11111111-2222-4333-8444-000000000004";

const shiur = (id: string, title: string, visibility: Shiur["visibility"]): Shiur => ({
  id,
  title,
  visibility,
  owner: { name: "Rav Avi", profileId: PROFILE },
  recordings: [{ id: REC, title, startedAt: "2026-12-14T18:00:00Z", durationMs: 65_000 }],
  assets: [],
  createdAt: "2026-12-14T18:00:00Z",
  updatedAt: "2026-12-14T18:00:00Z",
});

async function mount(el: ReactElement, api: Partial<SocialApi>, interfaceLang: "english" | "hebrew" = "english") {
  const fake = createFakeHost({ ui: { interfaceLang, theme: "light" } });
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

// The components are looked up at run time, so on a base without them the test fails on its first assertion.
const component = (name: string) =>
  (profileShiurim as Record<string, unknown>)[name] as (p: Record<string, unknown>) => ReactElement;

describe("spec 078: shiurim on a profile and Share", () => {
  // @ac 078/AC-004
  it("lists a person's public shiurim, and on the viewer's own page every shiur with who can see it", async () => {
    expect(typeof component("ProfileShiurim"), "ProfileShiurim exists").toBe("function");
    const profileShiurimApi = vi.fn(async () => [shiur(PUBLIC, "Bava Metzia 21", "public")]);
    const pub = await mount(createElement(component("ProfileShiurim"), { profileId: PROFILE }), {
      profileShiurim: profileShiurimApi,
    });
    await vi.waitFor(() => expect(pub.querySelector("#profile-shiurim")?.textContent).toBe("Shiurim"));
    expect(profileShiurimApi).toHaveBeenCalledWith(PROFILE);
    expect([...pub.querySelectorAll("[data-profile-shiur] a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Bava Metzia 21", `/social/s/${PUBLIC}`],
    ]);
    expect(pub.querySelector("[data-profile-shiur]")?.textContent).toContain("1:05");

    const updateShiur = vi.fn(async (id: string, change: { visibility?: Shiur["visibility"] }) => ({
      ...shiur(id, "Week 2", "unlisted"),
      visibility: change.visibility!,
    }));
    const own = await mount(createElement(component("OwnShiurim"), {}), {
      myShiurim: async () => [shiur(UNLISTED, "Week 2", "unlisted")],
      updateShiur,
    });
    await vi.waitFor(() => expect(own.querySelector("#own-shiurim")?.textContent).toBe("Your shiurim"));
    const select = own.querySelector<HTMLSelectElement>("[data-shiur-visibility]")!;
    expect([
      own.querySelector(`label[for="${select.id}"]`)?.textContent,
      select.value,
      [...select.options].map((o) => o.textContent),
    ]).toEqual(["Who can see \u2068“Week 2”\u2069", "unlisted", ["Only me", "Anyone with the link", "Public on my profile"]]);
    await act(async () => {
      select.value = "public";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => expect(own.querySelector("[data-own-shiur]")?.getAttribute("data-visibility")).toBe("public"));
    expect(updateShiur).toHaveBeenCalledWith(UNLISTED, { visibility: "public" });
    expect(own.querySelector("[data-own-shiur] [role=status]")?.textContent).toBe("Saved.");

    updateShiur.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      select.value = "private";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() =>
      expect(own.querySelector("[data-own-shiur] [role=alert]")?.textContent).toBe("Could not change who can see it."),
    );
  });

  // @ac 078/AC-005
  it("offers Share on the shiur page with the shiur's own address", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const box = await mount(createElement(ShiurPage, { shiurId: PUBLIC }), {
      shiur: async () => shiur(PUBLIC, "Bava Metzia 21", "unlisted"),
    });
    await vi.waitFor(() => expect(box.querySelector("h1")?.textContent).toBe("Bava Metzia 21"));
    const share = box.querySelector<HTMLButtonElement>("[data-action=share]");
    expect(share?.tagName, "a Share button").toBe("BUTTON");
    await act(async () => share!.click());
    await act(async () => box.querySelector<HTMLButtonElement>("[data-share-item=copy]")!.click());
    expect(writeText).toHaveBeenCalledWith(new URL(`/social/s/${PUBLIC}`, window.location.origin).toString());
  });

  // @ac 078/AC-007
  it("labels the visibility choice in Hebrew and keeps it a native, focusable select", async () => {
    expect(typeof component("OwnShiurim"), "OwnShiurim exists").toBe("function");
    const own = await mount(
      createElement(component("OwnShiurim"), {}),
      { myShiurim: async () => [shiur(UNLISTED, "שבוע ב", "unlisted")], updateShiur: vi.fn() },
      "hebrew",
    );
    await vi.waitFor(() => expect(own.querySelector("#own-shiurim")?.textContent).toBe("השיעורים שלך"));
    const select = own.querySelector<HTMLSelectElement>("[data-shiur-visibility]")!;
    select.focus();
    expect([
      document.activeElement === select,
      own.querySelector(`label[for="${select.id}"]`)?.textContent,
      [...select.options].map((o) => o.textContent),
    ]).toEqual([true, "מי יכול לראות את \u2068„שבוע ב”\u2069", ["רק אני", "כל מי שיש לו את הקישור", "ציבורי בפרופיל שלי"]]);
  });
});
