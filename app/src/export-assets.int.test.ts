// Acceptance tests for spec 114 AC-008 and AC-009 (`npm run export-assets -- <folder>`), L2: real Postgres and a real file store,
// filled through the served routes; the command runs with tsx, as an operator runs it.
// @feature OPS-113 Export every Claude asset with its file
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getRouter } from "~/router";
import { assetHtml, startFakeSefaria, type FakeSefaria } from "../../test/integration/fake-sefaria";
import { harness, type Harness } from "../../test/integration/harness";
import { publicTables, seedEveryTable } from "../../test/integration/schema-walk";

const EXPORT = fileURLToPath(new URL("../scripts/export-assets.ts", import.meta.url));
const TSX = fileURLToPath(new URL("../../node_modules/.bin/tsx", import.meta.url));

const OWNER = 973114001;
const OTHER = 973114002;
/** What must never be printed: a title, a name, an address in a description, and the owners' ids. */
const PRIVATE = ["Quiet Orchard", "Test Author Tamar", "someone@example.test", String(OWNER), String(OTHER)];
const TIMES = {
  created: "2026-01-02T03:04:05.678901Z",
  updated: "2026-02-03T04:05:06.000000Z",
  at: "2026-03-04T05:06:07.120000Z",
};

type Saved = { asset: { id: string }; version: { id: string } };
type Line = Record<string, unknown> & { id: string; versions: (Record<string, unknown> & { id: string })[] };

let sefaria: FakeSefaria;
beforeAll(async () => {
  sefaria = await startFakeSefaria();
});
afterAll(async () => {
  await sefaria.close();
});

const temp = (name: string) => mkdtempSync(path.join(tmpdir(), `social-${name}-`));
const newFolder = () => path.join(temp("export"), "out");

/** Run the command as an operator does. Not spawnSync: the fake Sefaria in this process must be able to answer meanwhile. */
const run = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ status: unknown; stdout: string; stderr: string }>((resolve) => {
    execFile(TSX, [EXPORT, ...args], { env: { ...process.env, ...env }, timeout: 15_000 }, (error, stdout, stderr) =>
      resolve({ status: error ? error.code : 0, stdout, stderr }),
    );
  });

/** Every file under a folder, by its path from there, with its bytes' hash. */
function tree(root: string): Record<string, string> {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  const entries = files.map((e) => {
    const file = path.join(e.parentPath, e.name);
    return [path.relative(root, file), createHash("sha256").update(readFileSync(file)).digest("hex")] as const;
  });
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)));
}
const lines = (folder: string) =>
  readFileSync(path.join(folder, "assets.jsonl"), "utf8")
    .trimEnd()
    .split("\n")
    .map((l) => JSON.parse(l) as Line);

/** Two people's assets: one with two versions, the first published; one hidden; one that is neither. */
async function load() {
  const store = temp("export-store");
  process.env.ASSET_STORE_DIR = store;
  process.env.SEFARIA_API_ORIGIN = sefaria.origin;
  const h = await harness(getRouter());
  const owner = await h.token(OWNER, { name: "Test Author Tamar" });
  const other = await h.token(OTHER, { name: "Test Author Tamar" });
  const save = async (token: string, verse: number, assetId?: string) => {
    const html = assetHtml([`Genesis 1:${verse}`], { title: `Quiet Orchard ${verse}`, description: "Ask someone@example.test" });
    const body = { html, sourceUrl: "https://example.test/quiet", ...(assetId ? { assetId } : {}) };
    const r = await h.call("POST", "/api/v1/claude-assets", { token, body });
    expect(r.status).toBe(201);
    return { ...(r.json as Saved), html };
  };
  const first = await save(owner, 1);
  const second = await save(owner, 2, first.asset.id);
  const hidden = await save(other, 3);
  const plain = await save(other, 4);
  await h.sql("update assets set published_version_id = $2, published_at = $3 where id = $1", [
    first.asset.id,
    first.version.id,
    TIMES.at,
  ]);
  await h.sql("update assets set hidden = true, hidden_at = $2 where id = $1", [hidden.asset.id, TIMES.at]);
  await h.sql("update assets set created_at = $1, updated_at = $2", [TIMES.created, TIMES.updated]);
  await h.sql("update asset_versions set created_at = $1", [TIMES.created]);
  /** The file in Social's store of a version. */
  const stored = async (versionId: string) => {
    const [row] = await h.sql<{ storage_key: string }>("select storage_key from asset_versions where id = $1", [versionId]);
    return path.join(store, row!.storage_key);
  };
  return { h, store, first, second, hidden, plain, stored };
}

