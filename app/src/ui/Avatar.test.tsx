// @vitest-environment jsdom
// Spec 106: an avatar draws the person's Sefaria photo over their initials, lazily, without credentials, and falls back to the
// initials when the photo fails, with the box keeping its size throughout.
import { act, createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createRoot } from "react-dom/client";
import { Avatar } from "./Avatar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const teardown: (() => void)[] = [];
afterEach(() => {
  while (teardown.length) teardown.pop()!();
});

const PHOTO = "https://storage.googleapis.com/img.sefaria.org/profile_pics/noa.png";

async function draw(props: { picture?: string | null; size?: number }) {
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  await act(async () => root.render(createElement(Avatar, { id: "u:910001", name: "Noa Shapiro", kind: "person", ...props })));
  teardown.push(() => {
    act(() => root.unmount());
    el.remove();
  });
  return el.querySelector<HTMLElement>("[data-avatar]")!;
}

describe("the avatar's photo (spec 106)", () => {
  // @feature IDENT-108 A learner's Sefaria profile photo shows wherever Rooms shows them
  // @ac 106/AC-003
  it("draws the photo filling the avatar's circle at the avatar's size, over the initials", async () => {
    const box = await draw({ picture: PHOTO, size: 48 });
    const img = box.querySelector("img");
    expect(img?.getAttribute("src")).toBe(PHOTO);
    if (!img) return;
    expect(img.parentElement).toBe(box);
    expect(box.style.inlineSize).toBe("48px");
    expect(box.style.blockSize).toBe("48px");
    expect(img.className).toMatch(/avatarPhoto/);
    expect(box.textContent).toBe("NS");
  });

  // @ac 106/AC-004
  it("draws no img without a picture, only the initials", async () => {
    expect((await draw({ picture: PHOTO })).querySelector("img"), "a picture draws an img").not.toBeNull();
    for (const picture of [undefined, null]) {
      const box = await draw({ picture });
      expect(box.querySelector("img")).toBeNull();
      expect(box.textContent).toBe("NS");
    }
  });

  // @ac 106/AC-004
  it("removes the img when it fails to load, leaving the initials at the same size", async () => {
    const box = await draw({ picture: PHOTO, size: 40 });
    const img = box.querySelector("img");
    expect(img, "the photo is drawn first").not.toBeNull();
    await act(async () => {
      img!.dispatchEvent(new Event("error"));
    });
    expect(box.querySelector("img")).toBeNull();
    expect(box.textContent).toBe("NS");
    expect([box.style.inlineSize, box.style.blockSize]).toEqual(["40px", "40px"]);
  });

  // @ac 106/AC-007
  it("loads the photo lazily with no alt text, no referrer and no credentials", async () => {
    const img = (await draw({ picture: PHOTO })).querySelector("img");
    expect(img, "the photo is drawn").not.toBeNull();
    if (!img) return;
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("decoding")).toBe("async");
    expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(img.hasAttribute("crossorigin")).toBe(false);
  });

  // @ac 106/AC-004
  it("draws only an https address: an http, relative, script or junk value leaves the initials alone", async () => {
    expect((await draw({ picture: PHOTO })).querySelector("img"), "an https photo is drawn").not.toBeNull();
    for (const picture of [
      "http://example.org/photo.png",
      "/unexpected-path",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "not a url",
      "",
    ]) {
      const box = await draw({ picture });
      expect(box.querySelector("img"), picture).toBeNull();
      expect(box.textContent).toBe("NS");
    }
  });
});
