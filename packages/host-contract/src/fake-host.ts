// The fake host (plan 4.6): an in-memory SurfaceHost for unit, contract and harness tests. It behaves like the reader where
// the surface can observe it (docs/CONTRACT.md, and the reader seam's notes) and records every call so tests can assert what
// the reader was told to do.
//
// It is typed from the pinned contract: `host` is an object literal of type SurfaceHost, so a member the pin removes is an
// excess property and a member it renames is missing; either way this file stops compiling. Never widen it to make a test pass.
import type {
  ApplyContext,
  ChromeInsets,
  SegmentDecorations,
  SegmentLayerOptions,
  ApplyResult,
  ReaderSnapshot,
  SegmentRange,
  SliceFilter,
  SnapshotChange,
  SurfaceHost,
  Unsubscribe,
  Workspace,
  NavState,
} from "./contract";
import { SURFACE_HOST_CONTRACT } from "./contract";
import { createFakeHighlights, type FakeMarkedRange, type FakeSegment, type FakeShown } from "./fake-highlights";
import { READER_CONTEXT_RE, SAME_SITE_PATH_RE, readerSnapshotSchema } from "./schemas";

export { fakeVersionKey } from "./fake-highlights";
export type { FakeMarkedRange, FakeSegment, FakeShown, FakeText } from "./fake-highlights";

export type HostLocation = ReturnType<SurfaceHost["location"]["get"]>;
export type Viewer = ReturnType<SurfaceHost["viewer"]["get"]>;
export type HostUi = Pick<SurfaceHost["ui"], "interfaceLang" | "theme">;
export type ReportEvent = Parameters<SurfaceHost["report"]>[0];

/**
 * Where the fake keeps its history. The default is in memory; the harness passes one backed by the browser's own history,
 * because there the fake plays the reader, and the reader owns the address bar.
 */
export interface FakeHistory {
  get(): HostLocation;
  push(path: string, state: unknown): void;
  replace(path: string, state: unknown): void;
  back(): void;
  forward(): void;
  /** Fires after every change, including back and forward. */
  subscribe(cb: () => void): Unsubscribe;
}

