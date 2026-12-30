// Spec 101's journey in Chromium with the real social server, relay and LiveKit (e2e/stack/start.ts): A shares her screen
// (Chromium's fake capture, chosen without a prompt), B enlarges it to fill the window, goes full screen and back, returns
// with Escape, A enlarges her own share, and B's dialog closes with a spoken reason when A stops sharing. Desktop only (a
// phone has no screen share). Spec 110's journey is the second test: with the cameras on, the faces float over the enlarged share.
// @feature SESS-083 Enlarge a shared screen to the window or full screen
// @feature SESS-086 The faces stay in view over an enlarged shared screen, and can be tucked away
import { expect, test, type Browser, type Page } from "@playwright/test";
import { z } from "zod";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
const Room = z.object({ id: z.string().uuid() });

test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--auto-select-desktop-capture-source=Entire screen",
    ],
  },
});

async function learner(browser: Browser, persona: Persona, interfaceLang: "english" | "hebrew" = "english") {
  const context = await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } });
  const token = await tokenFor(persona);
  await context.addInitScript(
    (config) => {
      (window as unknown as { __HARNESS_CONFIG__: unknown }).__HARNESS_CONFIG__ = config;
    },
    {
      viewer: { id: persona.id, name: persona.name },
      token,
      interfaceLang,
      apiOrigin: API,
      relayOrigin: `ws://127.0.0.1:${STACK.relayPort}`,
      slices: { "sefaria.scroll": { v: 1, value: { seg: 1 } } },
    },
  );
  return { context, page: await context.newPage(), token };
}

const api = (token: string, method: string, p: string, body?: unknown) =>
  fetch(`${API}${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });

async function joinCall(page: Page, roomId: string, { camera = false } = {}) {
  await page.goto(`/social/r/${roomId}`);
  await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
  if (camera) {
    await page.locator('[data-action="toggle-camera"]').click();
    await expect(page.locator("video[data-preview]")).toBeVisible();
  }
  await page.locator('[data-action="join-now"]').click();
  await expect(page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 15_000 });
}

/** Frames of that video have arrived. */
const framesIn = (page: Page, selector: string) =>
  expect
    .poll(
      () =>
        page
          .locator(selector)
          .first()
          .evaluate((v: HTMLVideoElement) => v.videoWidth)
          .catch(() => 0),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);

/** The enlarged share itself, not one of the faces over it. */
const SHARE = "[data-screen-stage-share] video";

/** That video is playing: more frames are drawn than when this was asked. */
async function playing(page: Page, selector: string) {
  await framesIn(page, selector);
  const frames = () =>
    page
      .locator(selector)
      .first()
      .evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames);
  const before = await frames();
  await expect.poll(frames, { message: `${selector} goes on playing`, timeout: 20_000 }).toBeGreaterThan(before);
}

type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (page: Page, selector: string): Promise<Box> => {
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} has a box`).not.toBeNull();
  return box!;
};
const centre = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

