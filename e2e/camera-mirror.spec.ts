// Spec 104's journey in Chromium with the real social server, relay and LiveKit (e2e/stack/start.ts): Dana and Avi are in one
// room's call with Chromium's fake cameras. Dana's own camera tile is drawn mirrored in every window size and in Hebrew; Avi's
// view of her and her view of him are not; her screen share is never mirrored, for her or for Avi. The computed transform is
// read in Chromium, where the CSS really applies. Desktop only (the window sizes and the screen share are the desktop's).
import { expect, test, type Browser, type Page } from "@playwright/test";
import { z } from "zod";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
const Room = z.object({ id: z.string().uuid() });
const MIRRORED = "matrix(-1, 0, 0, 1, 0, 0)";

test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--auto-select-desktop-capture-source=Entire screen",
    ],
  },
});

test.beforeEach(({ browserName, isMobile }, info) => {
  test.skip(info.project.name !== "desktop" || browserName !== "chromium" || !!isMobile, "one desktop browser is enough");
});

async function learner(browser: Browser, persona: Persona, interfaceLang: "english" | "hebrew" = "english") {
  const context = await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 900 } });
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

/** Join the room's call from its lobby with the camera on. */
async function joinCall(page: Page, roomId: string) {
  await page.goto(`/social/r/${roomId}`);
  await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
  await page.locator('[data-action="toggle-camera"]').click();
  await expect(page.locator("video[data-preview]")).toBeVisible();
  await page.locator('[data-action="join-now"]').click();
  await expect(page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 15_000 });
}

const transformOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((v: HTMLVideoElement) => getComputedStyle(v).transform);

/** Frames of that video have arrived, so the tile is a live picture. */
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

async function twoInACall(browser: Browser, seed: number, lang: "english" | "hebrew" = "english") {
  const dana: Persona = { id: seed + 1, name: "Dana Mirror" };
  const avi: Persona = { id: seed + 2, name: "Avi Mirror" };
  const d = await learner(browser, dana, lang);
  const a = await learner(browser, avi);
  const created = await api(d.token, "POST", "/api/v1/rooms", { title: "Mirror" });
  expect(created.status).toBe(201);
  const room = Room.parse(await created.json());
  expect((await api(a.token, "POST", `/api/v1/rooms/${room.id}/members`)).status).toBe(200);
  await joinCall(d.page, room.id);
  await joinCall(a.page, room.id);
  const close = async () => {
    await d.context.close();
    await a.context.close();
  };
  return { dana, avi, d, a, close };
}

test.describe("your own camera as a mirror", () => {
  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  // @ac 104/AC-001
  // @ac 104/AC-003
  test("Dana's own tile is mirrored at every window size; Avi's view of her and her view of him are not", async ({ browser }) => {
    test.setTimeout(90_000);
    const { dana, avi, d, a, close } = await twoInACall(browser, 10_400);
    const own = `[data-participant="u:${dana.id}"] video`;
    const other = `[data-participant="u:${avi.id}"] video`;
    await framesIn(d.page, own);
    await framesIn(d.page, other);
    await framesIn(a.page, own);

    for (const size of ["small", "medium", "large"]) {
      await d.page.locator('[data-action="call-window-menu"]').click();
      await d.page.locator(`[data-size-to="${size}"]`).click();
      await expect(d.page.locator("[data-call-window]")).toHaveAttribute("data-size", size);
      await expect.poll(() => transformOf(d.page, own), { message: `Dana's own tile, ${size}` }).toBe(MIRRORED);
      expect(await transformOf(d.page, other), `Dana's view of Avi, ${size}`).toBe("none");
    }
    expect(await transformOf(a.page, own), "Avi's view of Dana").toBe("none");
    expect(await transformOf(a.page, other), "Avi's own tile").toBe(MIRRORED);
    await close();
  });

  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  // @ac 104/AC-005
  test("Dana's screen share is not mirrored, on her screen or on Avi's", async ({ browser }) => {
    test.setTimeout(90_000);
    const { dana, d, a, close } = await twoInACall(browser, 10_410);
    await d.page.locator('[data-social-call="in-call"] [data-action="screen"]').click();
    const screen = `[data-participant-screen="u:${dana.id}"] video`;
    await framesIn(a.page, screen);
    await framesIn(d.page, screen);
    expect(await transformOf(d.page, screen), "Dana's own screen tile").toBe("none");
    expect(await transformOf(a.page, screen), "Avi's view of the screen").toBe("none");
    await expect.poll(() => transformOf(d.page, `[data-participant="u:${dana.id}"] video`)).toBe(MIRRORED);
    await close();
  });

  // @feature SESS-084 Your own camera shows as a mirror, as in other video calls, while everyone else sees you the right way round
  // @ac 104/AC-006
  test("with the interface in Hebrew, Dana's own tile is still mirrored", async ({ browser }) => {
    test.setTimeout(90_000);
    const { dana, d, close } = await twoInACall(browser, 10_420, "hebrew");
    const own = `[data-participant="u:${dana.id}"] video`;
    await framesIn(d.page, own);
    await expect(d.page.locator("[data-social-root]").first()).toHaveAttribute("dir", "rtl");
    await expect.poll(() => transformOf(d.page, own)).toBe(MIRRORED);
    await close();
  });
});
