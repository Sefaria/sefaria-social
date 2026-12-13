// Spec 078's journey: a room's owner records a session with its call and stops; the recording becomes a shiur on their profile,
// they make it public, and someone who was never in the room (signed in, then signed out) opens the shared link and replays it,
// the reader moving with the recording. Runs on the harness with the real social server, the relay and LiveKit in development
// mode (e2e/stack/start.ts); Chromium records its fake camera and microphone, so the media is real WebM with VP8 and Opus.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
const OWNER: Persona = { id: 7801, name: "Shiur Recorder" };
const STRANGER: Persona = { id: 7803, name: "Shiur Listener" };
const TITLE = "Bava Metzia 21 shiur";

test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

async function learner(browser: Browser, persona: Persona | null) {
  const context = await browser.newContext({ permissions: ["camera", "microphone"] });
  const token = persona ? await tokenFor(persona) : "";
  await context.addInitScript(
    (config) => {
      (window as unknown as { __HARNESS_CONFIG__: unknown }).__HARNESS_CONFIG__ = config;
    },
    {
      ...(persona ? { viewer: { id: persona.id, name: persona.name }, token } : {}),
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
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
const location = (page: Page) => page.locator("[data-harness=location]");
const move = (page: Page, path: string) =>
  page.evaluate((p) => (window as unknown as { __fakeHost: { localMove(p: string): void } }).__fakeHost.localMove(p), path);

/**
 * Play from the open recording page, and answer the video's time at the moment the reader reached Genesis 2 (captured in the
 * page by an observer on the harness's location line, so polling adds no delay) and how much audio and video it decoded.
 */
async function replay(page: Page, recordingId: string) {
  await expect(page.locator('[data-action="play-recording"]')).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => {
    const w = window as unknown as { __movedAt?: number };
    const line = document.querySelector("[data-harness=location]")!;
    new MutationObserver(() => {
      if (w.__movedAt === undefined && line.textContent?.startsWith("/Genesis.2"))
        w.__movedAt = document.querySelector<HTMLVideoElement>('[data-window-owner="replay"] video')?.currentTime ?? -1;
    }).observe(line, { childList: true, characterData: true, subtree: true });
  });
  await page.locator('[data-action="play-recording"]').click();
  await expect(location(page)).toHaveText(new RegExp(`ctx=social\\.rec\\.${recordingId}`), { timeout: 20_000 });
  await expect(location(page)).toHaveText(/^\/Genesis\.2\?/, { timeout: 20_000 });
  const video = page.locator('[data-window-owner="replay"] video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 20_000 }).toBeGreaterThan(4);
  const decoded = await video.evaluate((v) => {
    const c = v as HTMLVideoElement & { webkitAudioDecodedByteCount: number; webkitVideoDecodedByteCount: number };
    return { audio: c.webkitAudioDecodedByteCount, video: c.webkitVideoDecodedByteCount };
  });
  const movedAt = await page.evaluate(() => (window as unknown as { __movedAt?: number }).__movedAt ?? -1);
  return { movedAt, decoded };
}

test.describe("spec 078: a recorded session becomes a shiur anyone can replay", () => {
  test.beforeEach(({ browserName }, info) => {
    test.skip(
      info.project.name !== "desktop" || browserName !== "chromium",
      "one browser records, as in recording.spec.ts; the profile list and Share are covered by unit tests on every size",
    );
  });

  // @feature SHIUR-014 A recorded session becomes a shiur that its recorder finds on their profile, shares by link, and anyone replays
  // @ac 078/AC-001
  // @ac 078/AC-004
  // @ac 078/AC-005
  // @ac 078/AC-006
  test("the recorder finds the shiur on their profile, makes it public and shares it; a stranger and a signed-out visitor replay it in step", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const owner = await learner(browser, OWNER);
    const room = (await (await api(owner.token, "POST", "/api/v1/rooms", { title: TITLE })).json()) as { id: string };

    // Record: Genesis 1, then after about three seconds Genesis 2, then stop.
    await owner.page.goto(`/social/r/${room.id}`);
    await owner.page.locator('[data-social-page="room"] [data-action="join-call"]').click();
    await owner.page.locator('[data-action="toggle-camera"]').click();
    await owner.page.locator('[data-action="join-now"]').click();
    await expect(owner.page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 20_000 });
    await owner.page.getByRole("button", { name: "Enter the room" }).click();
    await move(owner.page, "/Genesis.1");
    await owner.page.locator('section[data-social-call="in-call"] [data-action="record"]').click();
    await expect(owner.page.locator("[data-recording-badge]").first()).toBeVisible({ timeout: 15_000 });
    await owner.page.waitForTimeout(3_000); // recorded time before the move
    await move(owner.page, "/Genesis.2");
    await owner.page.waitForTimeout(5_000); // recorded time after it
    await owner.page.locator('[data-action="stop-recording"]').first().click();
    await expect(owner.page.locator('[data-action="record"]').first()).toBeVisible({ timeout: 30_000 });

    // AC-001: the finished recording is a shiur of its own, unlisted, titled with the room.
    type Mine = { id: string; title: string; visibility: string; recordings: { id: string }[] };
    const mine = async () => ((await (await api(owner.token, "GET", "/api/v1/shiurim")).json()) as { shiurim: Mine[] }).shiurim;
    await expect.poll(async () => (await mine()).length, { timeout: 30_000 }).toBe(1);
    const [shiur] = await mine();
    expect({ title: shiur!.title, visibility: shiur!.visibility, recordings: shiur!.recordings.length }).toEqual({
      title: TITLE,
      visibility: "unlisted",
      recordings: 1,
    });
    const recordingId = shiur!.recordings[0]!.id;
    const media = new Uint8Array(await (await fetch(`${API}/api/v1/assets/${recordingId}/media`)).arrayBuffer());
    const text = Buffer.from(media).toString("latin1");
    expect({ opus: text.includes("A_OPUS"), vp8: text.includes("V_VP8") }, "the file has an audio and a video track").toEqual({
      opus: true,
      vp8: true,
    });
    const state = (await (await fetch(`${API}/api/v1/assets/${recordingId}/state`)).json()) as {
      messages: { type: string; t: number; change?: { url?: string }; snapshot?: { url?: string } }[];
    };
    const movedAtMs = state.messages.find((m) => (m.change?.url ?? m.snapshot?.url ?? "").startsWith("/Genesis.2"))!.t;

    // AC-004: the recorder's own profile lists it, and they make it public there.
    const profileId = ((await (await api(owner.token, "GET", "/api/v1/profiles/me")).json()) as { id: string }).id;
    await owner.page.goto(`/social/u/${profileId}`);
    const own = owner.page.locator(`[data-own-shiur="${shiur!.id}"]`);
    await expect(own.getByRole("link", { name: TITLE })).toHaveAttribute("href", `/social/s/${shiur!.id}`);
    await own.getByLabel(`Who can see \u2068“${TITLE}”\u2069`).selectOption("public");
    await expect(own).toHaveAttribute("data-visibility", "public");
    await expect(owner.page.locator(`[data-profile-shiur="${shiur!.id}"]`)).toBeVisible();

    // AC-005: the shiur page and the recording page each offer Share with their own address.
    await owner.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await owner.page.goto(`/social/s/${shiur!.id}`);
    await owner.page.locator("[data-action=share]").click();
    await owner.page.locator("[data-share-item=copy]").click();
    expect(await owner.page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/social/s/${shiur!.id}$`));
    await owner.page.goto(`/social/rec/${recordingId}`);
    await owner.page.locator("[data-action=share]").click();
    await owner.page.locator("[data-share-item=copy]").click();
    expect(await owner.page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/social/rec/${recordingId}$`));

    // AC-006: a signed-in stranger finds it on the recorder's profile, opens the shiur and replays it in step.
    const stranger = await learner(browser, STRANGER);
    await stranger.page.goto(`/social/u/${profileId}`);
    await stranger.page.locator(`[data-profile-shiur="${shiur!.id}"] a`).click();
    await stranger.page.locator(`[data-shiur-recording="${recordingId}"] a`).click();
    const seen = await replay(stranger.page, recordingId);
    expect(Math.abs(seen.movedAt - movedAtMs / 1000), `moved at ${seen.movedAt}s; recorded ${movedAtMs}ms`).toBeLessThan(1);
    expect(seen.decoded.audio, "audio decoded").toBeGreaterThan(0);
    expect(seen.decoded.video, "video decoded").toBeGreaterThan(0);

    // ...and someone signed out, from the shared recording link.
    const anon = await learner(browser, null);
    await anon.page.goto(`/social/rec/${recordingId}`);
    const heard = await replay(anon.page, recordingId);
    expect(Math.abs(heard.movedAt - movedAtMs / 1000), `moved at ${heard.movedAt}s; recorded ${movedAtMs}ms`).toBeLessThan(1);
    expect(heard.decoded.audio, "audio decoded").toBeGreaterThan(0);

    // Evidence for the PR: the recorded move, and when each viewer's reader followed it.
    console.log(`078 sync: recorded ${movedAtMs}ms; stranger ${JSON.stringify(seen)}; signed out ${JSON.stringify(heard)}`);
    for (const c of [owner, stranger, anon]) await c.context.close();
  });
});
