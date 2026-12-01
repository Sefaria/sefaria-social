// Spec 067's journey: two learners in a room on the harness. The leader reads Genesis 12:3; the follower's room window says
// so under the leader's name, and a click on it takes the follower there once, on their own. The leader then goes to search:
// their place goes from the follower's list.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
const LEADER: Persona = { id: 7601, name: "Places Leader" };
const FOLLOWER: Persona = { id: 7602, name: "Places Follower" };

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
      slices: { "sefaria.scroll": { v: 1, value: { p0: { ref: "Genesis 1:1", offset: 0 } } } },
    },
  );
  return { context, page: await context.newPage(), token };
}

const location = (page: Page) => page.locator("[data-harness=location]");
/** The reader moves to `path` with its reading line on `ref`, as reader-next's scroll slice reports it. */
const readAt = (page: Page, path: string, ref: string) =>
  page.evaluate(
    ([p, r]) =>
      (
        window as unknown as { __fakeHost: { localMove(p: string, s: Record<string, { v: number; value: unknown }>): void } }
      ).__fakeHost.localMove(p, { "sefaria.scroll": { v: 1, value: { p0: { ref: r, offset: 0 } } } }),
    [path, ref] as const,
  );

test.describe("where everyone is reading", () => {
  test.beforeEach(({ browserName }, info) => {
    test.skip(info.project.name !== "desktop" || browserName !== "chromium", "one browser is enough for the journey");
  });

  // @feature SESS-076 A room carries where each member is reading
  // @feature SESS-077 The presence list shows each place and goes there once
  test("the room window shows the leader's place, goes there once, and drops it on a private page", async ({ browser }) => {
    test.setTimeout(90_000);
    const leader = await learner(browser, LEADER);
    const follower = await learner(browser, FOLLOWER);
    const created = await fetch(`${API}/api/v1/rooms`, {
      method: "POST",
      headers: { authorization: `Bearer ${leader.token}`, "content-type": "application/json" },
      body: JSON.stringify({ title: "Bereshit study" }),
    });
    const room = (await created.json()) as { id: string };
    const ctx = `ctx=social.room.${room.id}`;
    await fetch(`${API}/api/v1/rooms/${room.id}/members`, {
      method: "POST",
      headers: { authorization: `Bearer ${follower.token}` },
    });

    await leader.page.goto(`/social/r/${room.id}`);
    await leader.page.getByRole("button", { name: "Enter the room" }).click();
    await expect(leader.page.locator("[data-follow-line]")).toHaveText("You are leading", { timeout: 15_000 });
    await readAt(leader.page, "/Genesis.12", "Genesis 12:3");

    await follower.page.goto(`/social/r/${room.id}`);
    await follower.page.getByRole("button", { name: "Enter the room" }).click();
    await expect(location(follower.page)).toHaveText(`/Genesis.12?${ctx}`, { timeout: 15_000 });

    // AC-006: the follower's room window shows where the leader is reading.
    const card = follower.page.getByRole("region", { name: "Room: Bereshit study" });
    const leaderPlace = card.locator(`[data-participant="${LEADER.id}"] [data-place] a`);
    await expect(leaderPlace).toHaveText("Genesis 12:3", { timeout: 15_000 });

    // The leader reads on; the place follows within the room's update.
    await readAt(leader.page, "/Genesis.12", "Genesis 12:7");
    await expect(leaderPlace).toHaveText("Genesis 12:7");

    // AC-007: going there is one move, and the follower is then on their own.
    await leaderPlace.click();
    await expect(location(follower.page)).toHaveText(`/Genesis_12:7?${ctx}`);
    await expect(card.locator("[data-follow-line]")).toHaveText("You are on your own");
    await expect(card.locator(`[data-participant="${LEADER.id}"] button[data-action=follow]`)).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // AC-002: on a private page the leader has no place, and the follower's list shows none.
    await leader.page.evaluate(() =>
      (window as unknown as { __fakeHost: { localMove(p: string): void } }).__fakeHost.localMove("/search?q=Babel"),
    );
    await expect(card.locator(`[data-participant="${LEADER.id}"] [data-place]`)).toHaveCount(0);

    await leader.context.close();
    await follower.context.close();
  });
});
