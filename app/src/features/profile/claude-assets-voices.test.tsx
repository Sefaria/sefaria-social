// @vitest-environment jsdom
// Spec 114 AC-006: while Sefaria stores the assets, a profile page links to the person's assets on Voices instead of listing them,
// and one's own page offers none of the closed writes. The page runs on the real API client over a faked network, so what it reads
// is the server's own answer.
// @feature FEED-082 Posts and profiles use the assets Sefaria stores
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost } from "@sefaria-social/host-contract/fake-host";
import { HostContext } from "~/features/host/host-context";
import { ProfilePage } from "./ProfilePage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  vi.unstubAllGlobals();
});

type Lang = "english" | "hebrew";
type Reply = { status?: number; body: unknown };
const P = "0b6f8f7e-3f43-4a36-9b8e-7e1f6c2a9d10";
const PUBLIC_READ = `GET /api/v1/profiles/${P}/claude-assets`;
const MINE = "GET /api/v1/claude-assets";
const OWN_URL = "https://voices.example/profile?tab=assets";
const PROFILE_URL = "https://voices.example/profile/test-author?tab=assets";
const VOICES = { assets: [], voices: { profileUrl: PROFILE_URL, ownProfileUrl: OWN_URL } };
const CLOSED = "[data-action=upload-asset], [data-action=publish-asset], [data-action=unpublish-asset], [data-own-asset]";

const saved = {
  id: "11111111-3f43-4a36-9b8e-7e1f6c2a9d10",
  title: "The Seven Days",
  currentVersionId: "v1",
  publishedVersionId: null,
  versions: [{ id: "v1", n: 1, contentUrl: "https://assets.example/v1" }],
  manifest: null,
  hidden: false,
};

/** The profile page of Test Learner over these answers of the server, by method and path. */
async function open(opts: { isOwn: boolean; answers: Record<string, Reply>; lang?: Lang }) {
  const profile = {
    id: P,
    kind: "person",
    name: "Test Learner",
    handle: "test_learner",
    bio: "",
    followers: 0,
    following: 0,
    viewerFollows: false,
    isOwn: opts.isOwn,
    verified: true,
  };
  const answers: Record<string, Reply> = {
    [`GET /api/v1/profiles/${P}`]: { body: { profile, posts: [] } },
    "GET /api/v1/shiurim": { body: { shiurim: [] } },
    [`GET /api/v1/profiles/${P}/shiurim`]: { body: { shiurim: [] } },
    [MINE]: { body: { assets: [saved] } },
    ...opts.answers,
  };
  const asked: string[] = [];
  const read: string[] = [];
  vi.stubGlobal("fetch", async (request: Request) => {
    const key = `${request.method} ${new URL(request.url).pathname}`;
    asked.push(key);
    const { status = 200, body } = answers[key] ?? { status: 404, body: { error: { code: "test.unexpected" } } };
    const response = new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const text = response.text.bind(response);
    const readBy = async () => {
      const value = await text();
      read.push(key);
      return value;
    };
    return Object.assign(response, { text: readBy, json: async () => JSON.parse(await readBy()) as unknown });
  });
  const fake = createFakeHost({ viewer: { id: 4242, name: "Test Viewer" }, ui: { interfaceLang: opts.lang ?? "english" } });
  const page = () => createElement(HostContext.Provider, { value: fake.host }, createElement(ProfilePage, { profileId: P }));
  const router = createRouter({
    routeTree: createRootRoute({ component: page }),
    history: createMemoryHistory({ initialEntries: ["/social"] }),
  });
  await router.load();
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  await act(async () => root.render(createElement(RouterProvider, { router: router as never })));
  cleanup.push(() => {
    act(() => root.unmount());
    box.remove();
  });
  /** The page has read the answer to this request, and shows what it made of it. */
  const answered = async (key: string) => {
    await vi.waitFor(() => expect(read).toContain(key));
    await act(async () => {});
  };
  await answered(PUBLIC_READ);
  const link = () => {
    const a = box.querySelector<HTMLAnchorElement>("[data-profile-assets] a");
    return a && [a.textContent, a.getAttribute("href"), a.target, a.rel];
  };
  return { box, asked, link, answered };
}

