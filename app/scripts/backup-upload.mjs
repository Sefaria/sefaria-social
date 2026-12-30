// Puts a database dump in the backup bucket (spec 102): the second half of the nightly backup, run with the server's image
// after pg_dump has written the file (deploy/k8s/prod/backup.yaml). No dependency and no key: in the cluster the pod's own
// identity gives a short-lived token, which is never logged. It only ever adds an object, never replaces one.
//
//   BACKUP_FILE       the dump
//   BACKUP_TARGET     gs://<bucket>, or file:<folder> (tests)
//   BACKUP_ENVIRONMENT  the object's folder and part of its name: <env>/social-<env>-<UTC time>.dump
import { constants, createReadStream } from "node:fs";
import { copyFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";

const TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

async function main() {
  const { BACKUP_FILE: file, BACKUP_TARGET: target, BACKUP_ENVIRONMENT: env } = process.env;
  if (!file || !target || !env) throw new Error("BACKUP_FILE, BACKUP_TARGET and BACKUP_ENVIRONMENT are all required.");
  const { size } = await stat(file);
  if (size === 0) throw new Error(`${file} is empty; the dump did not work.`);
  const time = new Date()
    .toISOString()
    .replace(/\.\d+Z$/, "Z")
    .replaceAll(":", "");
  const name = `${env}/social-${env}-${time}.dump`;

  if (target.startsWith("file:")) {
    const to = path.join(target.slice("file:".length), name);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(file, to, constants.COPYFILE_EXCL);
  } else if (target.startsWith("gs://")) {
    const auth = await fetch(TOKEN_URL, { headers: { "metadata-flavor": "Google" }, signal: AbortSignal.timeout(30_000) });
    if (!auth.ok) throw new Error(`the pod's identity gave no token: HTTP ${auth.status}. Is workload identity set up?`);
    const { access_token: token } = await auth.json();
    const url = new URL(`https://storage.googleapis.com/upload/storage/v1/b/${target.slice("gs://".length)}/o`);
    // ifGenerationMatch=0: only when no object has this name.
    url.search = new URLSearchParams({ uploadType: "media", ifGenerationMatch: "0", name }).toString();
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream", "content-length": String(size) },
      body: createReadStream(file),
      duplex: "half",
    });
    if (!res.ok) throw new Error(`the bucket refused the dump: HTTP ${res.status}`);
    const stored = Number((await res.json()).size);
    if (stored !== size) throw new Error(`the bucket holds ${stored} bytes of ${size}`);
  } else throw new Error(`BACKUP_TARGET must be gs://<bucket> or file:<folder>`);
  console.log(JSON.stringify({ level: "info", event: "backup.stored", name, bytes: size }));
}

main().catch((e) => {
  console.error(JSON.stringify({ level: "error", event: "backup.failed", message: e.message }));
  process.exit(1);
});
