// Spec 077 T-001 in a browser: the owner sets a room's time in the lobby, a member sees it, downloads the .ics and takes the
// Google Calendar link, and a personal feed made in Settings answers calendar apps without a token. The real social server
// (Postgres) and the harness; nothing talks to Google.
import { expect, test, type Browser } from "@playwright/test";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;

async function learner(browser: Browser, persona: Persona) {
  const context = await browser.newContext({ timezoneId: "Asia/Jerusalem", acceptDownloads: true });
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
      slices: { "sefaria.settings": { v: 1, value: {} }, "sefaria.scroll": { v: 1, value: { seg: 1 } } },
      sliceScopes: { "sefaria.settings": "personal" },
    },
  );
  return { context, page: await context.newPage(), token };
}

test.describe("a room's time and calendars (spec 077)", () => {
  // @feature ROOM-058 Schedule a room, add it to a calendar, and keep the owner's Google Calendar in step
  // @ac 077/AC-001
  // @ac 077/AC-002
  // @ac 077/AC-003
  // @ac 077/AC-004
  test("the owner sets a time; a member sees it, downloads the .ics and subscribes to a feed", async ({ browser }) => {
    const rachel = await learner(browser, { id: 7711, name: "Rachel Scheduler" });
    const ben = await learner(browser, { id: 7722, name: "Ben Member" });
    const created = await fetch(`${API}/api/v1/rooms`, {
      method: "POST",
      headers: { authorization: `Bearer ${rachel.token}`, "content-type": "application/json" },
      body: JSON.stringify({ title: "Tuesday chavruta", kind: "chavruta" }),
    });
    const roomId = ((await created.json()) as { id: string }).id;
    const joined = await fetch(`${API}/api/v1/rooms/${roomId}/members`, {
      method: "POST",
      headers: { authorization: `Bearer ${ben.token}` },
    });
    expect(joined.status).toBe(200);

    // Rachel, in Jerusalem, sets Tuesday 15 December 2026 at 20:00 for 90 minutes.
    await rachel.page.goto(`/social/r/${roomId}`);
    const card = rachel.page.locator("[data-schedule]");
    await expect(card).toContainText("No time set.");
    await card.locator("[data-action=edit-schedule]").click();
    await card.getByLabel("Starts").fill("2026-12-15T20:00");
    await card.getByLabel("Length").selectOption("90");
    await card.locator("[data-action=save-schedule]").click();
    await expect(card.locator("[data-schedule-when]")).toHaveAttribute("data-schedule-when", "2026-12-15T18:00:00.000Z");
    await expect(card.locator("[data-schedule-when]")).toContainText("Tuesday, December 15, 2026 at 8:00");

    // Ben sees it, with the Google Calendar link and the .ics.
    await ben.page.goto(`/social/r/${roomId}`);
    const benCard = ben.page.locator("[data-schedule]");
    await expect(benCard.locator("[data-schedule-when]")).toContainText("December 15, 2026");
    const google = new URL((await benCard.locator("[data-action=add-to-google-calendar]").getAttribute("href"))!);
    expect(google.searchParams.get("dates")).toBe("20261215T180000Z/20261215T193000Z");
    const [download] = await Promise.all([
      ben.page.waitForEvent("download"),
      benCard.locator("[data-action=download-ics]").click(),
    ]);
    expect(download.suggestedFilename()).toBe("Tuesday chavruta.ics");
    const file = await (await download.createReadStream()).toArray();
    const text = Buffer.concat(file).toString("utf8");
    expect(text).toContain(`UID:room-${roomId}@social.sefaria.org`);
    expect(text).toContain("DTSTART:20261215T180000Z");

    // Ben turns on his feed in Settings; a calendar app reads it without a token.
    await ben.page.goto("/social/settings?tab=calendar");
    await ben.page.locator("[data-action=new-calendar-feed]").click();
    const address = await ben.page.locator("[data-calendar-feed-address]").inputValue();
    expect(address).toMatch(new RegExp(`^${API}/api/v1/calendar/feed/[A-Za-z0-9_-]{43}$`));
    const feed = await fetch(address);
    expect(feed.status).toBe(200);
    expect(feed.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(await feed.text()).toContain(`UID:room-${roomId}@social.sefaria.org`);
    await ben.page.locator("[data-action=calendar-feed-off]").click();
    await expect(ben.page.locator("[data-calendar-feed]")).toHaveAttribute("data-calendar-feed", "off");
    expect((await fetch(address)).status).toBe(404);

    await rachel.context.close();
    await ben.context.close();
  });
});
