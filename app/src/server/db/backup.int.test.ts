// The nightly backup and its restore on real Postgres (spec 102): the commands are the CronJob's own, read from the manifest;
// the bucket is a directory.
// @feature OPS-115 A nightly dump of production's database, and a tested restore
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import YAML from "yaml";

const REPO = fileURLToPath(new URL("../../../..", import.meta.url));
const source = inject("databaseUrl");
const emptyUrl = (() => {
  const u = new URL(source);
  u.pathname = "/sefaria_social_restore_test";
  return u.toString();
})();
const dir = mkdtempSync(path.join(tmpdir(), "backup-"));

async function sql(url: string, text: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query(text)).rows;
  } finally {
    await c.end();
  }
}
const admin = () => {
  const u = new URL(source);
  u.pathname = "/postgres";
  return u.toString();
};
const resetEmpty = async () => {
  await sql(admin(), "drop database if exists sefaria_social_restore_test");
  await sql(admin(), "create database sefaria_social_restore_test");
};
/** Every table with its rows, in a fixed order. */
async function contents(url: string) {
  const tables = await sql(
    url,
    "select table_schema s, table_name t from information_schema.tables where table_schema in ('public','drizzle') order by 1, 2",
  );
  const out: Record<string, unknown[]> = {};
  for (const { s, t } of tables)
    out[`${s}.${t}`] = (await sql(url, `select to_jsonb(x) j from "${s}"."${t}" x order by to_jsonb(x)::text`)).map((r) => r.j);
  return out;
}

interface Container {
  name: string;
  command: string[];
  env: { name: string; value?: string }[];
}
function job() {
  const file = path.join(REPO, "deploy/k8s/prod/backup.yaml");
  expect(existsSync(file), "deploy/k8s/prod/backup.yaml exists").toBe(true);
  const cron = YAML.parseAllDocuments(readFileSync(file, "utf8"))
    .map((d) => d.toJS())
    .find((o) => o.kind === "CronJob");
  const pod = cron.spec.jobTemplate.spec.template.spec;
  return { dump: pod.initContainers[0] as Container, upload: pod.containers[0] as Container };
}
/**
 * Runs a command with Postgres's client tools: this machine's when they are at least the server's version (pg_dump refuses a
 * newer server), otherwise the same image production uses.
 */
let clientInDocker = false;
function withClient(command: string[], env: Record<string, string>) {
  if (!clientInDocker)
    return spawnSync(command[0]!, command.slice(1), { cwd: REPO, encoding: "utf8", env: { ...process.env, ...env } });
  const image = YAML.parse(readFileSync(path.join(REPO, "docker-compose.yaml"), "utf8")).services.postgres.image;
  const vars = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const mounts = ["-v", `${dir}:${dir}`, "-v", `${REPO}:${REPO}:ro`, "-w", REPO];
  return spawnSync("docker", ["run", "--rm", "--network", "host", ...mounts, ...vars, image, ...command], { encoding: "utf8" });
}
const dumpFile = path.join(dir, "social.dump");
const dump = () => withClient(job().dump.command, { DATABASE_URL: source, BACKUP_FILE: dumpFile });
const upload = (target: string) => {
  const { command } = job().upload;
  return spawnSync(command[0]!, command.slice(1), {
    cwd: REPO,
    encoding: "utf8",
    env: { ...process.env, BACKUP_FILE: dumpFile, BACKUP_TARGET: target, BACKUP_ENVIRONMENT: "prod" },
  });
};
const restore = (url: string) => withClient(["sh", "deploy/k8s/restore.sh", dumpFile], { DATABASE_URL: url });

describe("spec 102: backup and restore", () => {
  beforeAll(async () => {
    chmodSync(dir, 0o777);
    const [{ v }] = (await sql(source, "select current_setting('server_version_num')::int / 10000 v")) as [{ v: number }];
    const local = spawnSync("pg_dump", ["--version"], { encoding: "utf8" }).stdout?.match(/ (\d+)/)?.[1];
    clientInDocker = !local || Number(local) < v;
    await sql(
      source,
      "insert into rooms (id, title, owner_user_id) values ('00000000-0000-4000-8000-000000000102', 'חברותא and quotes', 7)",
    );
  });
  afterAll(async () => {
    await sql(source, "delete from rooms where id = '00000000-0000-4000-8000-000000000102'");
    await sql(admin(), "drop database if exists sefaria_social_restore_test");
    rmSync(dir, { recursive: true, force: true });
  });

  // @ac 102/AC-009
  it("writes a dump named with the environment and the UTC date", () => {
    const d = dump();
    expect(d.stderr).toBe("");
    expect(d.status).toBe(0);
    const bucket = mkdtempSync(path.join(dir, "bucket-"));
    const u = upload(`file:${bucket}`);
    expect(u.status, u.stderr).toBe(0);
    const day = new Date().toISOString().slice(0, 10);
    const [name, ...others] = readdirSync(path.join(bucket, "prod"));
    expect(others).toEqual([]);
    expect(name).toMatch(new RegExp(`^social-prod-${day}T\\d{6}Z\\.dump$`));
    expect(readFileSync(path.join(bucket, "prod", name!)).equals(readFileSync(dumpFile))).toBe(true);
  });

  // @ac 102/AC-009
  it("a dump or an upload that fails exits non-zero", () => {
    expect(
      withClient(job().dump.command, { DATABASE_URL: "postgres://x:y@127.0.0.1:1/none", BACKUP_FILE: path.join(dir, "no") })
        .status,
    ).not.toBe(0);
    expect(upload("file:/dev/null/refused").status).not.toBe(0);
    expect(upload("").status).not.toBe(0);
  });

  // @ac 102/AC-010
  it("restores into an empty database with the same tables and rows", async () => {
    expect(dump().status).toBe(0);
    await resetEmpty();
    const r = restore(emptyUrl);
    expect(r.status, r.stderr).toBe(0);
    const want = await contents(source);
    expect(want["public.rooms"]!.length).toBeGreaterThan(0);
    expect(want["drizzle.__drizzle_migrations"]!.length).toBeGreaterThan(0);
    expect(await contents(emptyUrl)).toEqual(want);
  });

  // @ac 102/AC-010
  it("refuses a database that is not empty and leaves it alone", async () => {
    expect(dump().status).toBe(0);
    await resetEmpty();
    await sql(emptyUrl, "create table kept (n int); insert into kept values (1)");
    const r = restore(emptyUrl);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/not empty/);
    expect(await contents(emptyUrl)).toEqual({ "public.kept": [{ n: 1 }] });
  });
});
