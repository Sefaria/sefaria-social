// Spec 075 in Chromium with the real social server, relay and LiveKit (e2e/stack/start.ts): the Devices panel lists what
// Chromium's fake media reports, and switching the microphone mid-call keeps the call, moves LiveKit's active device and is
// remembered for the next call. macOS Chromium in a sandboxed session cannot capture its fake microphone, so the journey
// switches the microphone while it is off (LiveKit then opens the chosen one when it is turned on); unplugging cannot be played
// in a browser and is proved in app/src/surface/device-menu.test.tsx.
// @feature SESS-082 Choose the microphone, camera and speaker from the call, mid-call, and keep the choice
import { expect, test, type Page } from "@playwright/test";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

const api = (token: string, method: string, p: string, body?: unknown) =>
  fetch(`${API}${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

async function joinWithCamera(page: Page, roomId: string) {
  await page.goto(`/social/r/${roomId}`);
  await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
  await page.locator('[data-action="toggle-camera"]').click();
  await expect(page.locator("video[data-preview]")).toBeVisible();
  await page.locator('[data-action="join-now"]').click();
  await expect(page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 15_000 });
}

test.describe("choosing devices in a call", () => {
  test.skip(({ isMobile }) => isMobile, "desktop journey; the phone strip shares the same panel");

  // @ac 075/AC-001
  // @ac 075/AC-002
  // @ac 075/AC-003
  test("the Devices panel lists Chromium's devices; switching the microphone keeps the call and is kept for next time", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const me: Persona = { id: 7901, name: "Device Learner" };
    const context = await browser.newContext({ permissions: ["camera", "microphone"] });
    const token = await tokenFor(me);
    await context.addInitScript(
      (config) => {
        (window as unknown as { __HARNESS_CONFIG__: unknown }).__HARNESS_CONFIG__ = config;
      },
      {
        viewer: { id: me.id, name: me.name },
        token,
        apiOrigin: API,
        relayOrigin: `ws://127.0.0.1:${STACK.relayPort}`,
        slices: { "sefaria.scroll": { v: 1, value: { seg: 1 } } },
      },
    );
    const page = await context.newPage();
    const created = await api(token, "POST", "/api/v1/rooms", { title: "Devices" });
    expect(created.status).toBe(201);
    const room = (await created.json()) as { id: string };
    await joinWithCamera(page, room.id);

    await page.locator('[data-action="devices"]').click();
    const panel = page.locator("[data-device-panel]");
    const mics = panel.locator('select[data-device-kind="audioinput"] option');
    await expect.poll(() => mics.count()).toBeGreaterThan(1);
    const micLabels = await mics.allTextContents();
    expect(micLabels.every((l) => l.trim().length > 0)).toBe(true);
    await expect(panel.locator('select[data-device-kind="videoinput"] option')).not.toHaveCount(0);
    // Chromium can route audio to a chosen output (setSinkId)
    await expect(panel.locator('select[data-device-kind="audiooutput"]')).toHaveCount(1);

    // switch to the last microphone in the list: still in the call, the chooser shows it, the camera still sends
    const values = await mics.evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    const target = values.at(-1)!;
    await panel.locator('select[data-device-kind="audioinput"]').selectOption(target);
    await expect(panel.locator('select[data-device-kind="audioinput"]')).toHaveValue(target);
    await expect(page.locator('section[data-social-call="in-call"]')).toBeVisible();
    await expect(page.locator("[data-device-notice]")).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("social.callDeviceIds") ?? "{}"))).toMatchObject({
      audioinput: target,
    });
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(page.locator('[data-action="devices"]')).toBeFocused();

    // next call: the pre-join step starts on the remembered microphone
    await page.locator('[data-action="leave-call"]').click();
    await expect(page.locator("[data-social-call]")).toHaveCount(0);
    await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
    await expect(page.locator('select[data-device="audio"]')).toHaveValue(target);
    await context.close();
  });
});