/** A fingerprint of every row of every table. */
async function rows(h: Harness): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const t of await publicTables(h.sql))
    [out[t]] = await h.sql(`select count(*)::int as n, md5(string_agg(t::text, '|' order by t::text)) as rows from "${t}" t`);
  return out;
}

describe("spec 114: npm run export-assets", () => {
  // @ac 114/AC-008
  it("writes every asset with its versions, published version and hidden mark, and each version's exact file", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    const { h, first, second, hidden, plain } = await load();
    const folder = newFolder();
    expect(await run([folder])).toEqual({
      status: 0,
      stdout: `export-assets: wrote 3 assets (1 hidden, 1 published) and 4 versions, ${[first, second, hidden, plain].reduce((n, s) => n + Buffer.byteLength(s.html), 0)} bytes. Every file matches its hash.\n`,
      stderr: "",
    });

    const version = (s: typeof first, n: number, verse: number) => ({
      id: s.version.id,
      n,
      sha256: createHash("sha256").update(s.html).digest("hex"),
      bytes: Buffer.byteLength(s.html),
      createdAt: TIMES.created,
      manifest: {
        v: 1,
        title: `Quiet Orchard ${verse}`,
        description: "Ask someone@example.test",
        lang: "en",
        refs: [
          {
            ref: `Genesis 1:${verse}`,
            heRef: `בראשית 1:${verse}`,
            label: null,
            sourceRef: `Genesis 1:${verse}`,
            sectionRefs: ["Genesis 1"],
            segmentRefs: [`Genesis 1:${verse}`],
          },
        ],
      },
    });
    const asset = (s: typeof first, ownerUserId: number, verse: number, versions: unknown[]) => ({
      id: s.asset.id,
      ownerUserId,
      title: `Quiet Orchard ${verse}`,
      description: "Ask someone@example.test",
      lang: "en",
      sourceUrl: "https://example.test/quiet",
      currentVersionId: s.version.id,
      publishedVersionId: null,
      publishedAt: null,
      hidden: false,
      hiddenAt: null,
      createdAt: TIMES.created,
      updatedAt: TIMES.updated,
      versions,
    });
    const expected = [
      {
        ...asset(second, OWNER, 2, [version(first, 1, 1), version(second, 2, 2)]),
        publishedVersionId: first.version.id,
        publishedAt: TIMES.at,
      },
      { ...asset(hidden, OTHER, 3, [version(hidden, 1, 3)]), hidden: true, hiddenAt: TIMES.at },
      asset(plain, OTHER, 4, [version(plain, 1, 4)]),
    ].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(lines(folder)).toEqual(expected);

    expect(Object.keys(tree(folder)).sort()).toEqual(
      ["assets.jsonl", ...[first, second, hidden, plain].map((s) => `files/${s.version.id}.html`)].sort(),
    );
    for (const s of [first, second, hidden, plain])
      expect(readFileSync(path.join(folder, "files", `${s.version.id}.html`), "utf8")).toBe(s.html);

    // Every column is in the export, but for these two; a new column fails here until somebody decides about it.
    const columns = async (table: string) =>
      (
        await h.sql<{ name: string }>("select column_name as name from information_schema.columns where table_name = $1", [table])
      ).map((c) => c.name.replace(/_(.)/g, (_, x: string) => x.toUpperCase()));
    const [line] = lines(folder);
    expect([...Object.keys(line!)].sort()).toEqual([...(await columns("assets")), "versions"].sort());
    expect([...Object.keys(line!.versions[0]!), "assetId", "storageKey"].sort()).toEqual(
      (await columns("asset_versions")).sort(),
    );
  });

  // @ac 114/AC-008
  it("keeps the folder to its owner, and takes an empty one that is there", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    const { first } = await load();
    const folder = newFolder();
    mkdirSync(folder, { mode: 0o755 });
    expect((await run([folder])).status).toBe(0);
    const mode = (...p: string[]) => (statSync(path.join(folder, ...p)).mode & 0o777).toString(8);
    expect([mode(), mode("files"), mode("assets.jsonl"), mode("files", `${first.version.id}.html`)]).toEqual([
      "700",
      "700",
      "600",
      "600",
    ]);
  });

  // @ac 114/AC-008
  it("names every version whose file is missing or differs, exits 1 and leaves no assets.jsonl", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    const { first, second, hidden, plain, stored } = await load();
    await rm(await stored(first.version.id));
    writeFileSync(await stored(second.version.id), second.html.replace("Day one", "Day two")); // the same size
    writeFileSync(await stored(hidden.version.id), `${hidden.html}\n`);
    const folder = newFolder();
    const r = await run([folder]);
    expect([r.status, r.stdout]).toEqual([1, ""]);
    const ids = r.stderr.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? [];
    expect(ids.sort()).toEqual([first, second, hidden].map((s) => s.version.id).sort());
    expect(r.stderr).toContain(`${first.version.id} missing`);
    expect(r.stderr).toContain(`${second.version.id} differs`);
    expect(r.stderr).toContain(`${hidden.version.id} differs`);
    // Only the good file was kept, and nothing that could be taken for a whole export.
    expect(Object.keys(tree(folder))).toEqual([`files/${plain.version.id}.html`]);
  });

  // @ac 114/AC-008
  it("fails when a file matches its hash but not the size in its row", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    const { h, plain } = await load();
    await h.sql("update asset_versions set bytes = bytes + 1 where id = $1", [plain.version.id]);
    const folder = newFolder();
    const r = await run([folder]);
    expect([r.status, r.stderr.includes(`${plain.version.id} differs`), existsSync(path.join(folder, "assets.jsonl"))]).toEqual([
      1,
      true,
      false,
    ]);
  });

  // @ac 114/AC-008
  it("refuses a folder that is not new or empty, or is in the wrong place, before it reads anything", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    const { store } = await load();
    const full = temp("export-full");
    writeFileSync(path.join(full, "notes.txt"), "kept");
    const repo = temp("export-repo");
    mkdirSync(path.join(repo, ".git"));
    const refused: [string[], string][] = [
      [[], "usage: npm run export-assets -- <folder>"],
      [["out"], "full path"],
      [[full, "extra"], "usage: npm run export-assets -- <folder>"],
      [[full], "not empty"],
      [[path.join(full, "notes.txt")], "not a folder"],
      [[path.join(full, "no", "such")], "does not exist"],
      [[path.join(repo, "out")], "git"],
      [[path.join(store, "out")], "ASSET_STORE_DIR"],
    ];
    // No database answers there: had it read anything, it would have failed with 1.
    for (const [args, why] of refused) {
      const r = await run(args, { DATABASE_URL: "postgres://127.0.0.1:9/none" });
      expect([r.status, r.stdout, r.stderr.includes(why)], why).toEqual([2, "", true]);
    }
    expect([tree(full), existsSync(path.join(repo, "out")), existsSync(path.join(store, "out"))]).toEqual([
      { "notes.txt": createHash("sha256").update("kept").digest("hex") },
      false,
      false,
    ]);
  }, 40_000);

  // @ac 114/AC-008
  it("stops, and makes no folder, when it cannot tell whether the folder is in the store or in a git repository", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    await load();
    // A link to itself is there, but looking at it is an error (ELOOP), whoever runs the test.
    const repo = temp("export-repo");
    symlinkSync(".git", path.join(repo, ".git"));
    const badStore = path.join(temp("export-store"), "store");
    symlinkSync("store", badStore);
    const cases: [string, Record<string, string>][] = [
      [path.join(repo, "out"), {}],
      [newFolder(), { ASSET_STORE_DIR: badStore }],
    ];
    for (const [folder, env] of cases) {
      const r = await run([folder], env);
      expect([r.status, r.stdout, r.stderr.includes("FAILED (ELOOP)"), r.stderr.includes(tmpdir())]).toEqual([
        1,
        "",
        true,
        false,
      ]);
      expect(existsSync(folder)).toBe(false);
    }
  });

  // Held before: a store that is not there is not an error of the folder's check, and then every file is bad.
  it("still makes the folder when the store is not there", async () => {
    await load();
    const file = path.join(temp("export-store"), "file");
    writeFileSync(file, "");
    for (const store of [path.join(temp("export-store"), "none"), path.join(file, "store")]) {
      const folder = newFolder();
      const r = await run([folder], { ASSET_STORE_DIR: store });
      expect([r.status, r.stderr.includes("4 of 4 files are bad"), existsSync(folder)]).toEqual([1, true, true]);
    }
  });

  // @ac 114/AC-008
  it("refuses to guess the database, and names a wrong setting, before it makes the folder", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    await load();
    const folder = newFolder();
    // Without DATABASE_URL the server's default is a local database: an export of that one would look whole.
    const unset = await run([folder], { DATABASE_URL: "" });
    expect([unset.status, unset.stdout, unset.stderr.includes("DATABASE_URL is not set")]).toEqual([2, "", true]);
    const wrong = await run([folder], { ASSETS_SOURCE: "elsewhere" });
    expect([wrong.status, wrong.stdout, wrong.stderr.includes("configuration: ASSETS_SOURCE")]).toEqual([2, "", true]);
    expect(wrong.stderr).not.toContain("elsewhere");
    expect(existsSync(folder)).toBe(false);
  });

  // @ac 114/AC-008
  it("prints no title, name, address, user id or place, whether it works or fails", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    const { h, store, plain, stored } = await load();
    const outputs = [await run([newFolder()])];
    await rm(await stored(plain.version.id));
    outputs.push(await run([newFolder()]));
    mkdirSync(await stored(plain.version.id)); // reading it fails with an error that names its path
    outputs.push(await run([newFolder()]));
    outputs.push(await run([newFolder()], { DATABASE_URL: "postgres://operator:hunter2@127.0.0.1:9/none" }));
    await h.sql("update asset_versions set storage_key = '../../Quiet Orchard' where id = $1", [plain.version.id]);
    outputs.push(await run([newFolder()]));
    expect(outputs.map((o) => o.status)).toEqual([0, 1, 1, 1, 1]);
    const printed = outputs.map((o) => o.stdout + o.stderr).join("\n");
    for (const secret of [...PRIVATE, store, tmpdir(), "assets/", "hunter2", "127.0.0.1", "    at "])
      expect(printed.includes(secret), secret).toBe(false);
  }, 40_000);

  // @ac 114/AC-008
  it("changes no table and no stored file, and asks Sefaria nothing, whoever stores the assets", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    const { h, store } = await load();
    await seedEveryTable(h.sql, 973114003, 973114004, 973114005);
    mkdirSync(path.join(store, "assets", "seed"));
    writeFileSync(path.join(store, "assets", "seed", "a.html"), "0123456789");
    await h.sql("update asset_versions set sha256 = $1 where storage_key = 'assets/seed/a.html'", [
      createHash("sha256").update("0123456789").digest("hex"),
    ]);
    const before = [await rows(h), tree(store)];
    const asked = () => [sefaria.requests.length, sefaria.assetRequests.length, sefaria.userRequests.length];
    const askedBefore = asked();
    const folders = { social: newFolder(), sefaria: newFolder() };
    for (const [source, folder] of Object.entries(folders))
      expect((await run([folder], { ASSETS_SOURCE: source })).status, source).toBe(0);
    expect([await rows(h), tree(store)]).toEqual(before);
    expect(asked()).toEqual(askedBefore);
    expect([lines(folders.sefaria).length, tree(folders.sefaria)]).toEqual([5, tree(folders.social)]);
  });

  // @ac 114/AC-009
  it("writes the same bytes twice when nothing changed between", async () => {
    expect(existsSync(EXPORT), "app/scripts/export-assets.ts").toBe(true);
    const { h } = await load();
    const [one, two] = [newFolder(), newFolder()];
    /** Put the rows of both tables in this order on the disk, which is the order Postgres gives them in when not asked for one. */
    const stored = async (order: "asc" | "desc") => {
      await h.sql(`create index export_test_a on assets (id ${order})`);
      await h.sql(`create index export_test_v on asset_versions (asset_id ${order}, n ${order})`);
      await h.sql("cluster assets using export_test_a");
      await h.sql("cluster asset_versions using export_test_v");
      await h.sql("drop index export_test_a, export_test_v");
    };
    await stored("asc");
    expect((await run([one])).status).toBe(0);
    await stored("desc"); // and an operator in another time zone
    expect((await run([two], { TZ: "Asia/Jerusalem" })).status).toBe(0);
    expect(tree(two)).toEqual(tree(one));
    expect(Object.keys(tree(one))).toHaveLength(5);
  });
});
