// @vitest-environment jsdom
// Spec 066 AC-002: the Rooms mark beside social's nav, in both interface languages. BrandMark loads through
// import.meta.glob, so on a base without it the first assertion fails.
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "~/features/session/test-surface";
import type * as BrandMarkModule from "~/ui/BrandMark";
import { langAttrs } from "./strings";

const markModules = import.meta.glob<typeof BrandMarkModule>("../../ui/BrandMark.tsx");

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
});

describe("the Rooms mark (spec 066)", () => {
  // @feature FEED-079 Social wears the Sefaria Labs brand — a visual preview
  // @feature FEED-190 Rooms visual identity across Social
  // @ac 090/AC-002
  // @ac 066/AC-002
  it("presents only the Rooms lockup in both languages", async () => {
    const { BrandMark } = await markModules["../../ui/BrandMark.tsx"]!();
    for (const lang of ["english", "hebrew"] as const) {
      const view = await render(createElement(BrandMark, langAttrs(lang)));
      teardown.push(view.unmount);
      const mark = view.el.querySelector("[role=img]");
      expect(mark?.getAttribute("aria-label")).toBe("Sefaria Rooms");
      expect(view.el.textContent).toBe("");
      expect(mark?.getAttribute("dir")).toBe(langAttrs(lang).dir);
    }
  });
});