test.describe("an enlarged screen share", () => {
  test.skip(({ isMobile }) => !!isMobile, "a phone shares no screen");

  // @ac 101/AC-001
  // @ac 101/AC-002
  // @ac 101/AC-003
  // @ac 101/AC-005
  // @ac 101/AC-006
  test("a viewer enlarges a shared screen to the window and to full screen, returns with Escape, and it closes when sharing stops", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const A: Persona = { id: 10101, name: "Sharing Learner" };
    const B: Persona = { id: 10102, name: "Watching Learner" };
    const a = await learner(browser, A);
    const b = await learner(browser, B);
    const created = await api(a.token, "POST", "/api/v1/rooms", { title: "Screen share" });
    expect(created.status).toBe(201);
    const room = Room.parse(await created.json());
    expect((await api(b.token, "POST", `/api/v1/rooms/${room.id}/members`)).status).toBe(200);
    await joinCall(a.page, room.id);
    await joinCall(b.page, room.id);

    // A shares her screen; B sees it as a tile with Enlarge
    await a.page.locator('[data-social-call="in-call"] [data-action="screen"]').click();
    const tile = b.page.locator(`[data-participant-screen="u:${A.id}"]`);
    await framesIn(b.page, `[data-participant-screen="u:${A.id}"] video`);
    const enlarge = tile.locator('[data-action="enlarge-screen"]');
    await expect(enlarge).toHaveAttribute("aria-label", "Enlarge Sharing Learner's screen");

    // B enlarges: a modal dialog as large as the window, the share playing in it, the call's controls in it
    await enlarge.click();
    const stage = b.page.locator(`dialog[data-screen-stage="u:${A.id}"]`);
    await expect(stage).toBeVisible();
    expect(await stage.evaluate((d: HTMLDialogElement) => d.open && d.matches(":modal"))).toBe(true);
    const box = (await stage.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([1280, 800]);
    await framesIn(b.page, `dialog[data-screen-stage] ${SHARE}`);
    await expect(stage.locator('[data-action="leave-call"]')).toBeVisible();
    await expect(stage.locator('[data-action="screen-back"]')).toBeFocused();

    // Full screen and back, the dialog staying open
    const full = stage.locator('[data-action="screen-fullscreen"]');
    await full.click();
    await expect
      .poll(() => b.page.evaluate(() => document.fullscreenElement?.hasAttribute("data-screen-stage-content") ?? false))
      .toBe(true);
    await expect(full).toHaveText("Exit full screen");
    await full.click();
    await expect.poll(() => b.page.evaluate(() => document.fullscreenElement)).toBeNull();
    await expect(full).toHaveText("Full screen");
    await expect(stage).toBeVisible();

    // Escape returns to the call: the dialog closes, focus is back on Enlarge, the tile still plays
    await b.page.keyboard.press("Escape");
    await expect(stage).toHaveCount(0);
    await expect(enlarge).toBeFocused();
    await framesIn(b.page, `[data-participant-screen="u:${A.id}"] video`);

    // A enlarges her own share
    await a.page.locator(`[data-participant-screen="u:${A.id}"] [data-action="enlarge-screen"]`).click();
    await framesIn(a.page, `dialog[data-screen-stage="u:${A.id}"] ${SHARE}`);

    // B enlarges again; A stops sharing from her dialog's controls: both dialogs close and B is told why
    await enlarge.click();
    await expect(stage).toBeVisible();
    await a.page.locator("dialog[data-screen-stage] [data-action='screen']").click();
    await expect(a.page.locator("dialog[data-screen-stage]")).toHaveCount(0);
    await expect(stage).toHaveCount(0);
    await expect(b.page.locator("[data-screen-announcement]")).toHaveText("Sharing Learner stopped sharing their screen");
    await expect(tile).toHaveCount(0);
    await a.context.close();
    await b.context.close();
  });

  // @ac 110/AC-001
  // @ac 110/AC-002
  // @ac 110/AC-004
  // @ac 110/AC-005
  // @ac 110/AC-007
  // @ac 110/AC-008
  test("the faces float over the enlarged share, in full screen too, hide, move to any corner, and leave the call window as it was", async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const A: Persona = { id: 11001, name: "Sharing Learner" };
    const B: Persona = { id: 11002, name: "Watching Learner" };
    const C: Persona = { id: 11003, name: "Hebrew Learner" };
    const a = await learner(browser, A);
    const b = await learner(browser, B);
    const created = await api(a.token, "POST", "/api/v1/rooms", { title: "Faces over a share" });
    expect(created.status).toBe(201);
    const room = Room.parse(await created.json());
    expect((await api(b.token, "POST", `/api/v1/rooms/${room.id}/members`)).status).toBe(200);
    await joinCall(a.page, room.id, { camera: true });
    await joinCall(b.page, room.id, { camera: true });
    await a.page.locator('[data-social-call="in-call"] [data-action="screen"]').click();
    await framesIn(b.page, `[data-participant-screen="u:${A.id}"] video`);

    const page = b.page;
    const stage = page.locator("dialog[data-screen-stage]");
    const FACES = "dialog[data-screen-stage] [data-faces-panel]";
    const faces = page.locator(FACES);
    const handle = faces.locator('[data-action="move-faces"]');
    const menu = faces.locator('[role="menu"]');
    const back = stage.locator('[data-action="screen-back"]');
    const face = (who: Persona) => `${FACES} [data-participant="u:${who.id}"] video`;

    // B's call window is medium, at the bottom right, before enlarging
    const callWindow = page.locator("[data-call-window]");
    await callWindow.locator('[data-action="call-window-menu"]').click();
    await callWindow.locator('[data-size-to="medium"]').click();
    await callWindow.locator('[data-action="call-window-menu"]').click();
    await callWindow.locator('[data-move-to="bottom-right"]').click();
    const windowNow = () =>
      callWindow.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          size: el.getAttribute("data-size"),
          corner: el.getAttribute("data-corner"),
          box: [r.left, r.top, r.width, r.height].map(Math.round),
          stored: localStorage.getItem("sefaria-social.call-window"),
        };
      });
    // 480 wide and 16px from the corner of the 1280x800 window, once its 150ms resize is over
    await expect
      .poll(windowNow)
      .toMatchObject({ size: "medium", corner: "bottom-end", box: [1280 - 16 - 480, 800 - 16 - 348, 480, 348] });
    const before = await windowNow();

    // Enlarged: both faces play, at the top right of the share's row
    await page.locator(`[data-participant-screen="u:${A.id}"] [data-action="enlarge-screen"]`).click();
    await expect(faces).toHaveAttribute("data-corner", "top-end");
    await playing(page, face(A));
    await playing(page, face(B));
    await framesIn(page, `dialog[data-screen-stage] ${SHARE}`);
    const row = await boxOf(page, "dialog[data-screen-stage] [data-screen-stage-share]");
    const inRow = async () => {
      const p = await boxOf(page, FACES);
      return {
        right: centre(p).x > centre(row).x,
        bottom: centre(p).y > centre(row).y,
        inside: p.x >= row.x && p.y >= row.y && p.x + p.width <= row.x + row.width && p.y + p.height <= row.y + row.height,
      };
    };
    expect(await inRow()).toEqual({ right: true, bottom: false, inside: true });

    // Full screen shows them too
    const full = stage.locator('[data-action="screen-fullscreen"]');
    await full.click();
    await expect(full).toHaveText("Exit full screen");
    expect(await faces.evaluate((el) => document.fullscreenElement !== null && document.fullscreenElement.contains(el))).toBe(
      true,
    );
    await expect(faces).toBeVisible();
    await playing(page, face(A));
    await full.click();
    await expect(full).toHaveText("Full screen");

    // Hidden to a pill, and back
    await faces.locator('[data-action="hide-faces"]').click();
    await expect(faces.locator("video")).toHaveCount(0);
    await expect(faces.locator("[data-pill-participant]")).toHaveCount(2);
    await faces.locator('[data-action="show-faces"]').click();
    await playing(page, face(A));

    // Dragged by its handle to the bottom left; the browser's own click after the drag opens nothing
    const grip = centre(await boxOf(page, `${FACES} [data-action="move-faces"]`));
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(row.x + 150, row.y + row.height - 200, { steps: 12 });
    await expect(faces).toHaveAttribute("data-corner", "top-end"); // it moves with the pointer, and snaps on release
    await page.mouse.up();
    await expect(faces).toHaveAttribute("data-corner", "bottom-start");
    await expect(menu).toHaveCount(0);
    expect(await inRow()).toEqual({ right: false, bottom: true, inside: true });
    await playing(page, face(A));

    // From the keyboard: the menu is whole on the screen; Escape closes it and not the dialog
    await handle.focus();
    await page.keyboard.press("Enter");
    await expect(menu.getByRole("menuitem")).toHaveText([
      "Move to top left",
      "Move to top right",
      "Move to bottom left",
      "Move to bottom right",
    ]);
    await expect(menu.locator('[data-move-to="top-left"]')).toBeFocused();
    for (const corner of ["top-left", "top-right", "bottom-left", "bottom-right"])
      await expect(menu.locator(`[data-move-to="${corner}"]`)).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(stage).toBeVisible();
    await expect(handle).toBeFocused();

    // With the panel in each top corner, Back to the call can be pressed: nothing lies over it
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(faces).toHaveAttribute("data-corner", "top-start");
    await expect(stage.locator("[data-faces-status]")).toHaveText("Faces moved: top left");
    await back.click({ trial: true });
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(faces).toHaveAttribute("data-corner", "top-end");
    await back.click();

    // The call window is as it was, and its faces still play
    await expect(stage).toHaveCount(0);
    await expect.poll(windowNow).toEqual(before);
    await playing(page, `[data-call-window] [data-participant="u:${A.id}"] video`);
    await b.context.close();

    // In Hebrew the panel is in the left half, its controls named in Hebrew and at least 24px
    const c = await learner(browser, C, "hebrew");
    expect((await api(c.token, "POST", `/api/v1/rooms/${room.id}/members`)).status).toBe(200);
    await joinCall(c.page, room.id, { camera: true });
    await c.page.locator(`[data-participant-screen="u:${A.id}"] [data-action="enlarge-screen"]`).click();
    await playing(c.page, face(A));
    const hebrew = c.page.locator(FACES);
    const panel = await boxOf(c.page, FACES);
    expect(panel.x + panel.width).toBeLessThan(640);
    const controls = [
      { name: "הזזת הפנים", action: "move-faces" },
      { name: "הסתרת הפנים", action: "hide-faces" },
    ];
    // Tab from Back reaches them in this order
    await expect(c.page.locator('dialog[data-screen-stage] [data-action="screen-back"]')).toBeFocused();
    for (const { name, action } of controls) {
      await c.page.keyboard.press("Tab");
      const control = hebrew.getByRole("button", { name, exact: true });
      await expect(control).toBeFocused();
      const size = await boxOf(c.page, `${FACES} [data-action="${action}"]`);
      expect(Math.min(size.width, size.height), name).toBeGreaterThanOrEqual(24);
      expect(await control.evaluate((el) => getComputedStyle(el).outlineStyle), `${name} shows its focus`).toBe("solid");
    }
    await hebrew.locator('[data-action="move-faces"]').click();
    const items = hebrew.getByRole("menuitem");
    await expect(items).toHaveText(["העברה למעלה משמאל", "העברה למעלה מימין", "העברה למטה משמאל", "העברה למטה מימין"]);
    for (const item of await items.all()) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    await hebrew.locator('[data-move-to="bottom-right"]').click();
    await expect(hebrew).toHaveAttribute("data-corner", "bottom-start");
    expect((await boxOf(c.page, FACES)).x).toBeGreaterThan(640);
    await a.context.close();
    await c.context.close();
  });
});
