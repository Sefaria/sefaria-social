// Spec 112's journeys: learners in a room on the harness (a fake reader with SurfaceHost 1.4, over Genesis 11 and 12 in Hebrew and
// English). The words one selects with the mouse are marked on the others' pages, or the whole verse where the page shows another
// text, with a marked circle beside the verse; a follower sees and shares highlights too; and the circle in Hebrew and in the dark.
//
// What each page draws is written down by the page itself, once a frame (`watchMarks`), so a time is the difference between two
// moments the pages noted, not how fast the test asks. One slow moment of a busy machine must not fail a journey, and code that is
// too slow is slow every time: so each time limit is held by the median of three rounds, and what happens by every round.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { STACK } from "./stack/config";
import { tokenFor, type Persona } from "./stack/tokens";

const API = `http://127.0.0.1:${STACK.apiPort}`;
/** A selection is sent once it has been still this long (AC-002), and shown or gone within a second (AC-003, AC-006). */
const STILL_MS = 300;
const LIMIT_MS = 1_000;

interface Position {
  ref: string;
  lang: string;
  start: number;
  end: number;
}
interface Drawn {
  /** The words drawn as highlighted, each with its verse and the colour asked for. */
  words: { ref: string; text: string; tone: string }[];
  /** The verses washed whole. */
  verses: string[];
}
interface Notes {
  /** Everything this page has drawn, whenever it changed. */
  drawn: (Drawn & { at: number })[];
  /** When the words selected on this page last changed. */
  selectedAt: number;
}
type Harness = Window & {
  __notes: Notes;
  __fakeHost: { localMove(path: string, slices: Record<string, { v: number; value: unknown }>): void };
};

