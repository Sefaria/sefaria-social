// Spec 115's journeys (AC-009, AC-005) on the harness, with the real social server, the relay and LiveKit in development mode
// (e2e/stack/start.ts), on the desktop and phone projects. Chromium plays a fake camera and microphone. The first: a person who
// only opens a room's reader address is in its call; they run the call from the room's side window, leave it there, and a reload
// does not put them back. The second: the same person coming into the room in another browser ends the first one's call.
import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";
import { z } from "zod";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
/** The created room as the server returns it: only its id is used, in the page's address (R6's id rule). */
const CreatedRoom = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/) });
const SIDE = '[data-social-persistent="room"]';
const JOIN_CALL = `${SIDE} [data-action="join-call"]`;
const control = (action: "mic" | "camera" | "leave-call") => `${SIDE} [data-room-call-controls] [data-action="${action}"]`;

test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

/** The person in a browser of their own. `asked` counts how often it asked the server to let it into a call. */
async function learner(
  browser: Browser,
  persona: Persona,
  { viewport, userAgent, isMobile, hasTouch }: TestInfo["project"]["use"],
) {
  const context = await browser.newContext({
    viewport,
    userAgent,
    isMobile,
    hasTouch,
    permissions: ["camera", "microphone"],
  });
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
  const page = await context.newPage();
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/call/token")) requests.push(request.url());
  });
  return { context, page, token, asked: () => requests.length };
}

