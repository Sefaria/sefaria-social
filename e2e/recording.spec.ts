// Specs 041 and 042's journey: a room's owner records a session with its call, and a member plays it back in the reader. Runs on
// the harness with the real social server, the relay and LiveKit in development mode (e2e/stack/start.ts); Chromium records its
// fake camera through the recorder's canvas and MediaRecorder, so the media track is real WebM. Everything is checked from the
// page and the API: the badge, the stored chunks and state, the reader following the recording, the video playing.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { z } from "zod";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
const OWNER: Persona = { id: 7101, name: "Recording Owner" };
const MEMBER: Persona = { id: 7102, name: "Recording Member" };
const SHIUR_OWNER: Persona = { id: 7103, name: "Shiur Owner" };
const OUTSIDER: Persona = { id: 7104, name: "Signed-in Outsider" };

test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

/** A browser context for a persona, or for someone signed out (no persona: no viewer, no token). */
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
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

const location = (page: Page) => page.locator("[data-harness=location]");
const move = (page: Page, path: string) =>
  page.evaluate((p) => (window as unknown as { __fakeHost: { localMove(p: string): void } }).__fakeHost.localMove(p), path);

test.describe("recording a room's session and playing it back", () => {
  test.beforeEach(({ browserName }, info) => {
    test.skip(
      info.project.name !== "desktop" || browserName !== "chromium",
      "one browser records; the phone strip is covered by unit tests",
    );
  });

  // @feature SESS-064 Record a room's session (state and call media) in the owner's browser
  // @feature SESS-065 Replay a recording in the reader with the video in the floating window
  // @feature SHIUR-005 Processing a recording into a seekable asset with a manifest and chapters
  // @feature SHIUR-006 The shiur player: a bar with chapters, the talking head in place, open to anyone
  test("the owner records the call and the reader; a member plays it back and the reader follows the recording", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const owner = await learner(browser, OWNER);
    const member = await learner(browser, MEMBER);

    const created = await api(owner.token, "POST", "/api/v1/rooms", { title: "Recorded chavruta" });
    expect(created.status).toBe(201);
    const room = (await created.json()) as { id: string };
    expect((await api(member.token, "POST", `/api/v1/rooms/${room.id}/members`)).status).toBeLessThan(300);

    // The owner joins the room's call with the camera on, then enters the room (leading the reader) and reads Genesis 1.
    await owner.page.goto(`/social/r/${room.id}`);
    await owner.page.locator('[data-social-page="room"] [data-action="join-call"]').click();
    await owner.page.locator('[data-action="toggle-camera"]').click();
    await owner.page.locator('[data-action="join-now"]').click();
    await expect(owner.page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 20_000 });
    await owner.page.getByRole("button", { name: "Enter the room" }).click();
    await expect(location(owner.page)).toHaveText(new RegExp(`ctx=social\\.room\\.${room.id}`));
    await move(owner.page, "/Genesis.1");
    await expect(location(owner.page)).toHaveText(new RegExp(`^/Genesis\\.1\\?`));

    // Record from the call window while reading: everyone in the room is told (AC-006), the reader moves, then Stop.
    await owner.page.locator('section[data-social-call="in-call"] [data-action="record"]').click();
    await expect(owner.page.locator("[data-recording-badge]").first()).toBeVisible({ timeout: 15_000 });
    const running = (await (await api(member.token, "GET", `/api/v1/rooms/${room.id}`)).json()) as { recording?: boolean };
    expect(running.recording, "the room says it is being recorded").toBe(true);
    await owner.page.waitForTimeout(3_000);
    await move(owner.page, "/Genesis.2");
    await owner.page.waitForTimeout(4_000);
    await owner.page.locator('[data-action="stop-recording"]').first().click();
    await expect(owner.page.locator('[data-action="record"]').first()).toBeVisible({ timeout: 30_000 });

    // The server holds a ready recording (the last chunk and finish arrive after Stop): media chunks and a state track from
    // keyframe to keyframe (AC-007).
    type Listed = { id: string; status: string; durationMs: number | null; mediaBytes?: number };
    const listed = async () =>
      ((await (await api(member.token, "GET", `/api/v1/rooms/${room.id}/recordings`)).json()) as { recordings: Listed[] })
        .recordings;
    await expect.poll(async () => (await listed())[0]?.status, { timeout: 20_000 }).toBe("ready");
    const recordings = await listed();
    expect(recordings).toHaveLength(1);
    const rec = recordings[0]!;
    expect(rec.durationMs ?? 0).toBeGreaterThan(5_000);
    const track = (await (await api(member.token, "GET", `/api/v1/recordings/${rec.id}/state`)).json()) as {
      v: number;
      messages: { type: string; snapshot?: { url: string } }[];
    };
    expect(track.v).toBe(1);
    expect(track.messages[0]?.type).toBe("keyframe");
    expect(track.messages.at(-1)?.type).toBe("keyframe");
    expect(track.messages.at(-1)?.snapshot?.url).toContain("/Genesis.2");
    const media = await api(member.token, "GET", `/api/v1/recordings/${rec.id}/media`);
    expect(media.headers.get("content-type")).toMatch(/^video\//);
    expect((await media.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
    const ended = (await (await api(member.token, "GET", `/api/v1/rooms/${room.id}`)).json()) as { recording?: boolean };
    expect(ended.recording, "the badge's source is gone after Stop").toBeUndefined();

    // Spec 052: the server processes it into a seekable asset with chapters, readable by anyone with its link (spec 051).
    await expect.poll(async () => (await fetch(`${API}/api/v1/assets/${rec.id}/manifest`)).status, { timeout: 30_000 }).toBe(200);
    const manifest = (await (await fetch(`${API}/api/v1/assets/${rec.id}/manifest`)).json()) as {
      durationMs: number;
      chapters: { ref: string }[];
    };
    expect(manifest.durationMs).toBeGreaterThan(5_000);
    expect(manifest.chapters.length).toBeGreaterThan(0);
    const range = await fetch(`${API}/api/v1/assets/${rec.id}/media`, { headers: { range: "bytes=0-1023" } });
    expect(range.status).toBe(206);
    expect(range.headers.get("content-range")).toMatch(/^bytes 0-1023\/\d+$/);

    // The member finds it in the lobby, opens its page and plays it in the reader (042).
    await member.page.goto(`/social/r/${room.id}`);
    await member.page.locator(`[data-recording-id="${rec.id}"] a`).first().click();
    await expect(member.page.locator('[data-action="play-recording"]')).toBeVisible();
    await member.page.locator('[data-action="play-recording"]').click();
    await expect(location(member.page)).toHaveText(new RegExp(`^/Genesis\\.1\\?ctx=social\\.rec\\.${rec.id}`), {
      timeout: 20_000,
    });
    await expect
      .poll(
        () =>
          member.page
            .locator('[data-window-owner="replay"] video')
            .evaluate((v: HTMLVideoElement) => v.currentTime)
            .catch(() => 0),
        {
          timeout: 20_000,
        },
      )
      .toBeGreaterThan(0.5);
    // Spec 053: the player bar at the bottom, with the chapters.
    await expect(member.page.locator("[data-replay-bar]")).toBeVisible();
    await expect(member.page.locator("[data-replay-bar] [data-chapter]")).toHaveCount(manifest.chapters.length);
    // The reader follows the recording past the move at about 3 seconds.
    await expect(location(member.page)).toHaveText(new RegExp(`^/Genesis\\.2\\?ctx=social\\.rec\\.${rec.id}`), {
      timeout: 15_000,
    });
    // Close: the media stops and the context is gone; the reader stays where it is.
    await member.page.locator('[data-action="replay-close"]').click();
    await expect(location(member.page)).toHaveText("/Genesis.2");

    await owner.context.close();
    await member.context.close();
  });

  // @ac 079/AC-009
  // @ac 079/AC-010
  // @ac 079/AC-011
  // @ac 079/AC-012
  // @feature SHIUR-014 A finished recording becomes a shiur its recorder finds on their profile and shares by link
  test("anyone with the shiur link replays it in step, and a private shiur is not found by anyone but its owner", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const owner = await learner(browser, SHIUR_OWNER);
    const created = await api(owner.token, "POST", "/api/v1/rooms", { title: "Shared shiur" });
    expect(created.status).toBe(201);
    const room = z.object({ id: z.uuid() }).parse(await created.json());

    // The owner records Genesis 1, then Genesis 2 a few seconds in, and finishes.
    await owner.page.goto(`/social/r/${room.id}`);
    await owner.page.locator('[data-social-page="room"] [data-action="join-call"]').click();
    await owner.page.locator('[data-action="toggle-camera"]').click();
    await owner.page.locator('[data-action="join-now"]').click();
    await expect(owner.page.locator('section[data-social-call="in-call"]')).toBeVisible({ timeout: 20_000 });
    await owner.page.getByRole("button", { name: "Enter the room" }).click();
    await expect(location(owner.page)).toHaveText(new RegExp(`ctx=social\\.room\\.${room.id}`));
    await move(owner.page, "/Genesis.1");
    await expect(location(owner.page)).toHaveText(new RegExp(`^/Genesis\\.1\\?`));
    await owner.page.locator('section[data-social-call="in-call"] [data-action="record"]').click();
    await expect(owner.page.locator("[data-recording-badge]").first()).toBeVisible({ timeout: 15_000 });
    await owner.page.waitForTimeout(3_000);
    await move(owner.page, "/Genesis.2");
    await owner.page.waitForTimeout(5_000);
    await owner.page.locator('[data-action="stop-recording"]').first().click();
    await expect(owner.page.locator('[data-action="record"]').first()).toBeVisible({ timeout: 30_000 });

    // The shiur is found through the owner's own list, not by guessing: it holds the recording.
    const mineSchema = z.object({
      shiurim: z.array(z.object({ id: z.string(), visibility: z.string(), recordings: z.array(z.object({ id: z.string() })) })),
    });
    const mine = async () => mineSchema.parse(await (await api(owner.token, "GET", "/api/v1/shiurim")).json()).shiurim;
    await expect.poll(async () => (await mine()).length, { timeout: 30_000 }).toBe(1);
    const shiur = (await mine())[0]!;
    const rec = shiur.recordings[0]!;
    await expect
      .poll(
        async () => (await fetch(`${API}/api/v1/assets/${rec.id}/manifest`, { signal: AbortSignal.timeout(10_000) })).status,
        { timeout: 30_000 },
      )
      .toBe(200);
    expect(shiur.visibility).toBe("unlisted");

    // When the recorded reader first moved to Genesis 2, in seconds.
    const trackSchema = z.object({
      messages: z.array(
        z.object({
          t: z.number(),
          change: z.object({ url: z.string().optional() }).optional(),
          snapshot: z.object({ url: z.string() }).optional(),
        }),
      ),
    });
    const track = trackSchema.parse(await (await api(owner.token, "GET", `/api/v1/recordings/${rec.id}/state`)).json());
    const moved = track.messages.find((m) => m.t > 0 && (m.change?.url ?? m.snapshot?.url ?? "").includes("/Genesis.2"));
    expect(moved, "the state track records the move to Genesis 2").toBeDefined();
    const movedAt = moved!.t / 1000;

    // Plays the recording from `start`, and checks the reader, the video and the audio.
    const replay = async (page: Page, start: string, viaShiur: boolean) => {
      await page.goto(start);
      if (viaShiur) await page.locator(`[data-shiur-recording="${rec.id}"] a`).click();
      await page.locator('[data-action="play-recording"]').click();
      await expect(location(page)).toHaveText(new RegExp(`^/Genesis\\.1\\?ctx=social\\.rec\\.${rec.id}`), { timeout: 20_000 });
      await page.evaluate(() => {
        const w = window as unknown as { __places: { text: string; at: number }[] };
        w.__places = [];
        const node = document.querySelector("[data-harness=location]")!;
        new MutationObserver(() => {
          const v = document.querySelector<HTMLVideoElement>('[data-window-owner="replay"] video');
          w.__places.push({ text: node.textContent ?? "", at: v?.currentTime ?? -1 });
        }).observe(node, { childList: true, characterData: true, subtree: true });
      });
      await expect(location(page)).toHaveText(new RegExp(`^/Genesis\\.2\\?ctx=social\\.rec\\.${rec.id}`), { timeout: 20_000 });
      const places = await page.evaluate(() => (window as unknown as { __places: { text: string; at: number }[] }).__places);
      const arrival = places.find((p) => p.text.startsWith("/Genesis.2"))!;
      expect(
        Math.abs(arrival.at - movedAt),
        `Genesis 2 appeared at ${arrival.at}s of video; recorded at ${movedAt}s`,
      ).toBeLessThanOrEqual(1);
      const video = page.locator('[data-window-owner="replay"] video');
      const t0 = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 10_000 }).toBeGreaterThan(t0);
      await expect
        .poll(
          () =>
            video.evaluate(
              (v) => (v as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount ?? 0,
            ),
          {
            timeout: 10_000,
          },
        )
        .toBeGreaterThan(0);
    };

    // AC-009 and AC-012: Share on the shiur page by keyboard, and its menu's first item takes focus; Escape returns to the button.
    const shiurPath = `/social/s/${shiur.id}`;
    await owner.page.goto(shiurPath);
    const share = owner.page.locator('[data-action="share"]');
    await share.focus();
    await owner.page.keyboard.press("Enter");
    await expect(owner.page.locator('[data-share-item="copy"]')).toBeFocused();
    await owner.page.keyboard.press("Escape");
    await expect(share).toBeFocused();
    await owner.page.goto(`/social/rec/${rec.id}`);
    await expect(owner.page.locator('[data-action="share"]')).toBeVisible();

    // AC-010: a signed-in non-member, then someone signed out, follow the shiur link; someone signed out opens the recording.
    const outsider = await learner(browser, OUTSIDER);
    await replay(outsider.page, shiurPath, true);
    await outsider.context.close();
    const anon = await learner(browser, null);
    await replay(anon.page, shiurPath, true);
    await anon.context.close();
    const anon2 = await learner(browser, null);
    await replay(anon2.page, `/social/rec/${rec.id}`, false);
    await anon2.context.close();

    // AC-011: private, the non-member's link shows the not-found page; the owner still opens it.
    expect((await api(owner.token, "PATCH", `/api/v1/shiurim/${shiur.id}`, { visibility: "private" })).status).toBeLessThan(300);
    const outsider2 = await learner(browser, OUTSIDER);
    await outsider2.page.goto(shiurPath);
    await expect(outsider2.page.locator("[data-shiur-missing]")).toBeVisible();
    await outsider2.context.close();
    await owner.page.goto(shiurPath);
    await expect(owner.page.locator(`[data-shiur-recording="${rec.id}"]`)).toBeVisible();
    await expect(owner.page.locator("[data-shiur-missing]")).toHaveCount(0);

    await owner.context.close();
  });
});
