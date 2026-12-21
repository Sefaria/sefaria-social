// @vitest-environment jsdom
// Spec 079 AC-006..AC-008, AC-012 (profile part): a profile lists a person's public shiurim; the owner sees all of theirs with a
// visibility choice that saves at once, moves the shiur in or out of "Shiurim", puts the choice back when the save fails, and
// says so in a polite live region. Modules load through import.meta.glob so that, before the component exists, the first
// assertion fails.
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { SocialApiContext, SocialApiError, type SocialApi } from "~/features/api/social-api";
import { HostContext } from "~/features/host/host-context";
import type * as ModuleUnderTest from "./ProfileShiurim";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const modules = import.meta.glob<typeof ModuleUnderTest>("./ProfileShiurim.tsx");
async function load() {
  expect(modules["./ProfileShiurim.tsx"], "ProfileShiurim exists").toBeDefined();
  return modules["./ProfileShiurim.tsx"]!();
}
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

const P = "0b6f8f7e-3f43-4a36-9b8e-7e1f6c2a9d10";
const A = "11111111-2222-4333-8444-555555555551";
const B = "11111111-2222-4333-8444-555555555552";
const C = "11111111-2222-4333-8444-555555555553";

async function mount(el: ReactElement, api: Partial<SocialApi>, lang: "english" | "hebrew" = "english") {
  const fake = createFakeHost({ ui: { interfaceLang: lang } });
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

const rec = (ms: number) => ({ id: crypto.randomUUID(), startedAt: "2026-12-14T10:00:00Z", durationMs: ms, title: null });
const publicShiur = (id: string, title: string, createdAt: string, ms: number[]) => ({
  id,
  title,
  createdAt,
  recordings: ms.map(rec),
});
const mineShiur = (
  id: string,
  title: string,
  createdAt: string,
  visibility: "private" | "unlisted" | "public",
  ms = [60_000],
) => ({
  ...publicShiur(id, title, createdAt, ms),
  visibility,
  assets: [],
  owner: { name: "Rachel", profileId: P },
  updatedAt: createdAt,
});

const tick = () => act(async () => {});
const choose = async (select: HTMLSelectElement, value: string) => {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await tick();
};

describe("spec 079: shiurim on a profile", () => {
  // @ac 079/AC-006
  it("lists a person's public shiurim as links with date and total length, and no heading when there are none", async () => {
    const { ProfileShiurim } = await load();
    const profileShiurim = vi.fn(async () => [publicShiur(A, "Bava Metzia 21", "2026-12-14T10:00:00Z", [60_000, 90_000])]);
    const box = await mount(createElement(ProfileShiurim, { profileId: P, isOwn: false }), { profileShiurim });
    expect(profileShiurim).toHaveBeenCalledWith(P);
    expect(box.querySelector("h2")?.textContent).toBe("Shiurim");
    const link = box.querySelector("a")!;
    expect(link.textContent).toContain("Bava Metzia 21");
    expect(link.getAttribute("href")).toContain(`/social/s/${A}`);
    expect(box.textContent).toContain("2:30");
    expect(box.textContent).toMatch(/Dec/);
    expect(box.textContent).not.toContain("Your shiurim");
    expect(box.querySelector("select")).toBeNull();

    const none = await mount(createElement(ProfileShiurim, { profileId: P, isOwn: false }), { profileShiurim: async () => [] });
    expect(none.querySelector("h2")).toBeNull();
    expect(none.textContent).toBe("");
  });

  // @ac 079/AC-007
  it("on one's own profile lists every shiur newest first with a labelled visibility choice showing its value", async () => {
    const { ProfileShiurim } = await load();
    const myShiurim = vi.fn(async () => [
      mineShiur(A, "Old private", "2026-12-01T10:00:00Z", "private"),
      mineShiur(B, "Newest unlisted", "2026-12-14T10:00:00Z", "unlisted"),
      mineShiur(C, "Middle public", "2026-12-08T10:00:00Z", "public"),
    ]);
    const box = await mount(createElement(ProfileShiurim, { profileId: P, isOwn: true }), { myShiurim, profileShiurim: vi.fn() });
    const headings = [...box.querySelectorAll("h2")].map((h) => h.textContent);
    expect(headings).toEqual(["Shiurim", "Your shiurim"]);
    const own = box.querySelector('[data-own-shiurim=""]')!;
    expect([...own.querySelectorAll("li a")].map((a) => a.textContent)).toEqual([
      "Newest unlisted",
      "Middle public",
      "Old private",
    ]);
    const selects = [...own.querySelectorAll("select")] as HTMLSelectElement[];
    expect(selects.map((s) => s.value)).toEqual(["unlisted", "public", "private"]);
    expect([...selects[0]!.options].map((o) => o.textContent)).toEqual([
      "Only me",
      "Anyone with the link",
      "Public on my profile",
    ]);
    expect(own.querySelector("label")?.textContent).toContain("Newest unlisted");
    const labelFor = box.querySelector(`label[for="${selects[0]!.id}"], label select`);
    expect(labelFor, "select has a label").not.toBeNull();
    // the public list holds only the public one
    const pub = box.querySelector('[data-public-shiurim=""]')!;
    expect([...pub.querySelectorAll("li a")].map((a) => a.textContent)).toEqual(["Middle public"]);
  });

  // @ac 079/AC-008
  it("saves a changed choice at once, moves the shiur into Shiurim without a reload, and announces it politely", async () => {
    const { ProfileShiurim } = await load();
    const updateShiur = vi.fn(async () => undefined);
    const box = await mount(createElement(ProfileShiurim, { profileId: P, isOwn: true }), {
      myShiurim: async () => [mineShiur(A, "Bava Metzia 21", "2026-12-14T10:00:00Z", "unlisted")],
      updateShiur,
    });
    expect(box.querySelector('[data-public-shiurim=""]')).toBeNull();
    const select = box.querySelector("select")!;
    await choose(select, "public");
    expect(updateShiur).toHaveBeenCalledWith(A, { visibility: "public" });
    const pub = box.querySelector('[data-public-shiurim=""]')!;
    expect(pub.textContent).toContain("Bava Metzia 21");
    const live = box.querySelector('[role="status"]')!;
    expect(live.getAttribute("aria-live") ?? "polite").toBe("polite");
    expect(live.textContent).toContain("Saved");
    expect(box.querySelector("select")!.value).toBe("public");
    // and out again
    await choose(box.querySelector("select")!, "private");
    expect(box.querySelector('[data-public-shiurim=""]')).toBeNull();
  });

  // @ac 079/AC-008
  it("puts the choice back and says it was not saved when the change fails", async () => {
    const { ProfileShiurim } = await load();
    const updateShiur = vi.fn(async () => {
      throw new SocialApiError(500, "internal");
    });
    const box = await mount(createElement(ProfileShiurim, { profileId: P, isOwn: true }), {
      myShiurim: async () => [mineShiur(A, "Bava Metzia 21", "2026-12-14T10:00:00Z", "unlisted")],
      updateShiur,
    });
    await choose(box.querySelector("select")!, "private");
    expect(updateShiur).toHaveBeenCalledWith(A, { visibility: "private" });
    expect(box.querySelector("select")!.value).toBe("unlisted");
    expect(box.querySelector('[role="status"]')!.textContent).toContain("was not saved");
  });

  // @ac 079/AC-012
  it("is operable by keyboard: a native select with a visible name, no focus trap, and strings in Hebrew", async () => {
    const { ProfileShiurim } = await load();
    const box = await mount(
      createElement(ProfileShiurim, { profileId: P, isOwn: true }),
      { myShiurim: async () => [mineShiur(A, "Bava Metzia 21", "2026-12-14T10:00:00Z", "unlisted")] },
      "hebrew",
    );
    const select = box.querySelector("select")!;
    expect(select.tagName).toBe("SELECT");
    expect(select.tabIndex).toBeGreaterThanOrEqual(0);
    expect([...box.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["השיעורים שלך"]);
    expect([...select.options].map((o) => o.textContent)).toEqual(["רק אני", "כל מי שיש לו את הקישור", "ציבורי בפרופיל שלי"]);
    expect(select.closest("label")?.textContent).toContain("Bava Metzia 21");
    expect(box.querySelector("[lang]")?.getAttribute("dir")).toBe("rtl");
  });

  // @ac 079/AC-008
  it("holds a shiur's choice while its change is being saved, so a late failure cannot overwrite a newer value", async () => {
    const { ProfileShiurim } = await load();
    let finish: () => void = () => {};
    const updateShiur = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const box = await mount(createElement(ProfileShiurim, { profileId: P, isOwn: true }), {
      myShiurim: async () => [mineShiur(A, "Bava Metzia 21", "2026-12-14T10:00:00Z", "unlisted")],
      updateShiur,
    });
    await choose(box.querySelector("select")!, "private");
    expect(box.querySelector("select")!.disabled).toBe(true);
    await act(async () => finish());
    expect(box.querySelector("select")!.disabled).toBe(false);
    expect(box.querySelector("select")!.value).toBe("private");
  });

  // @ac 079/AC-007
  it("refuses a response that is not a list of shiurim instead of rendering it", async () => {
    const { createSocialApi } = await import("~/features/api/social-api");
    const fake = createFakeHost();
    const reply = (body: unknown) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })),
      );
    reply({ shiurim: [{}] });
    const api = createSocialApi(fake.host);
    expect(typeof api.profileShiurim, "profileShiurim exists").toBe("function");
    await expect(api.profileShiurim(P)).rejects.toThrow();
    await expect(api.myShiurim()).rejects.toThrow();
    reply({ shiurim: [publicShiur(A, "Bava Metzia 21", "2026-12-14T10:00:00Z", [1000])] });
    await expect(createSocialApi(fake.host).profileShiurim(P)).resolves.toHaveLength(1);
    vi.unstubAllGlobals();
  });
});
