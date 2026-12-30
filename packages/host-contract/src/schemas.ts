// Runtime schemas for everything that crosses the SurfaceHost contract (plan 4.2: "everything arriving is untrusted").
// The types come from the pinned contract; these schemas check values at run time. `conformance.ts` proves at compile time
// that each schema's output type matches the pinned type it guards, so the two cannot drift apart silently.
import { z } from "zod";

/** A function member of the host object. zod 4 has no function schema; presence and callability are what we can check. */
const fn = z.custom<(...args: never[]) => unknown>((v) => typeof v === "function", "a function");

/** `host.contract`: this surface is built for major 1; any minor is accepted (minors only add optional members). */
export const contractVersionSchema = z.object({ major: z.literal(1), minor: z.number().int().nonnegative() });

/** The reserved `ctx` URL parameter's grammar (plan 4.4): a surface namespace, a dot, an opaque rest. */
export const READER_CONTEXT_RE = /^[a-z][a-z0-9]*\.[A-Za-z0-9_.-]{1,160}$/;
export const readerContextSchema = z.string().regex(READER_CONTEXT_RE, "a ctx value: <namespace>.<rest>");

/** A same-site path: starts with one slash (never protocol-relative), no backslash, no whitespace or control characters. */
export const SAME_SITE_PATH_RE = /^\/(?![/\\])[^\s\\]*$/;
export const sameSitePathSchema = z.string().max(4096).regex(SAME_SITE_PATH_RE, "a same-site path starting with /");

