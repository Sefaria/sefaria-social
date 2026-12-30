// What the shiur page shows of a shiur, checked before it is rendered (specs 063, 079 and 114): the same for the public answer and
// for an entry of the owner's own list, which are one shape. Fields that the page does not show pass unchecked.
import { z } from "zod";

export const shiurSchema = z.looseObject({
  id: z.string(),
  title: z.string(),
  owner: z.looseObject({ name: z.string() }),
  recordings: z.array(z.looseObject({ id: z.string(), title: z.string().nullable() })),
  assets: z.array(
    z.looseObject({
      assetId: z.string(),
      versionId: z.string(),
      n: z.number(),
      title: z.string(),
      description: z.string(),
      firstRef: z.string(),
      contentUrl: z.string(),
      shiurUrl: z.string().nullable(),
      position: z.number(),
      outsideContent: z.boolean().optional(),
    }),
  ),
  unavailableAssets: z
    .array(
      z.looseObject({
        assetId: z.string(),
        position: z.number(),
        /** Anything is taken: the page shows a reason it does not know as "cannot be opened right now", without the title. */
        reason: z.unknown(),
        title: z.string().nullable(),
      }),
    )
    .optional(),
});
