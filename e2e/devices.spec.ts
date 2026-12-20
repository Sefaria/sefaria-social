// Spec 075 in Chromium with the real social server, relay and LiveKit (e2e/stack/start.ts): the call's Devices panel lists what
// Chromium's fake media reports, and switching the microphone mid-call keeps the call (the camera still sending, the microphone
// still on where it was on), moves the chooser to the new device and keeps it for the next call. On Linux (CI) the microphone
// is published when it is switched, so LiveKit restarts the published track on the new device; on macOS, Chromium launched
// from a sandboxed tool cannot capture its fake microphone (see calls.spec.ts), so the switch happens with the microphone off
// and LiveKit keeps the device for when it is turned on. Unplugging cannot be played in a browser; the jsdom tests in
// app/src/surface/device-menu.test.tsx cover it and the other criteria.
import { expect, test } from "@playwright/test";
import { z } from "zod";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
/** The created room as the server returns it: only its id is used, in the page's address (R6's id rule). */
const CreatedRoom = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/) });
/** What the page keeps of the devices picked (ids only). */
const Remembered = z.object({ audioinput: z.string().optional() });
const AUDIO = process.platform === "linux" || process.env.E2E_CALL_AUDIO === "1";

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

const api = (token: string, method: string, p: string, body?: unknown) =>
  fetch(`${API}${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000), // connecting and reading together: the stack is local
  });

test.describe("choosing devices in a call", () => {
  test.skip(({ isMobile }) => isMobile, "desktop journey; the phone strip shows the same control bar when expanded");

  // @ac 075/AC-001
  // @ac 075/AC-002
  // @ac 075/AC-007
  test("the Devices panel lists Chromium's devices; switching the microphone keeps the call and the choice", async ({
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
    const room = CreatedRoom.parse(await created.json());

    await page.goto(`/social/r/${room.id}`);
    await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
    if (AUDIO) await page.locator('[data-action="toggle-mic"]').click();
    await page.locator('[data-action="toggle-camera"]').click();
    await expect(page.locator("video[data-preview]")).toBeVisible();
    await page.locator('[data-action="join-now"]').click();
    await expect(page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 15_000 });

    const button = page.locator('[data-action="devices"]');
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = page.locator("[data-device-panel]");
    const mic = panel.locator('select[data-device-kind="audioinput"]');
    await expect(mic).toBeFocused();
    const mics = mic.locator("option");
    await expect.poll(() => mics.count()).toBeGreaterThan(1);
    // never an empty option
    expect((await mics.allTextContents()).filter((l) => l.trim() === "")).toEqual([]);
    await expect(panel.locator('select[data-device-kind="videoinput"] option')).not.toHaveCount(0);
    // Chromium can route audio to a chosen output (setSinkId)
    await expect(panel.locator('select[data-device-kind="audiooutput"]')).toHaveCount(1);

    // Switch to the last microphone listed: the same call, the chooser on it, the camera still sending, kept for next time.
    const values = await mics.evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    const target = values.at(-1)!;
    await mic.selectOption(target);
    await expect(mic).toHaveValue(target);
    await expect(page.locator('section[data-social-call="in-call"]')).toBeVisible();
    await expect(page.locator('[data-action="mic"]')).toHaveAttribute("aria-pressed", AUDIO ? "true" : "false");
    await expect
      .poll(() =>
        page
          .locator(`[data-participant="u:${me.id}"] video`)
          .evaluate((v: HTMLVideoElement) => v.videoWidth)
          .catch(() => 0),
      )
      .toBeGreaterThan(0);
    await expect
      .poll(
        async () =>
          Remembered.parse(await page.evaluate(() => JSON.parse(localStorage.getItem("social.callDeviceIds") ?? "{}")))
            .audioinput,
      )
      .toBe(target);

    // Escape closes the panel and gives focus back to the button.
    await mic.focus();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-expanded", "false");

    // The next call starts on the microphone switched to.
    await page.locator('[data-action="leave-call"]').click();
    await expect(page.locator("[data-social-call]")).toHaveCount(0);
    await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
    await expect(page.locator('select[data-device="audio"]')).toHaveValue(target);
    await context.close();
  });
});
