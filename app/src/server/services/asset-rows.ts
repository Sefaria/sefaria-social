// Deleting Claude assets' rows, in the one place that does. A shiur's pin has no foreign key to an asset, since Sefaria may store
// it (spec 114), so what the key's cascade did is done here: the pins of a deleted asset go with it, in every shiur. So does the
// title that posts keep of it, which its author wrote; the posts stay, and say that the asset is no longer available.
import { and, eq, inArray, type SQL } from "drizzle-orm";
import { assets, posts, shiurAssets } from "../db/schema";
import type { Executor } from "./person-profile";

/**
 * Delete the assets that match, with their versions and indexed refs (cascade), their pins and the titles posts keep. Run inside
 * a transaction. The assets go first: a pin being made holds its asset's row, so it is either waited for and deleted here, or
 * finds no asset.
 */
export async function deleteAssetRows(tx: Executor, where: SQL): Promise<string[]> {
  const gone = (await tx.delete(assets).where(where).returning({ id: assets.id })).map((a) => a.id);
  if (!gone.length) return gone;
  await tx.delete(shiurAssets).where(inArray(shiurAssets.assetId, gone));
  await tx
    .update(posts)
    .set({ embedTitle: null })
    .where(and(eq(posts.embedKind, "asset"), inArray(posts.embedId, gone)));
  return gone;
}
