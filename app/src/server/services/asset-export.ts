// The export of every Claude asset with its file, for the copy into Sefaria (spec 114 AC-008, AC-009): a folder with `files/` and,
// written last and only when every file matched its row, `assets.jsonl`. It reads Social and changes nothing in it. The folder
// holds other people's private pages, so only its owner may open it, and nothing here puts a title, a name, a user id or a path
// into a message: an operator's terminal and its logs are not the place for them.
import { createHash } from "node:crypto";
import { chmod, mkdir, open, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { asc, sql, type AnyColumn } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { assets, assetVersions } from "../db/schema";
import type { ObjectStore } from "./object-store";

/** The folder cannot be used; the message says why and is safe to print. */
export class ExportRefused extends Error {}

/** How many files are read at the same time; each is at most ASSET_MAX_BYTES. */
const FILES_AT_ONCE = 4;
/** The pool's 5 seconds are for requests; this reads whole tables. */
const READ_TIMEOUT = "5min";

const VersionId = z.uuid();

/** One fixed form whatever the server's or the operator's time zone, with the microseconds that a Date would drop. */
const time = (column: AnyColumn) => sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const timeOrNull = (column: AnyColumn) => time(column) as ReturnType<typeof sql<string | null>>;

/** Where a version's file is in Social's store. Not exported: it means nothing outside this server. */
interface StoredFile {
  versionId: string;
  storageKey: string;
  sha256: string;
  bytes: number;
}

/**
 * Every asset, in order of id, and its versions, in order of number, from one snapshot of the database. The keys of a line are in
 * the order they have here. A version's `asset_id` is left out because it is nested in its asset, `storage_key` as said above.
 */
export async function readAssets(db: Db) {
  const { rows, versions } = await db.transaction(
    async (tx) => {
      await tx.execute(sql`select set_config('statement_timeout', ${READ_TIMEOUT}, true)`);
      const rows = await tx
        .select({
          id: assets.id,
          ownerUserId: assets.ownerUserId,
          title: assets.title,
          description: assets.description,
          lang: assets.lang,
          sourceUrl: assets.sourceUrl,
          currentVersionId: assets.currentVersionId,
          publishedVersionId: assets.publishedVersionId,
          publishedAt: timeOrNull(assets.publishedAt),
          hidden: assets.hidden,
          hiddenAt: timeOrNull(assets.hiddenAt),
          createdAt: time(assets.createdAt),
          updatedAt: time(assets.updatedAt),
        })
        .from(assets)
        .orderBy(asc(assets.id));
      const versions = await tx
        .select({
          assetId: assetVersions.assetId,
          storageKey: assetVersions.storageKey,
          version: {
            id: assetVersions.id,
            n: assetVersions.n,
            sha256: assetVersions.sha256,
            bytes: assetVersions.bytes,
            createdAt: time(assetVersions.createdAt),
            manifest: assetVersions.manifest,
          },
        })
        .from(assetVersions)
        .orderBy(asc(assetVersions.assetId), asc(assetVersions.n));
      return { rows, versions };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  const byAsset = new Map<string, (typeof versions)[number]["version"][]>(rows.map((a) => [a.id, []]));
  for (const v of versions) byAsset.get(v.assetId)!.push(v.version);
  return {
    assets: rows.map((a) => ({ ...a, versions: byAsset.get(a.id)! })),
    files: versions.map(({ storageKey, version: { id, sha256, bytes } }): StoredFile => ({
      versionId: id,
      storageKey,
      sha256,
      bytes,
    })),
  };
}
export type AssetsRead = Awaited<ReturnType<typeof readAssets>>;

const errorCode = (e: unknown) => (e as NodeJS.ErrnoException).code;
/** Whether the error says that nothing is there. Any other (no permission, a loop of links) says nothing, and stops the export. */
const isAbsent = (e: unknown) => errorCode(e) === "ENOENT" || errorCode(e) === "ENOTDIR";
const inside = (folder: string, parent: string) => folder === parent || folder.startsWith(parent + path.sep);

/** Make the folder, or take an empty one, readable by its owner only. Throws ExportRefused, before anything is written. */
export async function prepareFolder(folder: string, storeDir: string): Promise<string> {
  if (!path.isAbsolute(folder)) throw new ExportRefused("give the folder's full path.");
  let parent: string;
  try {
    parent = await realpath(path.dirname(path.resolve(folder)));
  } catch (e) {
    if (isAbsent(e)) throw new ExportRefused("the folder that should hold it does not exist.");
    throw e;
  }
  let target = path.join(parent, path.basename(path.resolve(folder)));
  const nullIfAbsent = (e: unknown) => {
    if (isAbsent(e)) return null;
    throw e;
  };
  const there = await stat(target).catch(nullIfAbsent);
  if (there) {
    if (!there.isDirectory()) throw new ExportRefused("it is not a folder.");
    target = await realpath(target);
    if ((await readdir(target)).length) throw new ExportRefused("the folder is not empty. Give a new one.");
  }
  const store = (await realpath(storeDir).catch(nullIfAbsent)) ?? path.resolve(storeDir);
  if (inside(target, store)) throw new ExportRefused("the folder is inside ASSET_STORE_DIR, which the export must not change.");
  for (let dir = target; ; dir = path.dirname(dir)) {
    const git = await stat(path.join(dir, ".git")).catch(nullIfAbsent);
    if (git) throw new ExportRefused("the folder is inside a git repository. Other people's private pages must not be there.");
    if (dir === path.dirname(dir)) break;
  }
  if (there) await chmod(target, 0o700);
  else await mkdir(target, { mode: 0o700 });
  await mkdir(path.join(target, "files"), { mode: 0o700 });
  return target;
}

export interface BadFile {
  versionId: string;
  problem: "missing" | "differs from its row" | "could not be read";
}

/** Copy one version's file, exactly, if it is the one its row describes. */
async function copyFile(file: StoredFile, folder: string, store: ObjectStore): Promise<BadFile | null> {
  const versionId = VersionId.parse(file.versionId); // it becomes a file's name
  let bytes: Uint8Array | null;
  try {
    bytes = await store.get(file.storageKey);
  } catch {
    // The error names the file's place in the store, so it is reported by the version's id, with the other bad files.
    return { versionId, problem: "could not be read" };
  }
  if (!bytes) return { versionId, problem: "missing" };
  if (bytes.byteLength !== file.bytes || createHash("sha256").update(bytes).digest("hex") !== file.sha256)
    return { versionId, problem: "differs from its row" };
  await writeFile(path.join(folder, "files", `${versionId}.html`), bytes, { mode: 0o600, flag: "wx", flush: true });
  return null;
}

/**
 * Copy every file, then write `assets.jsonl`, under another name until it is whole. When a file is bad there is no `assets.jsonl`;
 * all the bad ones are returned. `folder` is what `prepareFolder` returned.
 */
export async function writeExport(folder: string, read: AssetsRead, store: ObjectStore): Promise<BadFile[]> {
  const bad: BadFile[] = [];
  const waiting = read.files.values();
  const copyAll = async () => {
    for (const file of waiting) {
      const problem = await copyFile(file, folder, store);
      if (problem) bad.push(problem);
    }
  };
  await Promise.all(Array.from({ length: FILES_AT_ONCE }, copyAll));
  if (bad.length) return bad.sort((a, b) => (a.versionId < b.versionId ? -1 : 1));
  const partial = path.join(folder, "assets.jsonl.partial");
  const out = await open(partial, "wx", 0o600);
  try {
    for (const asset of read.assets) await out.appendFile(`${JSON.stringify(asset)}\n`); // all of it, or an error
    await out.sync();
  } finally {
    await out.close();
  }
  await rename(partial, path.join(folder, "assets.jsonl"));
  return bad;
}
