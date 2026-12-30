// Deleting Claude assets' rows, in the one place that does. A shiur's pin has no foreign key to an asset, since Sefaria may store
// it (spec 114), so what the key's cascade did is done here: the pins of a deleted asset go with it, in every shiur. So does the
// title that posts keep of it, which its author wrote; the posts stay, and say that the asset is no longer available.
import { and, eq, inArray, type SQL } from "drizzle-orm";
import { assets, posts, shiurAssets } from "../db/schema";
import type { Executor } from "./person-profile";

/**
 * Delete the assets that match, with their versions and indexed refs (cascade), their pins and the titles posts keep. Run inside
 * a transaction. The assets go first: a pin or a post being made holds its asset's row, so it is either waited for and what it kept
 * is deleted here, or it finds no asset. An asset saved only in Sefaria has no row here to delete or to hold.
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

/**
 * Whether Social's own copy of an asset is still there and not hidden; for a pin or a post that was checked with Sefaria before
 * this transaction, since its author may have been deleted, or staff have hidden it, meanwhile. The lock makes a deletion wait for
 * the transaction, so that `deleteAssetRows` clears what it writes.
 */
export async function holdAssetCopy(tx: Executor, assetId: string): Promise<boolean> {
  const [copy] = await tx
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.hidden, false)))
    .for("key share");
  return copy !== undefined;
}
