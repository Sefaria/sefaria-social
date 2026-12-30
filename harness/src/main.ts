// The harness: a fake reader page (plan 4.6). It creates the fake host over the browser's history, shows what the reader
// would show (the address, the ctx, the snapshot, every call the surface made), loads the built surface through its manifest
// and mounts it like the reader does: the page mount under /social and /social/*, the persistent mount on every page.
//
// Tests configure it before load with `window.__HARNESS_CONFIG__ = { interfaceLang, theme, viewer, … }` (Playwright
// addInitScript). Sefaria's text API (/api/v3/texts/…) is answered by harness/serve.mjs from recorded fixtures.
import type { Unmount } from "@sefaria-social/host-contract";
import { createFakeHost, type FakeShown, type Viewer } from "@sefaria-social/host-contract/fake-host";
import { createBrowserFakeHistory } from "./browser-history";
import { GENESIS } from "./genesis";
import { loadSurface } from "./load-surface";

declare global {
  interface Window {
    __HARNESS_CONFIG__?: {
      interfaceLang?: "english" | "hebrew";
      /** The reader's colour theme (data-theme on <html>, like the reader); "light" by default, as the reader pins it. */
      theme?: "light" | "dark" | "sepia";
      viewer?: Viewer;
      /** An identity token for the viewer (end-to-end tests with the local server and relay). */
      token?: string;
      apiOrigin?: string;
      relayOrigin?: string;
      /** The fake reader's slices and their scopes (personal settings vs what is on screen). */
      slices?: Record<string, { v: number; value: unknown }>;
      sliceScopes?: Record<string, "personal" | "moment">;
      /** false: a contract 1.0 reader, without openBeside (spec 029). */
      besideSupported?: boolean;
      /** false: a contract 1.3 reader, without the selection and marks on words (spec 112). */
      highlightsSupported?: boolean;
      /** The language and version of the verses on this page, from harness/src/genesis.ts (default: Hebrew, "masoretic"). */
      shows?: FakeShown;
      /** Where to load the surface from (default: this server's own build at /surface/manifest.json); a release's stable manifest in e2e/release.spec.ts. */
      manifestUrl?: string;
      /** The reader's PUBLIC_SOCIAL_ORIGINS: origins the manifest and every file may come from (default: this page's origin). */
      allowedOrigins?: string[];
    };
  }
}

const SAMPLE_VIEWER = { id: 1, name: "Test Learner" } as const;
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const config = window.__HARNESS_CONFIG__ ?? {};

/**
 * Agent QA's one-time sign-in (spec 082): `/social?qa-ticket=<ticket>` from the QA server's persona route. The harness plays
 * the reader, so it redeems the ticket for the persona's token and drops the parameter from its own address.
 */
