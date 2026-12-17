// @vitest-environment jsdom
// Spec 073 (superseding spec 071): a post card in a list (the feed's timeline, a profile's posts) draws the reply action again
// while the server's feed-replies switch is on, and none while it is off or not yet known; the post's own page keeps its reply
// count whatever the switch says, and the time on a list card stays the link to that page. Lists render the card without
// `standalone`, the post page with it.
// @feature FEED-081 Replies come back to feed post cards, behind an on/off switch
// @feature FEED-080 Post cards in the feed no longer show the reply action
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import type { FeatureSwitches, Post, SocialApi } from "~/features/api/social-api";
import { SocialApiContext } from "~/features/api/social-api";
import { HostContext } from "~/features/host/host-context";
import { PostCard } from "./PostCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

const POST = {
  id: "6f1c2d3e-4b5a-4c6d-8e7f-0000000000c1",
  body: "Light before the luminaries",
  ref: null,
  createdAt: "2026-11-20T10:00:00.000Z",
  author: { id: "0b6f8f7e-3f43-4a36-9b8e-7e1f6c2a9d10", kind: "person", name: "Noa Shapiro", handle: "noa_shapiro" },
  replyCount: 2,
  reactionCount: 0,
  reacted: false,
  repostCount: 0,
  reposted: false,
  quoteCount: 0,
  canDelete: false,
} as unknown as Post;

/** The card inside the fake host and a router, as a page would hold it. */
async function mount(card: ReactElement, api: SocialApi): Promise<HTMLElement> {
  const fake = createFakeHost();
  const router = createRouter({
    routeTree: createRootRoute({
      component: () =>
        createElement(HostContext.Provider, { value: fake.host }, createElement(SocialApiContext.Provider, { value: api }, card)),
    }),
    history: createMemoryHistory({ initialEntries: ["/social"] }),
  });
  await router.load();
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  await act(async () => root.render(createElement(RouterProvider, { router: router as never })));
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  return box;
}

/** The footer's actions in the order they are drawn, each named by what it is. */
function actions(box: HTMLElement): string[] {
  const footer = box.querySelector("article[data-post] footer")!;
  return [...footer.children].map((el) => {
    if (el.matches("[data-reply-count]")) return "reply";
    const action = el.getAttribute("data-action") ?? el.querySelector("[data-action]")?.getAttribute("data-action");
    return action ?? el.tagName.toLowerCase();
  });
}

/** A fake API whose only working call is the switches read; `answer` is resolved or rejected by the test. */
function fakeApi(): { api: SocialApi; resolve: (s: FeatureSwitches) => Promise<void>; reject: () => Promise<void> } {
  let settle!: { ok: (s: FeatureSwitches) => void; fail: (e: Error) => void };
  const read = new Promise<FeatureSwitches>((ok, fail) => (settle = { ok, fail }));
  const api = { features: () => read } as unknown as SocialApi;
  return {
    api,
    resolve: async (s) => act(async () => settle.ok(s)),
    reject: async () => act(async () => settle.fail(new Error("offline"))),
  };
}

describe("the reply action on a post card (spec 073)", () => {
  // @ac 073/AC-001
  // @ac 073/AC-005
  // @ac 073/AC-006
  it("a card in a list shows the reply link first once the switch is known to be on; the post's page keeps its count", async () => {
    const f = fakeApi();
    const list = await mount(createElement(PostCard, { post: POST }), f.api);
    // AC-005: unknown yet, so nothing that could flash
    expect(list.querySelectorAll("[data-reply-count]").length).toBe(0);
    await f.resolve({ feedReplies: true });
    // AC-001: the reply icon and count, as one link to the post's page, first among the actions
    const link = list.querySelector("a[data-reply-count]");
    expect(link?.getAttribute("href")).toBe(`/social/p/${POST.id}`);
    expect(link?.textContent).toBe("2 replies");
    expect(link?.querySelector("svg[data-icon=reply]")).not.toBeNull();
    expect(actions(list).slice(0, 4)).toEqual(["reply", "repost", "quote", "react"]);
    expect(actions(list).length).toBe(5); // reply, repost, quote, Yasher koach, share

    // AC-006: on its own page the card shows the count the page keeps current
    const page = await mount(createElement(PostCard, { post: POST, standalone: true, replyCount: 3 }), f.api);
    const count = page.querySelector("[data-reply-count]");
    expect(count?.tagName).toBe("SPAN");
    expect(count?.textContent).toBe("3 replies");
  });

  // @ac 073/AC-003
  // @ac 073/AC-006
  it("the switch alone decides: on, the list card has the reply action; off, none and the time link stays, as spec 071 drew it", async () => {
    const on = fakeApi();
    const shown = await mount(createElement(PostCard, { post: POST }), on.api);
    await on.resolve({ feedReplies: true });
    expect(shown.querySelector("a[data-reply-count]")?.textContent).toBe("2 replies");

    const f = fakeApi();
    const list = await mount(createElement(PostCard, { post: POST }), f.api);
    await f.resolve({ feedReplies: false });
    expect(list.querySelectorAll("[data-reply-count]").length).toBe(0);
    expect(list.querySelector("svg[data-icon=reply]")).toBeNull();
    expect(list.querySelector("footer")!.textContent).not.toContain("replies");
    expect(actions(list).slice(0, 3)).toEqual(["repost", "quote", "react"]);
    expect(actions(list).length).toBe(4);
    expect(list.querySelector("a[data-post-link]")?.getAttribute("href")).toBe(`/social/p/${POST.id}`);

    const page = await mount(createElement(PostCard, { post: POST, standalone: true, replyCount: 1 }), f.api);
    expect(page.querySelector("[data-reply-count]")?.textContent).toBe("1 reply");
  });

  // @ac 073/AC-005
  it("when the switches cannot be read the reply action appears (every switch defaults to on)", async () => {
    const f = fakeApi();
    const list = await mount(createElement(PostCard, { post: POST }), f.api);
    expect(list.querySelectorAll("[data-reply-count]").length).toBe(0);
    await f.reject();
    expect(list.querySelector("a[data-reply-count]")?.textContent).toBe("2 replies");
  });
});
