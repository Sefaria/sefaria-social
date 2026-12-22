// @vitest-environment jsdom
// Spec 103: the Social page is headed "Sefaria Rooms" from the shell's strings, shows no developer line, and keeps the
// contract version as an attribute on main.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { HostContext } from "~/features/host/host-context";
import { CONTRACT_VERSION } from "~/lib/surface-info";
import { FeedPage } from "./FeedPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});

async function render(lang: "english" | "hebrew") {
  const fake = createFakeHost({ viewer: { id: 4242, name: "Rachel" }, ui: { interfaceLang: lang } });
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  await act(async () => root.render(createElement(HostContext.Provider, { value: fake.host }, createElement(FeedPage))));
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  return box;
}

describe("spec 103: the Social page heading", () => {
  // @feature HOST-012 The Social page is headed Sefaria Rooms, with no developer line under it
  // @ac 103/AC-001
  it("is headed Sefaria Rooms in English, as the page's only h1", async () => {
    const box = await render("english");
    const h1s = box.querySelectorAll("h1");
    expect(h1s).toHaveLength(1);
    expect(h1s[0]!.textContent).toBe("Sefaria Rooms");
  });

  // @feature HOST-012 The Social page is headed Sefaria Rooms, with no developer line under it
  // @ac 103/AC-001
  it("is headed ספריא חדרים in the Hebrew interface, as the page's only h1", async () => {
    const box = await render("hebrew");
    const h1s = box.querySelectorAll("h1");
    expect(h1s).toHaveLength(1);
    expect(h1s[0]!.textContent).toBe("ספריא חדרים");
  });

  // @feature HOST-012 The Social page is headed Sefaria Rooms, with no developer line under it
  // @ac 103/AC-002
  it("shows no surface or contract line", async () => {
    const text = (await render("english")).textContent ?? "";
    expect(text).not.toContain("Surface:");
    expect(text).not.toContain("SurfaceHost");
    expect(text).not.toContain("contract");
  });

  // @feature HOST-012 The Social page is headed Sefaria Rooms, with no developer line under it
  // @feature HOST-000 Social page shows the surface name and contract version
  // @ac 103/AC-003
  it("keeps the contract version as data-contract-version on main", async () => {
    const box = await render("english");
    expect(CONTRACT_VERSION).toBe("1.0");
    expect(box.querySelector("main")?.getAttribute("data-contract-version")).toBe(CONTRACT_VERSION);
  });
});
