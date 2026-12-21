// Spec 100 AC-002 and AC-009 on the harness with the real social server: Rachel invites Miriam by @handle; Miriam answers in
// Activity. Join accepts and takes her into the room with no Join in the lobby; Decline answers without joining; the answer
// replaces the buttons, also after a reload. By keyboard the buttons are named with the room's title and a decline is said in a
// polite live region; in Hebrew the same, right to left. Two browser contexts and shared server state: desktop only.
// @feature ROOM-057 Answering an invitation, and the inviter's list
import { expect, test, type Browser, type Page } from "@playwright/test";
import { z } from "zod";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
const TITLE = "Bava Metzia 21";

test.beforeEach(({ browserName }, info) => {
  test.skip(info.project.name !== "desktop" || browserName !== "chromium", "one browser is enough for the journey");
});

async function learner(browser: Browser, persona: Persona, interfaceLang: "english" | "hebrew" = "english") {
  const context = await browser.newContext();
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
      slices: { "sefaria.settings": { v: 1, value: {} } },
    },
  );
  return { context, page: await context.newPage(), token };
}

async function api(token: string, method: string, path: string, body?: unknown) {
  return fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000), // connecting and reading together: the stack is local
  });
}

/** The answers read here, parsed before their ids are used. */
const roomSchema = z.object({ id: z.uuid() });
const notificationsSchema = z.object({
  notifications: z.array(
    z.object({
      kind: z.string(),
      room: z.object({ id: z.uuid() }).nullable(),
      invitation: z.object({ id: z.uuid(), status: z.enum(["pending", "accepted", "declined"]) }).nullable(),
    }),
  ),
});

/** Rachel owns a room and has invited Miriam by her handle; both are signed in, Miriam in the given language. */
async function invited(browser: Browser, seed: number, lang: "english" | "hebrew" = "english") {
  // Each test, and each repeat of it, has its own people with their own names: profiles made at the same moment for people
  // with one name race for one handle.
  const base = seed + test.info().repeatEachIndex * 1000;
  const rachelName = `Rachel ${base}`;
  const rachel = await learner(browser, { id: base + 1, name: rachelName });
  const miriam = await learner(browser, { id: base + 2, name: `Miriam ${base}` }, lang);
  const handle = `miriam_${base}_${Date.now().toString(36)}`;
  expect((await api(miriam.token, "PATCH", "/api/v1/profiles/me", { handle })).status).toBe(200);
  const created = await api(rachel.token, "POST", "/api/v1/rooms", { title: TITLE });
  expect(created.status).toBe(201);
  const room = roomSchema.parse(await created.json());
  const sent = await api(rachel.token, "POST", `/api/v1/rooms/${room.id}/invites`, { to: [`@${handle}`] });
  expect(sent.status).toBe(200);
  const invitationOf = async () => {
    const list = notificationsSchema.parse(await (await api(miriam.token, "GET", "/api/v1/notifications")).json());
    return list.notifications.find((n) => n.kind === "room_invite" && n.room?.id === room.id)?.invitation ?? null;
  };
  const statusOf = async () => (await invitationOf())?.status;
  const invitation = await invitationOf();
  expect(invitation?.status).toBe("pending");
  /** Her invitation to this room in Activity (another run may have invited her to another room). */
  const itemIn = (page: Page) =>
    page.locator("[data-notification=room_invite]").filter({ has: page.locator(`[data-invitation="${invitation!.id}"]`) });
  const close = async () => {
    await rachel.context.close();
    await miriam.context.close();
  };
  return { rachel, rachelName, miriam, room, statusOf, itemIn, close };
}

test.describe("answering an invitation in Activity", () => {
  // @ac 100/AC-002
  test("Join accepts and enters the room with no Join in the lobby; Activity then says Accepted with no buttons", async ({
    browser,
  }) => {
    const { rachelName, miriam, room, statusOf, itemIn, close } = await invited(browser, 10_100);
    const page = miriam.page;
    await page.goto("/social/notifications");
    const item = itemIn(page);
    await expect(item).toContainText(`${rachelName} invited you to ${TITLE}`);
    await item.getByRole("button", { name: `Join ${TITLE}` }).click();
    // In the room's context (spec 049): the reader carries the room's ctx, and no lobby was shown.
    await expect(page.locator("[data-harness=location]")).toContainText(`ctx=social.room.${room.id}`);
    expect(await statusOf()).toBe("accepted");

    await page.goto("/social/notifications");
    const answered = itemIn(page);
    await expect(answered.locator("[data-invitation-answer]")).toHaveText("Accepted");
    await expect(answered.getByRole("button")).toHaveCount(0);
    await close();
  });

  // @ac 100/AC-002
  test("Decline answers without joining; Activity says Declined with no buttons", async ({ browser }) => {
    const { miriam, room, statusOf, itemIn, close } = await invited(browser, 10_200);
    const page = miriam.page;
    await page.goto("/social/notifications");
    const item = itemIn(page);
    await item.getByRole("button", { name: `Decline ${TITLE}` }).click();
    await expect(item.locator("[data-invitation-answer]")).toHaveText("Declined");
    await expect(item.getByRole("button")).toHaveCount(0);
    expect(await statusOf()).toBe("declined");

    // Not a member: her lobby offers Join.
    await page.goto(`/social/r/${room.id}`);
    await expect(page.getByRole("button", { name: "Join" })).toBeVisible();
    await page.goto("/social/notifications");
    await expect(itemIn(page).locator("[data-invitation-answer]")).toHaveText("Declined");
    await close();
  });

  // @ac 100/AC-009
  test("by keyboard: Tab reaches Join and Decline named by the room, Enter on Decline is announced politely", async ({
    browser,
  }) => {
    const { miriam, statusOf, itemIn, close } = await invited(browser, 10_300);
    const page = miriam.page;
    await page.goto("/social/notifications");
    const item = itemIn(page);
    const join = item.getByRole("button", { name: `Join ${TITLE}` });
    const decline = item.getByRole("button", { name: `Decline ${TITLE}` });
    await expect(join).toBeVisible();
    await expect(decline).toBeVisible();
    // From the invitation's sentence, Tab reaches Join, then Decline.
    await item.getByRole("link").first().focus();
    await page.keyboard.press("Tab");
    await expect(join).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(decline).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(item.locator("[aria-live=polite]")).toHaveText(`You declined the invitation to ${TITLE}`);
    await expect(item.locator("[data-invitation-answer]")).toBeFocused();
    expect(await statusOf()).toBe("declined");
    await close();
  });

  // @ac 100/AC-009
  test("in Hebrew: the buttons, the answer and the announcement are Hebrew, right to left", async ({ browser }) => {
    const { miriam, itemIn, close } = await invited(browser, 10_400, "hebrew");
    const page = miriam.page;
    await page.goto("/social/notifications");
    const item = itemIn(page);
    const actions = item.locator("[data-invitation-status]");
    await expect(actions).toHaveAttribute("dir", "rtl");
    await expect(actions).toHaveAttribute("lang", "he");
    await expect(item.getByRole("button", { name: `הצטרפות אל ${TITLE}` })).toHaveText("הצטרפות");
    await item.getByRole("button", { name: `דחיית ההזמנה אל ${TITLE}` }).click();
    await expect(item.locator("[data-invitation-answer]")).toHaveText("נדחתה");
    await expect(item.locator("[aria-live=polite]")).toHaveText(`דחית את ההזמנה אל ${TITLE}`);
    await close();
  });
});
