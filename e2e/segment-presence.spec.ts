// Spec 068's journey: two learners in a room on the harness (a fake reader with SurfaceHost 1.3 and a few verses of Genesis).
// The leader reads Genesis 12:3; the follower, on their own on Genesis 11, sees a circle for the leader beside Genesis 12:3, which
// moves when the leader reads on; the circle's popover moves nothing until Follow.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
const LEADER: Persona = { id: 7701, name: "Circle Leader" };
const LEARNER: Persona = { id: 7702, name: "Circle Learner" };

async function learner(browser: Browser, persona: Persona) {
  const context = await browser.newContext();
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
      slices: { "sefaria.scroll": { v: 1, value: { p0: { ref: "Genesis 11:1", offset: 0 } } } },
    },
  );
  return { context, page: await context.newPage(), token };
}

const location = (page: Page) => page.locator("[data-harness=location]");
const readAt = (page: Page, path: string, ref: string) =>
  page.evaluate(
    ([p, r]) =>
      (
        window as unknown as { __fakeHost: { localMove(p: string, s: Record<string, { v: number; value: unknown }>): void } }
      ).__fakeHost.localMove(p, { "sefaria.scroll": { v: 1, value: { p0: { ref: r, offset: 0 } } } }),
    [path, ref] as const,
  );
const verse = (page: Page, ref: string) => page.locator(`[role="group"][data-ref="${ref}"]`);

test.describe("circles beside verses", () => {
  test.beforeEach(({ browserName }, info) => {
    test.skip(info.project.name !== "desktop" || browserName !== "chromium", "one browser is enough for the journey");
  });

  // @feature SESS-078 A circle beside the verse each person in the room is reading
  test("a circle marks where the leader is reading, moves with them, and its popover follows only on Follow", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const leader = await learner(browser, LEADER);
    const other = await learner(browser, LEARNER);
    const created = await fetch(`${API}/api/v1/rooms`, {
      method: "POST",
      headers: { authorization: `Bearer ${leader.token}`, "content-type": "application/json" },
      body: JSON.stringify({ title: "Bereshit circles" }),
    });
    const room = (await created.json()) as { id: string };
    const ctx = `ctx=social.room.${room.id}`;
    await fetch(`${API}/api/v1/rooms/${room.id}/members`, {
      method: "POST",
      headers: { authorization: `Bearer ${other.token}` },
    });

    await leader.page.goto(`/social/r/${room.id}`);
    await leader.page.getByRole("button", { name: "Enter the room" }).click();
    await expect(leader.page.locator("[data-follow-line]")).toHaveText("You are leading", { timeout: 15_000 });
    await readAt(leader.page, "/Genesis.12", "Genesis 12:3");

    await other.page.goto(`/social/r/${room.id}`);
    await other.page.getByRole("button", { name: "Enter the room" }).click();
    await expect(location(other.page)).toHaveText(`/Genesis.12?${ctx}`, { timeout: 15_000 });
    // The learner reads on their own, back in Genesis 11.
    await readAt(other.page, "/Genesis.11", "Genesis 11:4");
    await expect(other.page.locator("[data-follow-line]")).toHaveText("You are on your own", { timeout: 15_000 });

    const circle = verse(other.page, "Genesis 12:3").locator("[data-decorations] button[data-circle]");
    await expect(circle).toHaveAttribute("aria-label", "Circle Leader, reading Genesis 12:3", { timeout: 15_000 });
    // The learner never sees a circle of their own.
    await expect(verse(other.page, "Genesis 11:4").locator("[data-circle]")).toHaveCount(0);

    await readAt(leader.page, "/Genesis.12", "Genesis 12:7");
    await expect(verse(other.page, "Genesis 12:7").locator("[data-circle]")).toHaveCount(1);
    await expect(verse(other.page, "Genesis 12:3").locator("[data-circle]")).toHaveCount(0);

    // The popover moves nothing until Follow.
    const before = await location(other.page).textContent();
    await verse(other.page, "Genesis 12:7").locator("[data-circle]").click();
    const dialog = other.page.locator("dialog[data-presence-popover]");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Genesis 12:7");
    await expect(location(other.page)).toHaveText(before ?? "");
    // It is on the screen, whole.
    const box = await dialog.boundingBox();
    const view = other.page.viewportSize();
    expect([box!.x >= 0, box!.y >= 0, box!.x + box!.width <= view!.width, box!.y + box!.height <= view!.height]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    await other.page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // Escape returns focus to the circle.
    await expect(verse(other.page, "Genesis 12:7").locator("[data-circle]")).toBeFocused();
    // A click outside closes it too.
    await verse(other.page, "Genesis 12:7").locator("[data-circle]").click();
    await expect(dialog).toBeVisible();
    await other.page.mouse.click(5, 5);
    await expect(dialog).toHaveCount(0);
    // Folding the room window to its pill keeps the circles.
    await other.page.locator("[data-action=hide-room-window]").click();
    await expect(other.page.locator("[data-room-window]")).toHaveAttribute("data-room-window", "collapsed");
    await expect(verse(other.page, "Genesis 12:7").locator("[data-circle]")).toHaveCount(1);
    await other.page.locator("[data-action=show-room-window]").click();
    await verse(other.page, "Genesis 12:7").locator("[data-circle]").click();
    await dialog.getByRole("button", { name: "Follow" }).click();
    await expect(other.page.locator("[data-follow-line]")).toHaveText("Following Circle Leader", { timeout: 15_000 });

    await leader.context.close();
    await other.context.close();
  });
});
