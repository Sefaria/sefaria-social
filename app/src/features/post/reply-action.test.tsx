// @vitest-environment jsdom
// Spec 071: a post card in a list (the feed's timeline, a profile's posts) draws no reply action; the post's own page keeps its
// reply count, and the time on a list card stays the link to that page. Lists render the card without `standalone`, the post
// page with it. On a base where list cards still carry the reply link, the first assertion fails.
// @feature FEED-080 Post cards in the feed no longer show the reply action
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import type { Post } from "~/features/api/social-api";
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
async function mount(card: ReactElement): Promise<HTMLElement> {
  const fake = createFakeHost();
  const router = createRouter({
    routeTree: createRootRoute({ component: () => createElement(HostContext.Provider, { value: fake.host }, card) }),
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

describe("the reply action on a post card (spec 071)", () => {
  // @ac 071/AC-001
  // @ac 071/AC-002
  // @ac 071/AC-003
  it("a card in a list has no reply action and keeps its time link; the post's page keeps the reply count", async () => {
    const list = await mount(createElement(PostCard, { post: POST }));
    expect(list.querySelector("article[data-post]")).not.toBeNull();
    // AC-001: no reply icon, count or link on a list card
    expect(list.querySelectorAll("[data-reply-count]").length).toBe(0);
    expect(list.querySelector("svg[data-icon=reply]")).toBeNull();
    expect(list.querySelector("footer")!.textContent).not.toContain("replies");
    // AC-001: the other actions stay, in the same order
    expect(actions(list).slice(0, 3)).toEqual(["repost", "quote", "react"]);
    expect(actions(list)).not.toContain("reply");
    expect(actions(list).length).toBe(4); // repost, quote, Yasher koach, share
    // AC-003: the time is still the link to the post's page
    expect(list.querySelector("a[data-post-link]")?.getAttribute("href")).toBe(`/social/p/${POST.id}`);

    // AC-002: on its own page the card shows the count the page keeps current
    const page = await mount(createElement(PostCard, { post: POST, standalone: true, replyCount: 3 }));
    const count = page.querySelector("[data-reply-count]");
    expect(count?.textContent).toBe("3 replies");
    expect(count?.querySelector("svg[data-icon=reply]")).not.toBeNull();
    expect(actions(page).slice(0, 4)).toEqual(["reply", "repost", "quote", "react"]);
  });
});
