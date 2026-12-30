// @vitest-environment jsdom
// Spec 114: a post's card of an asset that Sefaria stores and cannot give right now, and of one that is gone.
// @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
// @feature FEED-077 Claude assets as post cards and on profile and shiur pages
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { HostContext } from "~/features/host/host-context";
import { EmbedCard, type Embed } from "./EmbedCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

const A = "1c7f6a2e-3c1d-4e5f-8a9b-000000000001";

async function card(embed: Partial<Embed>, interfaceLang: "english" | "hebrew") {
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  const el = createElement(EmbedCard, { embed: { kind: "asset", id: A, title: null, leader: null, ...embed } });
  await act(async () =>
    root.render(createElement(HostContext.Provider, { value: createFakeHost({ ui: { interfaceLang } }).host }, el)),
  );
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  return box.querySelector<HTMLElement>("[data-embed-card=asset]")!;
}
const shown = (el: HTMLElement) => [
  el.getAttribute("aria-label"),
  [...el.querySelectorAll("p")].map((p) => p.textContent),
  el.hasAttribute("data-embed-unavailable"),
  el.querySelectorAll("a, button, iframe").length,
];

describe("spec 114: a post's card of an asset that cannot be opened", () => {
  // @ac 114/AC-004
  it("shows the kept title and that it cannot be opened right now, and nothing to open", async () => {
    const title = "The Seven Days";
    expect(shown(await card({ title }, "english"))).toEqual([
      "Claude asset: The Seven Days",
      [title, "This asset cannot be opened right now."],
      true,
      0,
    ]);
    expect(shown(await card({ title }, "hebrew"))).toEqual([
      "נכס Claude: The Seven Days",
      [title, "לא ניתן לפתוח את הנכס הזה כרגע."],
      true,
      0,
    ]);
  });

  it("still says of one with no title that it is no longer available", async () => {
    const gone = "This asset is no longer available.";
    expect(shown(await card({}, "english"))).toEqual([gone, [gone], true, 0]);
  });
});