/** `host.location.get()`. `state` is the surface's own history state for the entry, and untrusted. */
export const hostLocationSchema = z.object({
  pathname: z.string().regex(/^\//, "a pathname starting with /"),
  search: z.string().regex(/^(?:\?.*)?$/, 'empty or starting with "?"'),
  hash: z.string().regex(/^(?:#.*)?$/, 'empty or starting with "#"'),
  state: z.unknown(),
});

/** `host.viewer.get()`. */
export const viewerSchema = z
  .object({
    id: z.number().int().positive(),
    name: z.string().min(1).max(200),
    imageUrl: z.string().url().optional(),
  })
  .nullable();

export const interfaceLangSchema = z.enum(["english", "hebrew"]);
export const themeSchema = z.enum(["light", "dark", "sepia"]);

/** An origin the reader configured, or "" when it has none (the contract types it as string; the reader sends "" when unset). */
const configuredOriginSchema = z.union([z.literal(""), z.string().url()]);

export const hostConfigSchema = z.object({
  apiOrigin: configuredOriginSchema,
  relayOrigin: configuredOriginSchema,
  environment: z.enum(["local", "staging", "production"]),
});

export const reportEventSchema = z.object({
  kind: z.enum(["error", "event"]),
  name: z.string().min(1).max(100),
  data: z.record(z.string(), z.unknown()).optional(),
});

export const sliceValueSchema = z.object({ v: z.number().int().nonnegative(), value: z.unknown() });

/** A reader snapshot as it arrives from a room or a recording. `url` is same-site and never carries `ctx` (R14). */
export const readerSnapshotSchema = z.object({
  v: z.literal(1),
  url: sameSitePathSchema.refine((u) => !/[?&]ctx=/.test(u), "a snapshot url never carries ctx"),
  nav: z.unknown(),
  slices: z.record(z.string(), sliceValueSchema),
});

export const snapshotChangeSchema = z.object({
  url: sameSitePathSchema.optional(),
  nav: z.unknown().optional(),
  slices: z.record(z.string(), sliceValueSchema.nullable()).optional(),
});

/**
 * The host object's shape, checked on mount before anything else is touched. A host from another major, or one missing a
 * member, fails here and the surface renders its "please reload" state instead of crashing inside the reader page.
 */
/** SurfaceHost 1.2 `ui.chrome` values: CSS pixels the reader's chrome occupies at each edge (spec 036). Checked before use. */
export const chromeInsetsSchema = z.object({
  top: z.number().finite().nonnegative(),
  inlineStart: z.number().finite().nonnegative(),
  inlineEnd: z.number().finite().nonnegative(),
  bottom: z.number().finite().nonnegative(),
});

/**
 * SurfaceHost 1.3 `reader.segments` (spec 068): what social sends the reader, checked before it is sent (the reader checks
 * again). A layer id is `social.` and a name; refs are segment refs, 1–200 characters without control characters, at most 500.
 */
export const segmentLayerIdSchema = z
  .string()
  .max(64)
  .regex(/^social\.[a-z0-9_.-]+$/, "a layer id: social.<name>");
// eslint-disable-next-line no-control-regex -- refuses control characters on purpose
const SEGMENT_REF_RE = /^[^\u0000-\u001f\u007f-\u009f]{1,200}$/;
const segmentRefSchema = z.string().regex(SEGMENT_REF_RE, "a segment ref");
export const segmentRefsSchema = z.array(segmentRefSchema).max(500);

/**
 * SurfaceHost 1.4 `reader.selection` and `reader.segments.ranges` (spec 112). A part is a run of characters in one segment's text,
 * in one version: positions, never words, and no other field is kept. The limits are the contract's; the reader applies the same to
 * the marks it is sent. Whether a part matches what a reader shows is the reader's to say: social never computes a position.
 */
const segmentRangeShape = {
  ref: segmentRefSchema,
  lang: z.string().regex(/^[A-Za-z0-9-]{1,16}$/, "a language"),
  versionKey: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/, "a version key"),
  start: z.number().int().nonnegative(),
  end: z.number().int().max(100_000),
};
const startsBeforeEnd = (r: { start: number; end: number }) => r.start < r.end;
export const segmentRangeSchema = z.object(segmentRangeShape).refine(startsBeforeEnd, "start is before end");

/** `host.reader.selection.get()`: null, or 1 to 50 parts in reading order. */
export const segmentSelectionSchema = z.array(segmentRangeSchema).min(1).max(50).readonly().nullable();

export const segmentRangeMarkSchema = z
  .object({ ...segmentRangeShape, tone: z.string().regex(/^#[0-9a-f]{6}$/i, "a tone: #rrggbb") })
  .refine(startsBeforeEnd, "start is before end");

/** What social hands a range layer's `set`. */
export const segmentRangeMarksSchema = z.array(segmentRangeMarkSchema).max(400);

/** A range layer's id: the rule of a decoration layer's, in a set of its own (the two may share a name). */
export const segmentRangeLayerIdSchema = segmentLayerIdSchema;

/** What `segments.ranges(id)` returns, checked before use, and what its `status()` answers. */
export const segmentRangeLayerSchema = z.object({ set: fn, status: fn, subscribe: fn, dispose: fn });
export const segmentRangeStatusesSchema = z.array(z.enum(["words", "segment", "absent", "refused"])).readonly();

export const surfaceHostShapeSchema = z.object({
  contract: contractVersionSchema,
  location: z.object({ get: fn, subscribe: fn }),
  navigate: fn,
  href: fn,
  /** Since contract 1.1; an older reader lacks it (the surface falls back to navigate). */
  openBeside: fn.optional(),
  reader: z.object({
    state: z.object({ getSnapshot: fn, applySnapshot: fn, subscribe: fn, onLocalInput: fn }),
    commands: z.object({ current: fn, go: fn, href: fn, canonicalize: fn }),
    context: z.object({ get: fn, subscribe: fn }),
    /**
     * Since contract 1.3 (spec 068); an older reader lacks it (no decorations beside segments). `ranges` since 1.4 (spec 112); an
     * older reader lacks it (no marks on words).
     */
    segments: z.object({ layer: fn, ranges: fn.optional() }).optional(),
    /** Since contract 1.4 (spec 112); an older reader lacks it (no selection is shared). */
    selection: z.object({ get: fn, subscribe: fn }).optional(),
  }),
  viewer: z.object({ get: fn, subscribe: fn, identityToken: fn, requestSignIn: fn }),
  ui: z.object({
    interfaceLang: interfaceLangSchema,
    theme: themeSchema,
    subscribe: fn,
    /** Since contract 1.2; an older reader lacks it (spec 036). */
    chrome: z.object({ get: fn, subscribe: fn }).optional(),
  }),
  config: hostConfigSchema,
  report: fn,
});
