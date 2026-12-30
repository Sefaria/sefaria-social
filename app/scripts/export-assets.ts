// `npm run export-assets -- <folder>`: write every Claude asset, hidden and unpublished ones too, with every version's file, to a
// new folder, for the copy into Sefaria (spec 114; docs/runbooks/server.md). Changes nothing in Social and does not ask Sefaria.
// Needs the server's DATABASE_URL and its object store (ASSET_STORE_DIR). Prints counts, sizes and version ids, nothing else.
// Exit codes: 0 whole; 1 failed, the folder has no assets.jsonl; 2 refused, nothing was read.
import { getConfig } from "../src/server/config";
import { closeDb, getDb } from "../src/server/db/client";
import { ExportRefused, prepareFolder, readAssets, writeExport } from "../src/server/services/asset-export";
import { objectStore, objectStoreDir } from "../src/server/services/object-store";

const args = process.argv.slice(2);
if (args.length !== 1 || !args[0] || args[0].startsWith("-")) {
  console.error("usage: npm run export-assets -- <folder> (its full path; new or empty)");
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  // The server's default is a local database: an export of that one would look whole.
  console.error("export-assets: refused: DATABASE_URL is not set.");
  process.exit(2);
}
try {
  getConfig();
} catch (e) {
  console.error(`export-assets: refused: ${(e as Error).message}`); // it names the variables, never a value
  process.exit(2);
}
try {
  const folder = await prepareFolder(args[0], objectStoreDir());
  const read = await readAssets(getDb()).finally(closeDb); // the files can take long, and need no database
  const bad = await writeExport(folder, read, objectStore());
  if (bad.length) {
    for (const b of bad) console.error(`export-assets: version ${b.versionId} ${b.problem}`);
    console.error(
      `export-assets: FAILED: ${bad.length} of ${read.files.length} files are bad, so there is no assets.jsonl. Delete the folder, see docs/runbooks/server.md, and run it again.`,
    );
    process.exitCode = 1;
  } else {
    const count = (is: (a: (typeof read.assets)[number]) => boolean) => read.assets.filter(is).length;
    const bytes = read.files.reduce((n, f) => n + f.bytes, 0);
    console.log(
      `export-assets: wrote ${read.assets.length} assets (${count((a) => a.hidden)} hidden, ${count((a) => a.publishedVersionId !== null)} published) and ${read.files.length} versions, ${bytes} bytes. Every file matches its hash.`,
    );
  }
} catch (e) {
  if (e instanceof ExportRefused) {
    console.error(`export-assets: refused: ${e.message}`);
    process.exitCode = 2;
  } else {
    // An error's text can name a path, a host or a row, so only its code is printed.
    const cause = (e as { cause?: unknown }).cause ?? e;
    const code = String((cause as { code?: unknown }).code ?? "no code");
    console.error(
      `export-assets: FAILED (${/^[A-Z0-9_]{1,40}$/.test(code) ? code : "no code"}). There is no assets.jsonl. Check the database and the free space, then delete the folder and run it again.`,
    );
    process.exitCode = 1;
  }
}