/** A room of the owner's that the member belongs to; the reader address that is "in the room" (R11). */
async function roomOf(ownerToken: string, memberToken: string, title: string) {
  const created = await fetch(`${API}/api/v1/rooms`, {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ title }),
    signal: AbortSignal.timeout(10_000), // connecting and reading together: the stack is local
  });
  expect(created.status).toBe(201);
  const room = CreatedRoom.parse(await created.json());
  const joined = await fetch(`${API}/api/v1/rooms/${room.id}/members`, {
    method: "POST",
    headers: { authorization: `Bearer ${memberToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  expect(joined.status).toBe(200);
  const ctx = `ctx=social.room.${room.id}`;
  return { ctx, address: `/Genesis.1?${ctx}` };
}

const move = (page: Page, path: string) =>
  page.evaluate((p) => (window as unknown as { __fakeHost: { localMove(p: string): void } }).__fakeHost.localMove(p), path);

/** In the call without a press: the side window has the call's controls, and not Join call. */
async function inCallFromTheAddress(page: Page, address: string) {
  await page.goto(address);
  await expect(page.locator(control("leave-call"))).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(control("mic"))).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(control("camera"))).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(JOIN_CALL)).toHaveCount(0);
}

/** The call with its tiles: on a phone it is docked as a strip that starts collapsed (spec 037). */
async function openTheCall(page: Page, project: string) {
  if (project === "phone") await page.locator('[data-action="expand-call"]').click();
  await expect(page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 15_000 });
}

test.describe("a room's call from its side window", () => {
  // @feature SESS-089 The room's side window runs the call
  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-009
  // @ac 115/AC-008
  // @ac 115/AC-004
  test("opening the room joins the call; the side window runs it and leaves it; a reload does not go back", async ({ browser }, {
    project,
  }) => {
    test.setTimeout(90_000);
    const base = project.name === "phone" ? 8100 : 8000;
    const OWNER: Persona = { id: base + 1, name: "Side Window Owner" };
    const MEMBER: Persona = { id: base + 2, name: "Side Window Member" };
    const owner = await learner(browser, OWNER, project.use);
    const member = await learner(browser, MEMBER, project.use);
    const room = await roomOf(owner.token, member.token, `Side window ${project.name}`);

    await inCallFromTheAddress(owner.page, room.address);
    await openTheCall(owner.page, project.name);
    const seen = owner.page.locator(`[data-participant="u:${MEMBER.id}"]`);
    await expect(seen).toHaveCount(0);

    // The member only opens the address: the owner sees them in the call, muted and without video.
    await inCallFromTheAddress(member.page, room.address);
    await expect(seen).toContainText("muted", { timeout: 15_000 });
    await expect(seen.locator("video")).toHaveCount(0);

    // Microphone and camera from the side window reach the owner.
    await member.page.locator(control("mic")).click();
    await expect(member.page.locator(control("mic"))).toHaveAttribute("aria-pressed", "true");
    await expect(seen).not.toContainText("muted", { timeout: 15_000 });
    await member.page.locator(control("camera")).click();
    await expect(member.page.locator(control("camera"))).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(() => seen.locator("video").evaluateAll((all) => all.map((v) => (v as HTMLVideoElement).videoWidth > 0)), {
        timeout: 20_000,
      })
      .toEqual([true]);

    // Leave call there: out of the call, still in the room.
    await member.page.locator(control("leave-call")).click();
    await expect(member.page.locator(JOIN_CALL)).toBeVisible();
    await expect(member.page.locator("[data-social-call], [data-call-strip]")).toHaveCount(0);
    await expect(seen).toHaveCount(0, { timeout: 15_000 });
    expect(member.asked()).toBe(1);

    // Reloaded, they are back in the room and following the owner, and nothing asked to join the call again.
    await member.page.reload();
    await expect(member.page.locator(JOIN_CALL)).toBeVisible({ timeout: 15_000 });
    await expect(member.page.locator("[data-follow-line]")).toHaveText(`Following ${OWNER.name}`, { timeout: 15_000 });
    await move(owner.page, "/Genesis.4");
    await expect(member.page.locator("[data-harness=location]")).toHaveText(`/Genesis.4?${room.ctx}`, { timeout: 15_000 });
    await expect(member.page.locator(JOIN_CALL)).toBeVisible();
    await expect(member.page.locator(control("leave-call"))).toHaveCount(0);
    await expect(seen).toHaveCount(0);
    expect(member.asked()).toBe(1);

    await owner.context.close();
    await member.context.close();
  });

  // @feature SESS-087 A call that moved to another window or device ends here
  // @feature SESS-088 Coming into a room joins its call
  // @ac 115/AC-005
  test("the same person coming into the room in another browser ends the first one's call, and they do not fight over it", async ({
    browser,
  }, { project }) => {
    test.setTimeout(90_000);
    const base = project.name === "phone" ? 8110 : 8010;
    const OWNER: Persona = { id: base + 1, name: "Two Browsers Owner" };
    const MEMBER: Persona = { id: base + 2, name: "Two Browsers Member" };
    const owner = await learner(browser, OWNER, project.use);
    const first = await learner(browser, MEMBER, project.use);
    const second = await learner(browser, MEMBER, project.use);
    const room = await roomOf(owner.token, first.token, `Two browsers ${project.name}`);

    await inCallFromTheAddress(first.page, room.address);
    await inCallFromTheAddress(second.page, room.address);

    // The first one's call is over, says why, and offers the way back.
    const over = first.page.locator('[data-social-call="ended"]');
    await expect(over).toContainText("You joined this call in another window or device.", { timeout: 15_000 });
    await expect(over.locator('[data-action="rejoin"]')).toBeVisible();
    await expect(first.page.locator(JOIN_CALL)).toBeVisible();

    // Someone who comes in later finds them once, in a call that has not moved again: each browser asked to join once.
    await inCallFromTheAddress(owner.page, room.address);
    await openTheCall(owner.page, project.name);
    await expect(owner.page.locator(`[data-participant="u:${MEMBER.id}"]`)).toHaveCount(1);
    await second.page.locator(control("mic")).click();
    await expect(owner.page.locator(`[data-participant="u:${MEMBER.id}"]`)).not.toContainText("muted", { timeout: 15_000 });
    await expect(over).toBeVisible();
    expect([first.asked(), second.asked()]).toEqual([1, 1]);

    await owner.context.close();
    await first.context.close();
    await second.context.close();
  });
});