/** Runs in the page, before anything else: notes what is drawn on the text at every frame, as the browser holds it. */
function watchMarks() {
  const notes: Notes = { drawn: [], selectedAt: 0 };
  (window as unknown as Harness).__notes = notes;
  // The browser can fire for a selection that is the same: that is no change.
  let selection = "";
  document.addEventListener("selectionchange", () => {
    const now = getSelection()?.toString() ?? "";
    if (now !== selection) notes.selectedAt = Date.now();
    selection = now;
  });
  const NAME = "surface-mark-";
  let last = JSON.stringify({ words: [], verses: [] });
  const look = () => {
    const words = [...CSS.highlights].flatMap(([name, ranges]) =>
      name.startsWith(NAME)
        ? [...ranges].map((range) => ({
            ref: range.startContainer.parentElement?.closest("[data-ref]")?.getAttribute("data-ref") ?? "",
            text: range.toString(),
            tone: `#${name.slice(NAME.length)}`,
          }))
        : [],
    );
    const verses = [...document.querySelectorAll("[data-surface-marks]")].map((el) => el.getAttribute("data-ref") ?? "");
    const now = JSON.stringify({ words, verses });
    if (now !== last) notes.drawn.push({ at: Date.now(), words, verses });
    last = now;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

interface Shows {
  lang: "he" | "en";
  version?: string;
}
const HEBREW: Shows = { lang: "he", version: "masoretic" };

async function learner(
  browser: Browser,
  persona: Persona,
  shows: Shows,
  more: { interfaceLang?: "hebrew"; theme?: "dark" } = {},
) {
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const token = await tokenFor(persona);
  await context.addInitScript(watchMarks);
  await context.addInitScript(
    (config) => {
      (window as unknown as { __HARNESS_CONFIG__: unknown }).__HARNESS_CONFIG__ = config;
    },
    {
      viewer: { id: persona.id, name: persona.name },
      token,
      apiOrigin: API,
      relayOrigin: `ws://127.0.0.1:${STACK.relayPort}`,
      slices: { "sefaria.scroll": { v: 1, value: { p0: { ref: "Genesis 12:1", offset: 0 } } } },
      shows,
      ...more,
    },
  );
  /** Every message on this person's sockets, both ways, whichever page they have open. */
  const frames: string[] = [];
  context.on("page", (opened) =>
    opened.on("websocket", (socket) => {
      const keep = ({ payload }: { payload: string | Buffer }) => void frames.push(payload.toString());
      socket.on("framesent", keep);
      socket.on("framereceived", keep);
    }),
  );
  return { context, page: await context.newPage(), token, frames };
}
type Learner = Awaited<ReturnType<typeof learner>>;

/** A room of the first one's, with the others as members. */
async function roomOf(owner: Learner, ...members: Learner[]): Promise<string> {
  const created = await fetch(`${API}/api/v1/rooms`, {
    method: "POST",
    headers: { authorization: `Bearer ${owner.token}`, "content-type": "application/json" },
    body: JSON.stringify({ title: "Words in Lech Lecha" }),
  });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  for (const { token } of members) {
    const joined = await fetch(`${API}/api/v1/rooms/${id}/members`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(joined.ok).toBe(true);
  }
  return id;
}

/** The room's window, which says whom one follows, open or folded to its pill. */
const roomWindow = (page: Page) => page.locator("[data-room-window]");
const verse = (page: Page, ref: string) => page.locator(`[role="group"][data-ref="${ref}"]`);
const readAt = (page: Page, path: string, ref: string) =>
  page.evaluate(
    ([p, r]) =>
      (window as unknown as Harness).__fakeHost.localMove(p, {
        "sefaria.scroll": { v: 1, value: { p0: { ref: r, offset: 0 } } },
      }),
    [path, ref] as const,
  );

/** Folds the room's window to its pill: open, it lies over the verses. */
async function fold(page: Page) {
  await page.locator("[data-action=hide-room-window]").click();
  await expect(roomWindow(page)).toHaveAttribute("data-room-window", "collapsed");
}

/** The owner comes in and leads, on Genesis 12. */
async function lead({ page }: Learner, room: string) {
  await page.goto(`/social/r/${room}`);
  await page.locator("[data-action=enter]").click();
  await expect(roomWindow(page)).toContainText("You are leading", { timeout: 15_000 });
  await readAt(page, "/Genesis.12", "Genesis 12:1");
  await fold(page);
}

/** A member comes in, and follows whoever leads. */
async function comeIn({ page }: Learner, room: string) {
  await page.goto(`/social/r/${room}`);
  await page.locator("[data-action=enter]").click();
  await expect(page.locator("[data-harness=location]")).toHaveText(`/Genesis.12?ctx=social.room.${room}`, { timeout: 15_000 });
  await fold(page);
}

/** Then reads alone, at a verse. */
async function readAlone(who: Learner, room: string, ref: string) {
  await comeIn(who, room);
  await readAt(who.page, "/Genesis.11", ref);
  await expect(roomWindow(who.page)).toContainText("You are on your own", { timeout: 15_000 });
}

/** The words of a verse as it is shown, from one to another (counted from 0). */
const wordsOf = async (page: Page, ref: string, from: number, to: number) =>
  ((await verse(page, ref).locator("p").textContent()) ?? "")
    .split(" ")
    .slice(from, to + 1)
    .join(" ");

/** Selects whole words in a verse with the mouse, as a person does: a double click held down on the first, dragged to the last. */
async function selectWords(page: Page, ref: string, from: number, to: number) {
  const text = verse(page, ref).locator("p");
  await text.evaluate((p) => p.scrollIntoView({ block: "center" }));
  const [first, last] = await text.evaluate(
    (p, wanted) => {
      const node = p.firstChild as Text;
      const words = node.data.split(" ");
      return wanted.map((n) => {
        const range = document.createRange();
        const start = words.slice(0, n).join(" ").length + (n ? 1 : 0);
        range.setStart(node, start);
        range.setEnd(node, start + words[n]!.length);
        const box = range.getClientRects()[0]!;
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      });
    },
    [from, to],
  );
  await page.mouse.click(first!.x, first!.y);
  await page.mouse.move(first!.x, first!.y);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.move(last!.x, last!.y, { steps: 5 });
  await page.mouse.up({ clickCount: 2 });
}

const selected = (page: Page) => page.evaluate(() => getSelection()?.toString() ?? "");
const selectedAt = (page: Page) => page.evaluate(() => (window as unknown as Harness).__notes.selectedAt);
const notes = (page: Page) => page.evaluate(() => (window as unknown as Harness).__notes.drawn);
/** What the page draws on its text now, without the colours. */
const drawn = async (page: Page) => {
  const now = (await notes(page)).at(-1);
  return { words: (now?.words ?? []).map(({ ref, text }) => [ref, text]), verses: now?.verses ?? [] };
};
/** When the page began to draw what it draws now. */
const drawnAt = async (page: Page) => (await notes(page)).at(-1)?.at ?? NaN;
/** The middle one of three. */
const median = (times: number[]) => [...times].sort((a, b) => a - b)[1];
const NOTHING = { words: [], verses: [] };

const highlighters = (page: Page) => page.locator("button[data-circle][data-highlighting]");
const names = (page: Page) => highlighters(page).evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")));

/** What a copy of the selection puts on the clipboard. */
async function copied(page: Page) {
  await page.bringToFront();
  await page.evaluate(() => navigator.clipboard.writeText("nothing was copied"));
  await page.keyboard.press("ControlOrMeta+c");
  return page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return Promise.all(["text/plain", "text/html"].map(async (type) => (await item!.getType(type)).text()));
  });
}

test.describe("shared highlights in a room", () => {
  test.beforeEach(({ browserName }, info) => {
    test.skip(info.project.name !== "desktop" || browserName !== "chromium", "one browser is enough for the journey");
  });

  // @feature SESS-090 In a room, the words one learner selects are highlighted for everyone, with that learner's circle beside the verse
  // @ac 112/AC-002
  // @ac 112/AC-003
  // @ac 112/AC-004
  // @ac 112/AC-005
  // @ac 112/AC-006
  test("the words one learner selects are marked for the others, move with them, and go when they do", async ({ browser }) => {
    test.setTimeout(90_000);
    const leader = await learner(browser, { id: 7711, name: "Dana" }, HEBREW);
    const other = await learner(browser, { id: 7712, name: "Avi" }, HEBREW);
    const english = await learner(browser, { id: 7713, name: "Miriam" }, { lang: "en" });
    const room = await roomOf(leader, other, english);
    await lead(leader, room);
    await readAlone(other, room, "Genesis 11:4");
    await readAlone(english, room, "Genesis 11:4");

    // Avi has the verse selected himself, and has scrolled a little. What a copy gives is known before any highlight.
    const V3 = "Genesis 12:3";
    // (Every word of it: the mark that ends a verse is not one.)
    const whole = (await wordsOf(other.page, V3, 0, 99)).replace("׃", "");
    await selectWords(other.page, V3, 0, whole.split(" ").length - 1);
    expect(await selected(other.page)).toBe(whole);
    await other.page.evaluate(() => scrollTo(0, 60));
    const before = { selection: whole, scroll: 60, copy: await copied(other.page) };
    expect(before.copy[0]).toBe(whole);
    const now = async () => ({
      selection: await selected(other.page),
      scroll: await other.page.evaluate(() => scrollY),
      copy: await copied(other.page),
    });
    expect(await now()).toEqual(before);
    // His own is shared like anyone's, so Miriam has that verse marked all along.
    await expect.poll(() => drawn(leader.page)).toEqual({ words: [[V3, whole]], verses: [] });
    await expect.poll(() => drawn(english.page)).toEqual({ words: [], verses: [V3] });

    const rounds = [
      { ref: "Genesis 12:5", from: 1, to: 3 },
      { ref: V3, from: 0, to: 2 },
      { ref: "Genesis 12:6", from: 0, to: 1 },
    ];
    const shown: number[] = [];
    const positions: Position[] = [];
    const chosen = whole.split(" ");
    const phrases: { ref: string; words: string }[] = [];
    for (const { ref, from, to } of rounds) {
      const words = await wordsOf(leader.page, ref, from, to);
      await selectWords(leader.page, ref, from, to);
      expect(await selected(leader.page)).toBe(words);
      chosen.push(...words.split(" "));
      phrases.push({ ref, words });
      const start = from ? (await wordsOf(leader.page, ref, 0, from - 1)).length + 1 : 0;
      positions.push({ ref, lang: "he", start, end: start + words.length });

      // Exactly those words, and none of the round before.
      await expect.poll(() => drawn(other.page)).toEqual({ words: [[ref, words]], verses: [] });
      shown.push((await drawnAt(other.page)) - (await selectedAt(leader.page)) - STILL_MS);
      await expect.poll(() => drawn(english.page)).toEqual({ words: [], verses: [...new Set([V3, ref])] });
      for (const { page } of [other, english]) {
        await expect.poll(() => names(page)).toContain(`Dana, highlighting in ${ref}`);
        await expect(page.locator('[data-circle="7711"][data-highlighting]')).toHaveCount(1);
      }
      expect(await now()).toEqual(before);
    }
    expect(median(shown), `shown after ${shown.join(", ")} ms`).toBeLessThanOrEqual(LIMIT_MS);
    // Never before the 300 ms were over. No allowance for frames: a drawing is noted when it is seen, which can only be later.
    expect(Math.min(...shown), `shown after ${shown.join(", ")} ms`).toBeGreaterThanOrEqual(0);

    // In Dana's colour: that of the ring of her circle.
    const ring = await other.page
      .locator('[data-circle="7711"][data-highlighting]')
      .evaluate((b) => (b as HTMLElement).style.getPropertyValue("--circle-tone"));

    // Clearing: a click elsewhere in the text.
    const gone: number[] = [];
    for (const { ref, from, to } of rounds) {
      await verse(leader.page, "Genesis 12:7").locator("p").click();
      expect(await selected(leader.page)).toBe("");
      await expect.poll(() => drawn(other.page)).toEqual(NOTHING);
      gone.push((await drawnAt(other.page)) - (await selectedAt(leader.page)));
      await expect.poll(() => drawn(english.page)).toEqual({ words: [], verses: [V3] });
      await expect(other.page.locator('[data-circle="7711"][data-highlighting]')).toHaveCount(0);
      await selectWords(leader.page, ref, from, to);
      await expect.poll(async () => (await drawn(other.page)).words.map(([at]) => at)).toEqual([ref]);
    }
    expect(median(gone), `gone after ${gone.join(", ")} ms`).toBeLessThanOrEqual(LIMIT_MS);

    // Going out of the room's reader to the room's own page, which shows no text, and closing the page. Both are timed from just
    // before the test asks for them, on the same computer's clock: a little too long, never too short.
    const left: number[] = [];
    const closed: number[] = [];
    const words = await wordsOf(other.page, V3, 0, 1);
    const highlighted = async () => {
      await selectWords(leader.page, V3, 0, 1);
      await expect.poll(() => drawn(other.page)).toEqual({ words: [[V3, words]], verses: [] });
      await expect(other.page.locator('[data-circle="7711"][data-highlighting]')).toHaveCount(1);
    };
    for (let round = 0; round < 3; round++) {
      await highlighted();
      await leader.page.locator("[data-action=show-room-window]").click();
      const leaving = Date.now();
      await leader.page.locator("[data-action=minimise]").click();
      await expect.poll(() => drawn(other.page)).toEqual(NOTHING);
      left.push((await drawnAt(other.page)) - leaving);
      await expect(leader.page.locator("[data-harness=location]")).toHaveText(`/social/r/${room}`);
      await expect(other.page.locator('[data-circle="7711"][data-highlighting]')).toHaveCount(0);
      // Dana is still in the room.
      await other.page.locator("[data-action=show-room-window]").click();
      await expect(other.page.locator('[data-participant="7711"]')).toHaveCount(1);
      await fold(other.page);

      await leader.page.locator("[data-action=enter]").click();
      await expect(leader.page.locator("[data-harness=ctx]")).toHaveText(`social.room.${room}`);
      await fold(leader.page);
      await highlighted();
      const closing = Date.now();
      await leader.page.close();
      await expect.poll(() => drawn(other.page)).toEqual(NOTHING);
      closed.push((await drawnAt(other.page)) - closing);
      await expect(other.page.locator('[data-circle="7711"]')).toHaveCount(0);

      leader.page = await leader.context.newPage();
      await leader.page.goto(`/Genesis.12?ctx=social.room.${room}`);
      await fold(leader.page);
    }
    expect(median(left), `gone after leaving: ${left.join(", ")} ms`).toBeLessThanOrEqual(LIMIT_MS);
    expect(median(closed), `gone after closing: ${closed.join(", ")} ms`).toBeLessThanOrEqual(LIMIT_MS);
    expect(await now()).toEqual(before);

    // At every moment Avi's page drew nothing, or words of one of the rounds in Dana's colour. (A stall in the middle of a selection
    // lets a shorter one through on the way: that is right, and still words of that round.)
    const history = (await notes(other.page)).map((d) => d.words);
    expect(history.filter((marks) => marks.length > 1)).toEqual([]);
    expect(
      history.flat().filter(({ ref, text }) => !text.trim() || !phrases.some((p) => p.ref === ref && p.words.includes(text))),
    ).toEqual([]);
    expect([...new Set(history.flat().map((mark) => mark.tone))]).toEqual([ring]);

    // Miriam, who reads in English, never saw a word marked, at any moment.
    expect((await notes(english.page)).flatMap((d) => d.words)).toEqual([]);

    // The room heard positions and never the words, neither from Dana nor from Avi: every message on the three pages' sockets.
    const said = leader.frames
      .filter((f) => f.includes('"type":"status"'))
      .flatMap((f) => (JSON.parse(f) as { body: { sel?: Position[] | null } }).body.sel ?? []);
    expect(said.map(({ ref, lang, start, end }) => ({ ref, lang, start, end }))).toEqual(expect.arrayContaining(positions));
    for (const { frames } of [leader, other, english])
      expect(frames.filter((f) => chosen.some((word) => f.includes(word)))).toEqual([]);

    for (const { context } of [leader, other, english]) await context.close();
  });

  // @ac 112/AC-011
  test("a follower sees the highlights of the one they follow, and shares their own", async ({ browser }) => {
    test.setTimeout(60_000);
    const leader = await learner(browser, { id: 7721, name: "Dana" }, HEBREW);
    const follower = await learner(browser, { id: 7722, name: "Avi" }, HEBREW);
    const room = await roomOf(leader, follower);
    await lead(leader, room);
    await comeIn(follower, room);
    await expect(roomWindow(follower.page)).toContainText("Following Dana", { timeout: 15_000 });

    const hers = ["Genesis 12:3", await wordsOf(leader.page, "Genesis 12:3", 0, 2)] as const;
    await selectWords(leader.page, "Genesis 12:3", 0, 2);
    await expect.poll(() => drawn(follower.page)).toEqual({ words: [hers], verses: [] });
    await expect.poll(() => names(follower.page)).toEqual(["Dana, highlighting in Genesis 12:3"]);

    const his = ["Genesis 12:4", await wordsOf(follower.page, "Genesis 12:4", 0, 1)] as const;
    await selectWords(follower.page, "Genesis 12:4", 0, 1);
    await expect.poll(() => drawn(leader.page)).toEqual({ words: [his], verses: [] });
    await expect.poll(() => names(leader.page)).toEqual(["Avi, highlighting in Genesis 12:4"]);

    // Each in their own colour; he still follows, and nobody is shown their own.
    const [a, b] = await Promise.all(
      [follower.page, leader.page].map(async (page) => (await notes(page)).at(-1)?.words[0]?.tone),
    );
    expect([a, b].map((tone) => /^#[0-9a-f]{6}$/.test(tone ?? ""))).toEqual([true, true]);
    expect(a).not.toBe(b);
    await expect(roomWindow(follower.page)).toContainText("Following Dana");
    expect(await drawn(follower.page)).toEqual({ words: [hers], verses: [] });

    await leader.context.close();
    await follower.context.close();
  });

  // @ac 112/AC-005
  test("the circle of who highlights is named in Hebrew, and shows in the dark", async ({ browser }) => {
    test.setTimeout(60_000);
    const leader = await learner(browser, { id: 7731, name: "דנה" }, HEBREW);
    const hebrew = await learner(browser, { id: 7732, name: "אבי" }, HEBREW, { interfaceLang: "hebrew" });
    const dark = await learner(browser, { id: 7733, name: "Miriam" }, HEBREW, { theme: "dark" });
    const room = await roomOf(leader, hebrew, dark);
    await lead(leader, room);
    await comeIn(hebrew, room);
    await comeIn(dark, room);
    await selectWords(leader.page, "Genesis 12:3", 0, 2);

    await expect.poll(() => names(hebrew.page)).toEqual(["דנה, מסמן/ת ב־Genesis 12:3"]);
    await expect.poll(() => names(dark.page)).toEqual(["דנה, highlighting in Genesis 12:3"]);

    // The ring and the bar under it stand out from the page, by the numbers the browser paints them with.
    const looks = (page: Page) =>
      highlighters(page).evaluate((button) => {
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const light = (color: string) => {
          canvas.fillStyle = color;
          canvas.fillRect(0, 0, 1, 1);
          const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) =>
            v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
          );
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        const page = light(getComputedStyle(document.body).backgroundColor);
        const against = (color: string) => {
          const [low, high] = [page, light(color)].sort((x, y) => x - y);
          return (high! + 0.05) / (low! + 0.05) >= 3;
        };
        const [circle, bar] = [getComputedStyle(button), getComputedStyle(button, "::after")];
        return {
          darkPage: page < 0.05,
          ring: against(circle.borderTopColor),
          bar: [bar.borderBottomStyle, bar.borderBottomWidth, against(bar.borderBottomColor)],
        };
      });
    expect(await looks(hebrew.page)).toEqual({ darkPage: false, ring: true, bar: ["solid", "2px", true] });
    expect(await looks(dark.page)).toEqual({ darkPage: true, ring: true, bar: ["solid", "2px", true] });

    for (const { context } of [leader, hebrew, dark]) await context.close();
  });
});