async function redeemQaTicket(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const ticket = params.get("qa-ticket");
  if (!ticket) return;
  params.delete("qa-ticket");
  history.replaceState(history.state, "", `${location.pathname}${params.size ? `?${params}` : ""}${location.hash}`);
  const api = config.apiOrigin ?? "http://127.0.0.1:3200";
  const res = await fetch(`${api}/api/test/persona/redeem`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
  if (!res.ok) return;
  const persona = (await res.json()) as { userId: number; name: string; token: string };
  config.viewer = { id: persona.userId, name: persona.name };
  config.token = persona.token;
  config.apiOrigin = api;
  config.relayOrigin ??= "ws://127.0.0.1:8787";
}
await redeemQaTicket();
document.documentElement.dataset.theme = config.theme ?? "light";
const fake = createFakeHost({
  history: createBrowserFakeHistory(),
  ui: { interfaceLang: config.interfaceLang ?? "english", theme: config.theme ?? "light" },
  viewer: config.viewer ?? null,
  ...(config.token ? { token: async () => config.token! } : {}),
  config: {
    ...(config.apiOrigin ? { apiOrigin: config.apiOrigin } : {}),
    ...(config.relayOrigin ? { relayOrigin: config.relayOrigin } : {}),
  },
  ...(config.slices ? { slices: config.slices } : {}),
  ...(config.sliceScopes ? { sliceScopes: config.sliceScopes } : {}),
  // contract 1.1 openBeside (spec 029) unless the test asks for a 1.0 reader
  ...(config.besideSupported === false ? { besideSupported: false } : {}),
  ...(config.highlightsSupported === false ? { highlightsSupported: false } : {}),
});
if (config.shows) fake.show(config.shows);
const { host } = fake;
// openBeside changes no address in the fake: list the call as soon as it is made (spec 029)
if (host.openBeside) {
  const open = host.openBeside.bind(host);
  host.openBeside = (to) => {
    open(to);
    renderReaderPane();
  };
}
// The harness itself is visible for debugging in the browser console.
Object.assign(window, { __fakeHost: fake });

const isSocialPath = (pathname: string) => pathname === "/social" || pathname.startsWith("/social/");

function renderReaderPane() {
  const loc = host.location.get();
  $("[data-harness=location]").textContent = fake.url();
  $("[data-harness=ctx]").textContent = host.reader.context.get() ?? "(none)";
  $("[data-harness=viewer]").textContent = host.viewer.get()?.name ?? "(signed out)";
  $("[data-harness=snapshot]").textContent = JSON.stringify(host.reader.state.getSnapshot(), null, 2);
  const readerPage = $<HTMLElement>("[data-harness=reader-page]");
  readerPage.hidden = isSocialPath(loc.pathname);
  readerPage.textContent = `Reader page: ${loc.pathname}`;
  renderSegments(!isSocialPath(loc.pathname));
  const calls = [
    ...fake.calls.navigate.map((c) => `navigate ${c.replace ? "replace" : "push"} ${c.to}`),
    ...fake.calls.openBeside.map((to) => `openBeside ${to}`),
    ...fake.calls.go.map((c) => `commands.go ${host.reader.commands.href(c.ws)}`),
    ...fake.calls.report.map((r) => `report ${r.kind} ${r.name}`),
  ];
  $("[data-harness=calls]").replaceChildren(
    ...calls.map((text) => Object.assign(document.createElement("li"), { textContent: text })),
  );
  $("[data-harness=sign]").textContent = host.viewer.get() ? "Sign out" : "Sign in";
  $<HTMLSelectElement>("[data-harness=lang]").value = host.ui.interfaceLang;
}

/**
 * A few verses of Genesis on every reader page, rendered as the reader renders segments (spec 068: contract 1.3 decorations
 * need segments to sit beside). Rendered once and kept, like the reader's loaded sections; hidden on social's pages.
 */
function renderSegments(show: boolean) {
  const column = $<HTMLElement>("[data-harness=segments]");
  column.hidden = !show;
  if (show && !column.childElementCount) fake.renderSegments(GENESIS, column);
}

function wireControls() {
  $("[data-harness=back]").addEventListener("click", () => fake.back());
  $("[data-harness=forward]").addEventListener("click", () => fake.forward());
  $<HTMLSelectElement>("[data-harness=lang]").addEventListener("change", (e) =>
    fake.setUi({ interfaceLang: (e.target as HTMLSelectElement).value === "hebrew" ? "hebrew" : "english" }),
  );
  $("[data-harness=sign]").addEventListener("click", () => {
    fake.setViewer(host.viewer.get() ? null : SAMPLE_VIEWER);
    renderReaderPane();
  });
  // The harness's own links navigate like the reader's router: through the fake host, without a page load.
  document.querySelectorAll<HTMLAnchorElement>("a[data-harness-link]").forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      host.navigate(a.getAttribute("href") ?? "/");
    }),
  );
  host.location.subscribe(renderReaderPane);
  host.ui.subscribe(renderReaderPane);
}

async function start() {
  wireControls();
  renderReaderPane();
  const surfaceOut = $("[data-harness=surface]");
  try {
    const { surface, version } = await loadSurface(
      config.manifestUrl ?? "/surface/manifest.json",
      config.allowedOrigins ?? [location.origin],
    );
    surfaceOut.textContent = `social@${version}`;
    document.body.dataset.surfaceState = "loaded";
    const pageEl = $<HTMLElement>("[data-surface-mount=page]");
    let unmountPage: Unmount | null = null;
    const syncPage = () => {
      const inSocial = isSocialPath(host.location.get().pathname);
      if (inSocial && !unmountPage) unmountPage = surface.mountPage(pageEl, host);
      if (!inSocial && unmountPage) {
        unmountPage();
        unmountPage = null;
        pageEl.replaceChildren();
      }
    };
    host.location.subscribe(syncPage);
    syncPage();
    surface.mountPersistent($<HTMLElement>("[data-surface-mount=persistent]"), host);
  } catch (e) {
    surfaceOut.textContent = `failed: ${(e as Error).message}`;
    document.body.dataset.surfaceState = "failed";
  }
}

void start();
