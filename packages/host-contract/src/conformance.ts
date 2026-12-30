// Compile-time proof that each runtime schema in schemas.ts produces exactly the pinned contract type it guards. If the
// reader changes a type in the contract (and the pin is updated), `npm run typecheck` fails here until the schema follows.
// Nothing in this file runs.
import type { z } from "zod";
import type {
  ChromeInsets,
  ReaderSnapshot,
  SegmentDecorations,
  SegmentLayer,
  SegmentRange,
  SegmentRangeLayer,
  SegmentRangeMark,
  SegmentSelectionApi,
  SnapshotChange,
  SurfaceHost,
} from "./contract";
import type {
  chromeInsetsSchema,
  contractVersionSchema,
  hostConfigSchema,
  hostLocationSchema,
  readerSnapshotSchema,
  reportEventSchema,
  segmentLayerIdSchema,
  segmentRangeLayerIdSchema,
  segmentRangeLayerSchema,
  segmentRangeMarkSchema,
  segmentRangeMarksSchema,
  segmentRangeSchema,
  segmentRangeStatusesSchema,
  segmentRefsSchema,
  segmentSelectionSchema,
  snapshotChangeSchema,
  surfaceHostShapeSchema,
  viewerSchema,
} from "./schemas";

/** True only when A and B are mutually assignable. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** True only when the two objects have the same members (a schema can say of a function only that it is one). */
type SameMembers<A, B> = Same<keyof A, keyof B>;
type HostReader = z.infer<typeof surfaceHostShapeSchema>["reader"];

export type Conformance = [
  Assert<Same<z.infer<typeof contractVersionSchema>, SurfaceHost["contract"]>>,
  Assert<Same<z.infer<typeof hostLocationSchema>, ReturnType<SurfaceHost["location"]["get"]>>>,
  Assert<Same<z.infer<typeof viewerSchema>, ReturnType<SurfaceHost["viewer"]["get"]>>>,
  Assert<Same<z.infer<typeof hostConfigSchema>, SurfaceHost["config"]>>,
  Assert<Same<z.infer<typeof reportEventSchema>, Parameters<SurfaceHost["report"]>[0]>>,
  Assert<Same<z.infer<typeof readerSnapshotSchema>, ReaderSnapshot>>,
  Assert<Same<z.infer<typeof snapshotChangeSchema>, SnapshotChange>>,
  Assert<Same<z.infer<typeof chromeInsetsSchema>, ChromeInsets>>,
  // What social sends a decoration layer (spec 068) fits what the reader takes.
  Assert<z.infer<typeof segmentRefsSchema> extends Parameters<SegmentLayer["set"]>[0] ? true : false>,
  Assert<
    z.infer<typeof segmentLayerIdSchema> extends Parameters<NonNullable<SurfaceHost["reader"]["segments"]>["layer"]>[0]
      ? true
      : false
  >,
  // SurfaceHost 1.4 (spec 112): what the reader reports as selected, the marks social sends, and the layer that takes them.
  Assert<Same<z.infer<typeof segmentRangeSchema>, SegmentRange>>,
  Assert<Same<z.infer<typeof segmentSelectionSchema>, ReturnType<SegmentSelectionApi["get"]>>>,
  Assert<Same<z.infer<typeof segmentRangeMarkSchema>, SegmentRangeMark>>,
  Assert<z.infer<typeof segmentRangeMarksSchema> extends Parameters<SegmentRangeLayer["set"]>[0] ? true : false>,
  Assert<Same<z.infer<typeof segmentRangeStatusesSchema>, ReturnType<SegmentRangeLayer["status"]>>>,
  Assert<SameMembers<z.infer<typeof segmentRangeLayerSchema>, SegmentRangeLayer>>,
  Assert<
    z.infer<typeof segmentRangeLayerIdSchema> extends Parameters<NonNullable<SegmentDecorations["ranges"]>>[0] ? true : false
  >,
  Assert<SameMembers<NonNullable<HostReader["selection"]>, SegmentSelectionApi>>,
  Assert<SameMembers<NonNullable<HostReader["segments"]>, SegmentDecorations>>,
];
