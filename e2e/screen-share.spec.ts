// Spec 101's journey in Chromium with the real social server, relay and LiveKit (e2e/stack/start.ts): A shares her screen
// (Chromium's fake capture, chosen without a prompt), B enlarges it to fill the window, goes full screen and back, returns
// with Escape, A enlarges her own share, and B's dialog closes with a spoken reason when A stops sharing. Desktop only (a
// phone has no screen share).
// @feature SESS-083 Enlarge a shared screen to the window or full screen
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

async function learner(browser: Browser, persona: Persona) {
  const context = await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } });
  const token = await tokenFor(persona);
  await context.addInitScript(
    (config) => {
      (window as unknown as { __HARNESS_CONFIG__: unknown }).__HARNESS_CONFIG__ = config;
    },
    {
      viewer: { id: persona.id, name: persona.name },
      token,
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

async function joinCall(page: Page, roomId: string) {
  await page.goto(`/social/r/${roomId}`);
  await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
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
    await framesIn(b.page, "dialog[data-screen-stage] video");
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
    await framesIn(a.page, `dialog[data-screen-stage="u:${A.id}"] video`);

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
});
