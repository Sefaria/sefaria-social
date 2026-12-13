// Spec 076 in a browser: a chavruta invitation by @handle, answered in Activity, with its answer in the inviter's Invite card.
// The real social server (Postgres), the relay and the harness, two people in two browser contexts. No email is involved.
import { expect, test, type Browser } from "@playwright/test";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;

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
      slices: { "sefaria.settings": { v: 1, value: {} }, "sefaria.scroll": { v: 1, value: { seg: 1 } } },
      sliceScopes: { "sefaria.settings": "personal" },
    },
  );
  return { context, page: await context.newPage(), token };
}

async function api(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: res.status === 204 ? null : ((await res.json()) as Record<string, unknown>) };
}

test.describe("invitations with an answer (spec 076)", () => {
  // @feature ROOM-057 Invite people to a session, a chavruta or a shiur, and see who accepted or declined
  // @ac 076/AC-001
  // @ac 076/AC-003
  // @ac 076/AC-005
  test("a chavruta invitation: the invitee declines, then joins; the inviter sees each answer", async ({ browser }) => {
    const rachel = await learner(browser, { id: 7611, name: "Rachel Inviter" });
    const ben = await learner(browser, { id: 7622, name: "Ben Invitee" });
    const handle = `ben_${Date.now().toString(36)}`;
    expect((await api(ben.token, "PATCH", "/api/v1/profiles/me", { handle })).status).toBe(200);

    // Rachel starts a chavruta from the rooms page's Start dialog, choosing its kind.
    await rachel.page.goto("/social/rooms");
    await rachel.page.locator("[data-action=start-room]").first().click();
    await rachel.page.locator("[data-room-name]").fill("Bava Metzia 21");
    await rachel.page.locator("[data-room-kind-choice]").selectOption("chavruta");
    await rachel.page.locator("[data-action=confirm-start-room]").click();
    await expect(rachel.page.locator("[data-harness=ctx]")).toHaveText(/^social\.room\./);
    const roomId = (await rachel.page.locator("[data-harness=ctx]").textContent())!.replace("social.room.", "");

    await rachel.page.goto(`/social/r/${roomId}`);
    await expect(rachel.page.locator("[data-room-kind]")).toHaveText("Chavruta");
    const bar = rachel.page.locator("[data-invite-bar]");
    await bar.getByLabel("Invite by @handle or email").fill(`@${handle}`);
    await bar.locator("[data-action=send-invites]").click();
    await expect(bar.locator(`[data-invite-chip="@${handle}"]`)).toHaveAttribute("data-status", "invited");
    const row = rachel.page.locator("[data-invitations] [data-invitation]");
    await expect(row).toHaveAttribute("data-invitation", "pending");
    await expect(row).toContainText("Waiting");

    // Ben declines in Activity.
    await ben.page.goto("/social/notifications");
    const item = ben.page.locator("[data-notification=room_invite]").first();
    await expect(item).toContainText("Rachel Inviter invited you to the chavruta Bava Metzia 21");
    await item.getByRole("button", { name: "Decline: Bava Metzia 21" }).click();
    await expect(item.locator("[data-invitation-answer]")).toHaveText("Declined");
    expect((await api(ben.token, "GET", `/api/v1/rooms/${roomId}`)).status).toBe(404);
    await rachel.page.reload();
    await expect(row).toHaveAttribute("data-invitation", "declined");

    // He changes his mind: Join takes him into the room, and Rachel sees Accepted.
    await item.getByRole("button", { name: "Join: Bava Metzia 21" }).click();
    await expect(ben.page.locator("[data-harness=ctx]")).toHaveText(`social.room.${roomId}`);
    expect((await api(ben.token, "GET", `/api/v1/rooms/${roomId}`)).json).toMatchObject({ role: "member", kind: "chavruta" });
    await rachel.page.reload();
    await expect(row).toHaveAttribute("data-invitation", "accepted");
    await expect(row).toContainText("Accepted");

    await rachel.context.close();
    await ben.context.close();
  });
});