/** A history kept in an array, like the browser's: push drops the forward entries. */
export function createMemoryFakeHistory(initial = "/social"): FakeHistory {
  const entries: { path: string; state: unknown }[] = [{ path: initial, state: null }];
  let index = 0;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((cb) => cb());
  return {
    get() {
      const e = entries[index] ?? { path: "/", state: null };
      const url = new URL(e.path, "http://fake.invalid");
      return { pathname: url.pathname, search: url.search, hash: url.hash, state: e.state };
    },
    push(path, state) {
      entries.splice(index + 1, entries.length, { path, state });
      index = entries.length - 1;
      emit();
    },
    replace(path, state) {
      entries[index] = { path, state };
      emit();
    },
    back() {
      if (index === 0) return;
      index--;
      emit();
    },
    forward() {
      if (index >= entries.length - 1) return;
      index++;
      emit();
    },
    subscribe(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

/**
 * Test-only key for the fake identity token (HMAC-SHA256). It signs tokens for the fake host and nothing else; the real token
 * comes from Django (plan 6.1). Not a secret.
 */
export const FAKE_TOKEN_KEY = "fake-host-test-key-not-a-secret";

export interface FakeHostOptions {
  /** Starting address when no `history` is given. Default "/social". */
  url?: string;
  history?: FakeHistory;
  viewer?: Viewer;
  ui?: Partial<HostUi>;
  config?: Partial<SurfaceHost["config"]>;
  /** The reader's slices before anything is applied. */
  slices?: ReaderSnapshot["slices"];
  /**
   * Each slice's scope, as the reader registers it ("personal": the reader's own preference such as settings; "moment": what
   * is on screen). `getSnapshot({ scope: "moment" })` returns only moment slices, like the reader. Unlisted slices are moment.
   */
  sliceScopes?: Record<string, "personal" | "moment">;
  /** Token lifetime in seconds. Default 300. */
  tokenTtl?: number;
  /**
   * Where identity tokens come from instead of the fake HS256 key: end-to-end tests hand in RS256 tokens signed by the key a
   * local JWKS publishes, so the real server and relay accept them. Still rejects while signed out, like the reader.
   */
  token?: () => Promise<string>;
  /** false: a contract 1.0 host, without openBeside (the surface must fall back to navigate). Default true. */
  besideSupported?: boolean;
  /** SurfaceHost 1.2 `ui.chrome` insets (spec 036). Default all 0. */
  chrome?: ChromeInsets;
  /** `false` builds a 1.1 host without `ui.chrome`, to test the fallback. */
  chromeSupported?: boolean;
  /** `false` builds a 1.2 host without `reader.segments` (spec 068), to test that nothing is drawn. Default true. */
  segmentsSupported?: boolean;
  /** `false` builds a 1.3 host without `reader.selection` and `segments.ranges` (spec 112), as every older host is. Default true. */
  highlightsSupported?: boolean;
}

export interface FakeHostCalls {
  navigate: { to: string; replace: boolean; state: unknown }[];
  /** Addresses the surface asked to open beside its page (contract 1.1 openBeside). The fake records them and stays put. */
  openBeside: string[];
  refused: string[];
  href: string[];
  applied: { snapshot: ReaderSnapshot; ctx: ApplyContext }[];
  go: { ws: Workspace; replace: boolean; state?: NavState }[];
  report: ReportEvent[];
  signIn: number;
  tokens: number;
}

export interface FakeHost {
  host: SurfaceHost;
  calls: FakeHostCalls;
  /** The full current address: pathname + search + hash. */
  url(): string;
  back(): void;
  forward(): void;
  setViewer(viewer: Viewer): void;
  setUi(ui: Partial<HostUi>): void;
  /** Change the reader's chrome insets (spec 036); ui.chrome subscribers hear it. */
  setChrome(insets: ChromeInsets): void;
  /**
   * Renders segments as the reader does (spec 068): `<div role="group" data-ref>` with its text and an empty `[data-decorations]`
   * slot, appended to `parent` (default `document.body`), and settles every decoration layer, as the reader does when segments come
   * and go. Returns the new segment elements. A test that removes segments calls it (with no refs) to settle.
   *
   * A segment given as a ref alone has its ref as its text, in English until `show` names another language.
   * One given with `texts` shows one of them, with its `lang` and `dir`. The segments of one `parent` are one reading column.
   */
  renderSegments(segments: readonly (string | FakeSegment)[], parent?: Element): HTMLElement[];
  /**
   * The viewer selects these parts (spec 112): `reader.selection` answers them as given, unchecked, so a test can also send what the
   * reader never would. Null clears the selection. A real selection inside the fake's segments replaces it.
   */
  select(parts: readonly SegmentRange[] | null): void;
  /** Every mark the surface has set, layer by layer in the order given, with its positions as set and how it is drawn now. */
  markedRanges(): FakeMarkedRange[];
  /**
   * Changes the language and version every segment shows, now and later ones. A segment without such a text keeps the one it shows; one
   * made of a ref alone keeps its words and takes the language. `version` is a text's name, not the key the surface sees
   * (`fakeVersionKey`).
   */
  show(shown: FakeShown): void;
  /** Simulates the user scrolling or clicking in the reader (fires onLocalInput subscribers). */
  localInput(): void;
  /**
   * Simulates the person moving in the reader themselves, the way the reader's own navigation does: input first, then a push
   * that keeps the current `ctx` (the reader keeps it through its own workspace changes), then the state subscribers hear it.
   * `slices` are merged into the reader's slices.
   */
  localMove(path: string, slices?: ReaderSnapshot["slices"]): void;
}

const SNAPSHOT_V = 1 as const;

/** Removes the reserved `ctx` parameter from a path; the reader never puts it in a snapshot url. */
export function stripCtx(path: string): string {
  const url = new URL(path, "http://fake.invalid");
  url.searchParams.delete("ctx");
  return `${url.pathname}${url.search}`;
}

function withCtx(path: string, ctx: string | null): string {
  if (!ctx) return path;
  const url = new URL(path, "http://fake.invalid");
  url.searchParams.set("ctx", ctx);
  return `${url.pathname}${url.search}${url.hash}`;
}

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  arr.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Signs `payload` as a compact JWT (HS256) with FAKE_TOKEN_KEY. */
export async function mintFakeToken(payload: Record<string, unknown>): Promise<string> {
  const enc = new TextEncoder();
  const header = base64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = base64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey("raw", enc.encode(FAKE_TOKEN_KEY), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${header}.${body}`));
  return `${header}.${body}.${base64url(sig)}`;
}

/** The error identityToken() rejects with when nobody is signed in (the reader uses the same name). */
export class SignedOutError extends Error {
  override name = "SignedOutError";
}

export function createFakeHost(opts: FakeHostOptions = {}): FakeHost {
  const history = opts.history ?? createMemoryFakeHistory(opts.url ?? "/social");
  const calls: FakeHostCalls = {
    navigate: [],
    openBeside: [],
    refused: [],
    href: [],
    applied: [],
    go: [],
    report: [],
    signIn: 0,
    tokens: 0,
  };
  let viewer: Viewer = opts.viewer ?? null;
  const ui: HostUi = { interfaceLang: opts.ui?.interfaceLang ?? "english", theme: opts.ui?.theme ?? "light" };
  let slices: ReaderSnapshot["slices"] = { ...(opts.slices ?? {}) };
  let applying = false;
  let workspace: Workspace = { panels: {}, layout: null };

  const viewerSubs = new Set<() => void>();
  const uiSubs = new Set<() => void>();
  let chrome: ChromeInsets = opts.chrome ?? { top: 0, inlineStart: 0, inlineEnd: 0, bottom: 0 };
  const chromeSubs = new Set<() => void>();
  const inputSubs = new Set<() => void>();
  const decorations = createFakeDecorations();
  const highlights = createFakeHighlights((name, message) => calls.report.push({ kind: "error", name, data: { message } }));
  const stateSubs = new Set<(change: SnapshotChange, snapshot: ReaderSnapshot) => void>();

  const url = () => {
    const l = history.get();
    return `${l.pathname}${l.search}${l.hash}`;
  };
  const currentCtx = (): string | null => {
    const value = new URL(url(), "http://fake.invalid").searchParams.get("ctx");
    return value && READER_CONTEXT_RE.test(value) ? value : null;
  };
  const scopeOf = (id: string) => opts.sliceScopes?.[id] ?? "moment";
  const snapshot = (filter?: SliceFilter): ReaderSnapshot => {
    const picked = Object.entries(slices).filter(
      ([id]) =>
        (filter?.scope !== "moment" || scopeOf(id) === "moment") &&
        (!filter?.include || filter.include.includes(id)) &&
        !filter?.exclude?.includes(id),
    );
    return { v: SNAPSHOT_V, url: stripCtx(url()), nav: null, slices: Object.fromEntries(picked) };
  };

  // Snapshot subscribers hear about every address change the person makes, like the reader's state API, which never reports
  // a change its own applySnapshot made.
  history.subscribe(() => {
    if (applying) return;
    const s = snapshot();
    stateSubs.forEach((cb) => cb({ url: s.url }, s));
  });

  const isSameSite = (to: string) => SAME_SITE_PATH_RE.test(to);

  const navigate: SurfaceHost["navigate"] = (to, o) => {
    if (!isSameSite(to)) {
      calls.refused.push(to);
      calls.report.push({ kind: "error", name: "navigate-refused", data: { to } });
      return;
    }
    const replace = o?.replace ?? false;
    calls.navigate.push({ to, replace, state: o?.state });
    (replace ? history.replace : history.push)(to, o?.state ?? null);
  };

  const minor =
    opts.besideSupported === false
      ? 0
      : opts.chromeSupported === false
        ? 1
        : opts.segmentsSupported === false
          ? 2
          : opts.highlightsSupported === false
            ? 3
            : SURFACE_HOST_CONTRACT.minor;

  const host: SurfaceHost = {
    contract: { major: SURFACE_HOST_CONTRACT.major, minor },
    location: {
      get: () => history.get(),
      subscribe: (cb) => history.subscribe(cb),
    },
    navigate,
    // contract 1.1. The page mount's location stays on the surface's page while a text is open beside it, so the fake records the
    // address and changes nothing; `besideSupported: false` builds a 1.0 host without it, to test the fallback.
    ...(opts.besideSupported === false
      ? {}
      : {
          openBeside(to: string) {
            if (!isSameSite(to)) {
              calls.refused.push(to);
              calls.report.push({ kind: "error", name: "open-beside-refused", data: { to } });
              return;
            }
            calls.openBeside.push(to);
          },
        }),
    href(to) {
      calls.href.push(to);
      return isSameSite(to) ? to : "#";
    },
    reader: {
      state: {
        getSnapshot: (filter) => snapshot(filter),
        async applySnapshot(s, ctx): Promise<ApplyResult> {
          const parsed = readerSnapshotSchema.safeParse(s);
          if (!parsed.success) return { warnings: [{ code: 103, detail: "snapshot refused" }] };
          calls.applied.push({ snapshot: parsed.data, ctx });
          applying = true;
          try {
            // Like the reader: a snapshot restores the slices it carries; the reader's other slices stay as they are.
            slices = { ...slices, ...parsed.data.slices };
            // Like the reader: follow and playback navigate with replace and keep the current ctx.
            const to = withCtx(parsed.data.url, currentCtx());
            if (to !== url()) history.replace(to, history.get().state);
          } finally {
            applying = false;
          }
          return { warnings: [] };
        },
        subscribe(onChange, filter) {
          // Filtered like the reader: the subscriber's snapshot holds only the slices its filter asks for.
          const cb = (change: SnapshotChange, _s: ReaderSnapshot) => onChange(change, snapshot(filter));
          stateSubs.add(cb);
          return () => stateSubs.delete(cb);
        },
        onLocalInput(cb) {
          inputSubs.add(cb);
          return () => inputSubs.delete(cb);
        },
        get applying() {
          return applying;
        },
      },
      commands: {
        current: () => ({ ...workspace, ...(currentCtx() ? { ctx: currentCtx() ?? undefined } : {}) }),
        async go(ws, o) {
          calls.go.push({ ws, replace: o?.replace ?? false, state: o?.state });
          workspace = ws;
          navigate(host.reader.commands.href(ws), { replace: o?.replace ?? false });
        },
        href(ws) {
          const first = Object.values(ws.panels)[0];
          const path = first ? `/${first.ref.replace(/ /g, "_")}` : "/texts";
          return withCtx(path, ws.ctx ?? null);
        },
        canonicalize: async () => false,
      },
      context: {
        get: () => currentCtx(),
        subscribe(cb) {
          let last = currentCtx();
          return history.subscribe(() => {
            const next = currentCtx();
            if (next !== last) {
              last = next;
              cb();
            }
          });
        },
      },
      ...(opts.segmentsSupported === false
        ? {}
        : { segments: { layer: decorations.layer, ...(minor < 4 ? {} : { ranges: highlights.ranges }) } }),
      ...(minor < 4 ? {} : { selection: highlights.selection }),
    },
    viewer: {
      get: () => viewer,
      subscribe(cb) {
        viewerSubs.add(cb);
        return () => viewerSubs.delete(cb);
      },
      async identityToken() {
        if (!viewer) throw new SignedOutError("signed out");
        calls.tokens++;
        if (opts.token) return opts.token();
        const now = Math.floor(Date.now() / 1000);
        return mintFakeToken({ sub: String(viewer.id), name: viewer.name, iat: now, exp: now + (opts.tokenTtl ?? 300) });
      },
      requestSignIn() {
        calls.signIn++;
        // The reader opens its sign-in page and returns to the current address afterwards.
        navigate(`/login?next=${encodeURIComponent(url())}`);
      },
    },
    ui: {
      get interfaceLang() {
        return ui.interfaceLang;
      },
      get theme() {
        return ui.theme;
      },
      subscribe(cb) {
        uiSubs.add(cb);
        return () => uiSubs.delete(cb);
      },
      ...(opts.chromeSupported === false
        ? {}
        : {
            chrome: {
              get: () => ({ ...chrome }),
              subscribe(cb: () => void) {
                chromeSubs.add(cb);
                return () => void chromeSubs.delete(cb);
              },
            },
          }),
    },
    config: {
      apiOrigin: opts.config?.apiOrigin ?? "http://localhost:3200",
      relayOrigin: opts.config?.relayOrigin ?? "ws://localhost:8787",
      environment: opts.config?.environment ?? "local",
    },
    report(event) {
      calls.report.push(event);
    },
  };

  return {
    host,
    calls,
    url,
    back: () => history.back(),
    forward: () => history.forward(),
    setViewer(v) {
      viewer = v;
      viewerSubs.forEach((cb) => cb());
    },
    setChrome(next) {
      chrome = { ...next };
      chromeSubs.forEach((cb) => cb());
    },
    select: highlights.select,
    markedRanges: highlights.markedRanges,
    show: highlights.show,
    renderSegments(segments, parent) {
      const made = segments.map((segment) => {
        const el = document.createElement("div");
        el.setAttribute("role", "group");
        el.setAttribute("data-ref", typeof segment === "string" ? segment : segment.ref);
        const text = document.createElement("p");
        highlights.fill(el, text, segment);
        const slot = document.createElement("span");
        slot.setAttribute("data-decorations", "");
        slot.setAttribute("data-no-select", "true");
        el.append(text, slot);
        (parent ?? document.body).append(el);
        return el;
      });
      decorations.settle();
      highlights.settle();
      return made;
    },
    setUi(next) {
      Object.assign(ui, next);
      uiSubs.forEach((cb) => cb());
    },
    localInput() {
      inputSubs.forEach((cb) => cb());
    },
    localMove(path, moved) {
      inputSubs.forEach((cb) => cb());
      if (moved) slices = { ...slices, ...moved };
      const to = withCtx(stripCtx(path), currentCtx());
      if (to !== url()) history.push(to, null);
      else {
        const s = snapshot();
        stateSubs.forEach((cb) => cb({ slices: moved ?? {} }, s));
      }
    },
  };
}

/**
 * SurfaceHost 1.3 `reader.segments` (spec 068), as the reader's src/lib/surfaces/segments.ts does it: for each segment on the page
 * whose ref is in a layer's set, an element for that layer in the segment's `[data-decorations]` slot, handed to the layer's mount;
 * cleanups when a ref leaves the set, a segment leaves the page, or the layer is disposed. The fake settles at once on every call
 * (and on `renderSegments`), and on a MutationObserver in a browser, where the harness's segments come and go on their own.
 */
function createFakeDecorations() {
  interface Placed {
    segment: Element;
    el: HTMLElement;
    ref: string;
    unmount?: () => void;
  }
  interface Layer {
    id: string;
    mount: SegmentLayerOptions["mount"];
    refs: Set<string>;
    placed: Placed[];
  }
  const layers = new Map<string, Layer>();
  let observer: MutationObserver | null = null;

  function remove(layer: Layer, p: Placed) {
    p.unmount?.();
    p.el.remove();
    layer.placed = layer.placed.filter((x) => x !== p);
  }

  function settle() {
    if (typeof document === "undefined") return;
    for (const layer of layers.values()) {
      for (const p of [...layer.placed]) if (!p.segment.isConnected || !layer.refs.has(p.ref)) remove(layer, p);
      for (const ref of layer.refs) {
        // compared, not built into a selector: any ref is safe here
        for (const segment of document.querySelectorAll('[role="group"][data-ref]')) {
          if (segment.getAttribute("data-ref") !== ref) continue;
          if (layer.placed.some((p) => p.segment === segment)) continue;
          const slot = [...segment.children].find((c) => c.hasAttribute("data-decorations"));
          if (!slot) continue;
          const el = document.createElement("span");
          el.setAttribute("data-decoration", layer.id);
          slot.append(el);
          const p: Placed = { segment, el, ref };
          layer.placed.push(p);
          const unmount = layer.mount(el, ref);
          if (typeof unmount === "function") p.unmount = unmount;
        }
      }
    }
  }

  function watch() {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
    if (layers.size > 0 && !observer) {
      observer = new MutationObserver((records) => {
        // only segments coming or going, never the decorations' own elements
        if (
          records.some((r) =>
            [...r.addedNodes, ...r.removedNodes].some(
              (n) => n.nodeType === 1 && (n as Element).closest("[data-decorations]") === null,
            ),
          )
        )
          settle();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    } else if (layers.size === 0 && observer) {
      observer.disconnect();
      observer = null;
    }
  }

  const layer: SegmentDecorations["layer"] = (id, opts) => {
    const before = layers.get(id);
    if (before) {
      for (const p of [...before.placed]) remove(before, p);
      layers.delete(id);
    }
    const l: Layer = { id, mount: opts.mount, refs: new Set(), placed: [] };
    layers.set(id, l);
    watch();
    let disposed = false;
    return {
      set(refs) {
        if (disposed) return;
        l.refs = new Set(refs);
        settle();
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const p of [...l.placed]) remove(l, p);
        if (layers.get(id) === l) layers.delete(id);
        watch();
      },
    };
  };
  return { layer, settle };
}
