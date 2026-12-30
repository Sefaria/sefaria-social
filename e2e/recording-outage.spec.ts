// Spec 108's journey: the server really goes away while a room is being recorded, and comes back. The room's owner records its call
// with the reader moving; the API process both people use is killed for 25 seconds and started again on the same port. The leader is
// told that the recording is reconnecting, the other person in the call sees no change at all, and the finished recording is one
// asset that plays through the interruption with the reader in step.
//
// That API is a process of this test's own (e2e/stack/api.ts) over the stack's database, JWKS, relay and LiveKit, so the journeys
// running beside it keep theirs. Desktop only (playwright.config.ts): two browser contexts and one port.
import { expect, test, type Browser, type Page } from "@playwright/test";
import pg from "pg";
import { z } from "zod";
import { apiProcess } from "./stack/api";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.outageApiPort}`;
const OUTAGE_MS = 25_000;
/** The recorder makes a media chunk this often. */
const CHUNK_MS = 5_000;
const RECONNECTING = "Recording: reconnecting…";
const CALL = 'section[data-social-call="in-call"]';

test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

const server = apiProcess(STACK.outageApiPort);
test.beforeEach(() => server.start());
test.afterEach(() => server.kill());

async function learner(browser: Browser, persona: Persona) {
  const context = await browser.newContext({ permissions: ["camera", "microphone"] });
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
    signal: AbortSignal.timeout(10_000),
  });

const Room = z.object({ id: z.uuid() });
const Recordings = z.object({
  recordings: z.array(z.object({ id: z.uuid(), status: z.string(), durationMs: z.number().nullable() })),
});
const Shiurim = z.object({ shiurim: z.array(z.object({ recordings: z.array(z.object({ id: z.uuid() })) })) });
const Track = z.object({
  messages: z.array(
    z.object({
      seq: z.number(),
      t: z.number(),
      change: z.object({ url: z.string().optional() }).optional(),
      snapshot: z.object({ url: z.string() }).optional(),
    }),
  ),
});
const Manifest = z.object({ durationMs: z.number(), chapters: z.array(z.object({ t: z.number(), ref: z.string() })) });

/** How many media chunks the server counts for a recording. */
async function storedChunks(recordingId: string): Promise<number> {
  const client = new pg.Client({ connectionString: STACK.databaseUrl });
  await client.connect();
  try {
    const { rows } = await client.query("select media_chunks from session_recordings where id = $1", [recordingId]);
    return z.object({ media_chunks: z.number() }).parse(rows[0]).media_chunks;
  } finally {
    await client.end();
  }
}

const location = (page: Page) => page.locator("[data-harness=location]");
const move = (page: Page, path: string) =>
  page.evaluate((p) => (window as unknown as { __fakeHost: { localMove(p: string): void } }).__fakeHost.localMove(p), path);

/** Into the room's call from its lobby, with the camera on, then into its reader. */
async function enter(page: Page, roomId: string) {
  await page.goto(`/social/r/${roomId}`);
  await page.locator('[data-social-page="room"] [data-action="join-call"]').click();
  await page.locator('[data-action="toggle-camera"]').click();
  await page.locator('[data-action="join-now"]').click();
  await expect(page.locator(CALL)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Enter the room" }).click();
  await expect(location(page)).toHaveText(new RegExp(`ctx=social\\.room\\.${roomId}`));
}

/** The media chunks the server took from that page from now on, in the order it took them. */
function storedBy(page: Page): number[] {
  const stored: number[] = [];
  page.on("response", (r) => {
    const seq = new URL(r.url()).pathname.match(/\/media\/(\d+)$/)?.[1];
    if (seq && r.request().method() === "PUT" && r.ok()) stored.push(Number(seq));
  });
  return stored;
}

/** Everything Social says on that page from now on: each different text, with the place being read left out. */
const watchTexts = (page: Page) =>
  page.evaluate(() => {
    const mount = document.querySelector("[data-surface-mount=persistent]")!;
    const seen = new Set<string>();
    const look = () => void seen.add((mount.textContent ?? "").replace(/Genesis \d+/g, "(place)"));
    look();
    new MutationObserver(look).observe(mount, { childList: true, characterData: true, subtree: true });
    (window as unknown as { __texts: Set<string> }).__texts = seen;
  });
const textsSeen = (page: Page) => page.evaluate(() => [...(window as unknown as { __texts: Set<string> }).__texts]);

// @feature SHIUR-015 A recording keeps going through a short loss of the server, and says exactly why when it has to stop
// @ac 108/AC-001
// @ac 108/AC-002
// @ac 108/AC-003
test("a recording goes on while the server is away for 25 seconds, and is one asset that plays through it", async ({
  browser,
}, info) => {
  test.setTimeout(180_000);
  // People of this run's own (--repeat-each): the leader's shiurim are counted.
  const LEADER: Persona = { id: 108_010 + 2 * info.repeatEachIndex, name: "Outage Leader" };
  const MEMBER: Persona = { id: LEADER.id + 1, name: "Outage Member" };
  const leader = await learner(browser, LEADER);
  const member = await learner(browser, MEMBER);
  const created = await api(leader.token, "POST", "/api/v1/rooms", { title: "Through an outage" });
  expect(created.status).toBe(201);
  const room = Room.parse(await created.json());
  expect((await api(member.token, "POST", `/api/v1/rooms/${room.id}/members`)).status).toBeLessThan(300);

  await enter(leader.page, room.id);
  await move(leader.page, "/Genesis.1");
  await expect(location(leader.page)).toHaveText(/^\/Genesis\.1\?/);
  await enter(member.page, room.id);
  await expect(location(member.page)).toHaveText(/^\/Genesis\.1\?/);
  await expect(leader.page.locator(`${CALL} [data-participant="u:${MEMBER.id}"]`)).toBeVisible({ timeout: 20_000 });

  const stored = storedBy(leader.page);
  await leader.page.locator(`${CALL} [data-action="record"]`).click();
  await expect(leader.page.locator(`${CALL} [data-action="stop-recording"]`)).toBeVisible({ timeout: 15_000 });
  const startedAt = Date.now();
  const badge = member.page.locator("[data-recording-badge]").first();
  await expect(badge).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => stored.length, { message: "a chunk is stored before the outage", timeout: 15_000 }).toBeGreaterThan(0);
  await watchTexts(member.page);
  const before = await textsSeen(member.page);

  // The server goes away. The leader is told by the Record control, once for a screen reader, and the recording goes on.
  await server.kill();
  const killedAt = Date.now();
  const outageOver = new Promise<void>((resolve) => setTimeout(resolve, OUTAGE_MS));
  const storedBefore = stored.length;
  const reconnecting = leader.page.locator(`${CALL} [data-recording-reconnecting]`);
  await expect(reconnecting).toHaveText(RECONNECTING, { timeout: 15_000 });
  await expect(leader.page.locator("[data-recording-announcement]")).toHaveText([RECONNECTING]);
  await expect(leader.page.locator(`${CALL} [data-action="stop-recording"]`)).toBeVisible();
  await move(leader.page, "/Genesis.2");
  const movedAt = Date.now() - startedAt;
  await expect(location(member.page), "the room itself goes on").toHaveText(/^\/Genesis\.2\?/);
  await outageOver; // the outage itself: the one wait that is not for a condition
  await expect(reconnecting, "still, just before the server is back").toHaveText(RECONNECTING);
  expect(stored).toHaveLength(storedBefore);

  // It comes back: what was held is stored and the line goes, by itself.
  await server.start();
  const awayMs = Date.now() - killedAt;
  await expect(leader.page.locator("[data-recording-reconnecting]")).toHaveCount(0, { timeout: 45_000 });
  await expect(leader.page.locator("[data-recording-announcement]")).toHaveText([""]);
  await move(leader.page, "/Genesis.3");
  await expect(location(member.page)).toHaveText(/^\/Genesis\.3\?/);
  // Each chunk is five seconds: these reach at least five seconds past this move, so all that was held is among them.
  const pastTheMove = Math.ceil((Date.now() - startedAt) / CHUNK_MS) + 1;
  await expect
    .poll(() => stored.length, { message: "every held chunk and those made since are stored", timeout: 25_000 })
    .toBeGreaterThanOrEqual(pastTheMove);
  await expect(badge).toBeVisible();
  expect(await textsSeen(member.page), "the other person saw no change through all of it").toEqual(before);

  const stoppedAt = Date.now() - startedAt;
  await leader.page.locator(`${CALL} [data-action="stop-recording"]`).click();
  await expect(leader.page.locator(`${CALL} [data-action="record"]`)).toBeEnabled({ timeout: 30_000 });
  await expect(leader.page.locator("[data-recording-error]")).toHaveCount(0);

  // One asset: one recording in the room and in the leader's shiurim, its chunks contiguous from the first, in order.
  const { recordings } = Recordings.parse(await (await api(member.token, "GET", `/api/v1/rooms/${room.id}/recordings`)).json());
  expect(recordings).toHaveLength(1);
  const rec = recordings[0]!;
  expect(rec.status).toBe("ready");
  const { shiurim } = Shiurim.parse(await (await api(leader.token, "GET", "/api/v1/shiurim")).json());
  expect(shiurim).toEqual([{ recordings: [{ id: rec.id }] }]);
  expect(stored).toEqual(Array.from({ length: await storedChunks(rec.id) }, (_, i) => i));

  // Its media is as long as the recording was, the outage included, and its reader timeline has the move made meanwhile, on time.
  await expect.poll(async () => (await fetch(`${API}/api/v1/assets/${rec.id}/manifest`)).status, { timeout: 45_000 }).toBe(200);
  const manifest = Manifest.parse(await (await fetch(`${API}/api/v1/assets/${rec.id}/manifest`)).json());
  expect(manifest.durationMs).toBeGreaterThan(awayMs);
  expect(Math.abs(manifest.durationMs - stoppedAt), `${manifest.durationMs} ms of media of ${stoppedAt} ms`).toBeLessThan(2_000);
  expect(Math.abs(manifest.durationMs - (rec.durationMs ?? 0))).toBeLessThan(2_000);
  const { messages } = Track.parse(await (await api(leader.token, "GET", `/api/v1/recordings/${rec.id}/state`)).json());
  expect(messages.map((m) => m.seq)).toEqual(messages.map((_, i) => messages[0]!.seq + i));
  const moved = messages.find((m) => (m.change?.url ?? m.snapshot?.url ?? "").includes("/Genesis.2"));
  expect(Math.abs((moved?.t ?? 0) - movedAt), `the move is at ${moved?.t} ms; it was made at ${movedAt} ms`).toBeLessThan(2_000);
  expect(manifest.chapters.map((c) => c.ref)).toEqual(["Genesis 1", "Genesis 2", "Genesis 3"]);

  // It plays from inside the interruption and past it, with the reader in step.
  await member.page.goto(`/social/rec/${rec.id}`);
  await member.page.locator('[data-action="play-recording"]').click();
  await expect(location(member.page)).toHaveText(new RegExp(`^/Genesis\\.1\\?ctx=social\\.rec\\.${rec.id}`), { timeout: 20_000 });
  const video = member.page.locator('[data-window-owner="replay"] video');
  const playedTo = () => video.evaluate((v: HTMLVideoElement) => v.currentTime * 1000);
  for (const [i, place] of [/^\/Genesis\.2\?/, /^\/Genesis\.3\?/].entries()) {
    const chapter = manifest.chapters[i + 1]!;
    await member.page.locator(`[data-replay-bar] [data-chapter="${chapter.t}"]`).click();
    await expect(location(member.page)).toHaveText(place, { timeout: 10_000 });
    await expect.poll(playedTo, { message: `plays on from ${chapter.ref}`, timeout: 15_000 }).toBeGreaterThan(chapter.t + 1_000);
    expect(await playedTo()).toBeLessThan(chapter.t + 15_000);
    await expect(location(member.page)).toHaveText(place);
  }

  await leader.context.close();
  await member.context.close();
});