describe("spec 114: a profile page while Sefaria stores the assets", () => {
  // @ac 114/AC-006
  it("links a visitor to the person's assets on Voices, in a new tab, instead of listing them", async () => {
    // The name keeps its own direction inside the sentence (U+2068 and U+2069).
    const text = {
      english: "See \u2068Test Learner\u2069's assets on Voices",
      hebrew: "לנכסים של \u2068Test Learner\u2069 ב־Voices",
    };
    for (const lang of ["english", "hebrew"] as const) {
      const { box, link } = await open({ isOwn: false, lang, answers: { [PUBLIC_READ]: { body: VOICES } } });
      expect(link(), lang).toEqual([text[lang], PROFILE_URL, "_blank", "noopener noreferrer"]);
      expect(box.querySelectorAll("[data-profile-assets] li, [data-own-assets]"), lang).toHaveLength(0);
      expect(box.textContent).not.toContain("No published assets yet.");
    }
  });

  // @ac 114/AC-006
  it("shows a visitor nothing when the address is not known, or is not a web address", async () => {
    for (const profileUrl of [null, "javascript:alert(1)", 7]) {
      const body = { assets: [], voices: { profileUrl, ownProfileUrl: OWN_URL } };
      const { box } = await open({ isOwn: false, answers: { [PUBLIC_READ]: { body } } });
      expect(box.querySelector("h1")?.textContent).toContain("Test Learner");
      expect(box.querySelector("[data-profile-assets], [data-own-assets]"), String(profileUrl)).toBeNull();
    }
  });

  // @ac 114/AC-006
  it("links the owner to their own assets on Voices, and neither lists them nor offers a closed write", async () => {
    const text = { english: "Your assets are on Voices", hebrew: "הנכסים שלך נמצאים ב־Voices" };
    const unknown = { assets: [], voices: { profileUrl: null, ownProfileUrl: OWN_URL } };
    for (const lang of ["english", "hebrew"] as const)
      for (const body of [VOICES, unknown]) {
        const { box, asked, link } = await open({ isOwn: true, lang, answers: { [PUBLIC_READ]: { body } } });
        expect(link(), lang).toEqual([text[lang], OWN_URL, "_blank", "noopener noreferrer"]);
        expect([box.querySelector(CLOSED), box.querySelector("[data-own-assets]"), asked.includes(MINE)]).toEqual([
          null,
          null,
          false,
        ]);
      }
  });

  // @ac 114/AC-006
  it("tells an owner whose page was open before the switch that their assets are on Voices", async () => {
    const moved = { status: 410, body: { error: { code: "asset.moved", message: "" } } };
    const { box, answered } = await open({
      isOwn: true,
      answers: {
        [PUBLIC_READ]: { body: { assets: [] } },
        "POST /api/v1/claude-assets": moved,
        [`POST /api/v1/claude-assets/${saved.id}/publish`]: moved,
      },
    });
    const message = () => box.querySelector("[data-asset-message]")?.textContent;
    await answered(MINE);
    await act(async () => box.querySelector<HTMLButtonElement>("[data-action=publish-asset]")!.click());
    await answered(`POST /api/v1/claude-assets/${saved.id}/publish`);
    await vi.waitFor(() => expect(message()).toBe("Your assets are on Voices"));

    const input = box.querySelector<HTMLInputElement>("[data-action=upload-asset]")!;
    const file = new File(["<html></html>"], "days.html", { type: "text/html" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await answered("POST /api/v1/claude-assets");
    await vi.waitFor(() => expect(message()).toBe("Your assets are on Voices"));
  });

  // @ac 114/AC-006
  it("asks again when a write answers that the assets moved: the owner's section becomes the link to Voices", async () => {
    const publicRead: Reply = { body: { assets: [] } };
    const publish = `POST /api/v1/claude-assets/${saved.id}/publish`;
    const { box, asked, link, answered } = await open({
      isOwn: true,
      answers: { [PUBLIC_READ]: publicRead, [publish]: { status: 410, body: { error: { code: "asset.moved", message: "" } } } },
    });
    await answered(MINE);
    publicRead.body = VOICES; // the switch to Sefaria
    await act(async () => box.querySelector<HTMLButtonElement>("[data-action=publish-asset]")!.click());
    await vi.waitFor(() => expect(link()).toEqual(["Your assets are on Voices", OWN_URL, "_blank", "noopener noreferrer"]));
    // The button that was pressed is gone: the focus is on the link that took its place.
    expect(document.activeElement?.getAttribute("data-action")).toBe("open-voices");
    expect([box.querySelector(CLOSED), box.querySelector("[data-own-assets]")]).toEqual([null, null]);
    expect(asked.filter((a) => a === PUBLIC_READ)).toHaveLength(2);
  });

  it("leaves the focus where the person has moved it while the server was asked again", async () => {
    const publicRead: Reply = { body: { assets: [] } };
    const publish = `POST /api/v1/claude-assets/${saved.id}/publish`;
    const { box, link, answered } = await open({
      isOwn: true,
      answers: { [PUBLIC_READ]: publicRead, [publish]: { status: 410, body: { error: { code: "asset.moved", message: "" } } } },
    });
    await answered(MINE);
    publicRead.body = VOICES;
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    cleanup.push(() => elsewhere.remove());
    await act(async () => {
      box.querySelector<HTMLButtonElement>("[data-action=publish-asset]")!.click();
      elsewhere.focus();
    });
    await vi.waitFor(() => expect(link()?.[1]).toBe(OWN_URL));
    expect(document.activeElement).toBe(elsewhere);
  });

  // @ac 114/AC-006
  it("closes the controls after an upload, too, that finds the assets moved", async () => {
    const publicRead: Reply = { body: { assets: [] } };
    const { box, link, answered } = await open({
      isOwn: true,
      answers: {
        [PUBLIC_READ]: publicRead,
        "POST /api/v1/claude-assets": { status: 410, body: { error: { code: "asset.moved", message: "" } } },
      },
    });
    await answered(MINE);
    publicRead.body = VOICES;
    const input = box.querySelector<HTMLInputElement>("[data-action=upload-asset]")!;
    expect(input.disabled).toBe(false);
    const file = new File(["<html></html>"], "days.html", { type: "text/html" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await vi.waitFor(() => expect(link()?.[1]).toBe(OWN_URL));
    expect(box.querySelector(CLOSED)).toBeNull();
  });

  // @ac 114/AC-006
  it("keeps the message and closes the controls when the assets moved and asking again fails", async () => {
    const publicRead: Reply = { body: { assets: [] } };
    const publish = `POST /api/v1/claude-assets/${saved.id}/publish`;
    const { box, asked, answered } = await open({
      isOwn: true,
      answers: { [PUBLIC_READ]: publicRead, [publish]: { status: 410, body: { error: { code: "asset.moved", message: "" } } } },
    });
    await answered(MINE);
    Object.assign(publicRead, { status: 500, body: {} });
    await act(async () => box.querySelector<HTMLButtonElement>("[data-action=publish-asset]")!.click());
    await vi.waitFor(() => expect(asked.filter((a) => a === PUBLIC_READ)).toHaveLength(2));
    await vi.waitFor(() =>
      expect([
        box.querySelector("[data-asset-message]")?.textContent,
        box.querySelector<HTMLInputElement>("[data-action=upload-asset]")?.disabled,
        box.querySelector<HTMLButtonElement>("[data-action=publish-asset]")?.disabled,
      ]).toEqual(["Your assets are on Voices", true, true]),
    );
  });

  it("moves no focus when a page opens on the link to Voices", async () => {
    const { link } = await open({ isOwn: true, answers: { [PUBLIC_READ]: { body: VOICES } } });
    expect([link()?.[1], document.activeElement]).toEqual([OWN_URL, document.body]);
  });

  it("lists a person's assets, and the owner's with upload and Publish, as before while Social stores them", async () => {
    const mine = await open({ isOwn: true, answers: { [PUBLIC_READ]: { body: { assets: [] } } } });
    await mine.answered(MINE);
    expect([
      mine.box.querySelector("[data-profile-assets]")?.textContent,
      mine.box.querySelector("[data-own-asset]") !== null,
      mine.box.querySelector("[data-action=upload-asset]") !== null,
      mine.box.querySelector("[data-action=publish-asset]")?.textContent,
    ]).toEqual(["Claude assetsNo published assets yet.", true, true, "Publish version 1"]);

    // The list that everyone sees failing takes nothing from the owner.
    const failed = await open({ isOwn: true, answers: { [PUBLIC_READ]: { status: 500, body: {} } } });
    expect([
      failed.box.querySelector("[data-profile-assets]"),
      failed.box.querySelector("[data-action=upload-asset]") !== null,
    ]).toEqual([null, true]);
  });
});
