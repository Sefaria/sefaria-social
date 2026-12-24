// Spec 105's journey: three learners in one room's call on the real stack (as e2e/calls.spec.ts joins two). Each reads the
// order of the faces from the tiles' data-participant attributes only, with no media frames: the viewer first, then the
// others by when they joined, the same for every viewer; someone who leaves and joins again goes last. Desktop only: the
// phone's strip is not the tiles' order (spec 037).
import { z } from "zod";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;

test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

async function learner(browser: Browser, persona: Persona, viewport: { width: number; height: number } | null | undefined) {
  const context = await browser.newContext({ viewport: viewport ?? null, permissions: ["camera", "microphone"] });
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

/** Join the room's call from its lobby with the camera on and the microphone off. */
async function joinCall(page: Page, roomId: string) {
  await page.goto(`/social/r/${roomId}`);
  await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
  await page.locator('[data-action="toggle-camera"]').click();
  await expect(page.locator("video[data-preview]")).toBeVisible();
  await page.locator('[data-action="join-now"]').click();
  await expect(page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 15_000 });
}

/** The faces' order as this page draws it. */
const order = (page: Page) =>
  page
    .locator('section[data-social-call="in-call"] [data-participant]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-participant")));

const reads = (page: Page, ids: string[]) =>
  expect.poll(() => order(page), { timeout: 20_000, message: `tiles should read ${ids.join(", ")}` }).toEqual(ids);

test.describe("the order of faces in a call", () => {
  // @feature SESS-085 Faces in the call window stay in place when someone starts speaking
  // @ac 105/AC-003
  // @ac 105/AC-004
  // @ac 105/AC-007
  test("every viewer reads the others in the order they joined; a rejoin goes last", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "the phone's strip is not the tiles");
    test.setTimeout(120_000);
    const viewport = testInfo.project.use.viewport;
    const dana: Persona = { id: 7801, name: "Order Dana" };
    const avi: Persona = { id: 7802, name: "Order Avi" };
    const ruth: Persona = { id: 7803, name: "Order Ruth" };
    const [d, a, r] = await Promise.all([dana, avi, ruth].map((p) => learner(browser, p, viewport)));
    const [D, A, R] = [`u:${dana.id}`, `u:${avi.id}`, `u:${ruth.id}`];

    const created = await api(d!.token, "POST", "/api/v1/rooms", { title: "Tile order" });
    expect(created.status).toBe(201);
    const room = z.object({ id: z.string().uuid() }).parse(await created.json());
    expect((await api(a!.token, "POST", `/api/v1/rooms/${room.id}/members`)).status).toBe(200);
    expect((await api(r!.token, "POST", `/api/v1/rooms/${room.id}/members`)).status).toBe(200);

    // Dana, then Avi, then Ruth join, each waiting for the one before so the arrival order is known.
    await joinCall(d!.page, room.id);
    await joinCall(a!.page, room.id);
    await reads(d!.page, [D, A]);
    await joinCall(r!.page, room.id);

    await reads(d!.page, [D, A, R]);
    await reads(a!.page, [A, D, R]);
    await reads(r!.page, [R, D, A]);

    // Dana leaves and joins again: a new arrival, so last for the others.
    await d!.page.locator('[data-action="leave-call"]').click();
    await expect(d!.page.locator("[data-social-call]")).toHaveCount(0);
    await reads(a!.page, [A, R]);
    await reads(r!.page, [R, A]);
    await joinCall(d!.page, room.id);
    await reads(a!.page, [A, R, D]);
    await reads(r!.page, [R, A, D]);
    await reads(d!.page, [D, A, R]);

    await Promise.all([d!, a!, r!].map((l) => l.context.close()));
  });
});
