// ROOM-056's description after decision 0015: Sefaria sends the email. Idempotent: a second run prints "already applied".
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../features.json", import.meta.url);
const WANT = {
  name: "Inviting by email",
  description:
    "An email in the invite bar is answered invited at once; afterwards Social asks Sefaria (POST /api/social/internal/room-invites, signed): an active account is told in Social, any other address gets one email from Sefaria's own email system in the inviter's language. Once a day per address; only a keyed hash of the address is kept. Without SEFARIA_INTERNAL_SECRET email entries are unavailable.",
};
const atlas = JSON.parse(readFileSync(FILE, "utf8"));
const list = Array.isArray(atlas) ? atlas : atlas.features;
const entry = list.find((f) => f.id === "ROOM-056");
if (!entry) throw new Error("ROOM-056 is not in the atlas");
let changed = 0;
for (const [k, v] of Object.entries(WANT))
  if (entry[k] !== v) {
    entry[k] = v;
    changed++;
  }
if (changed) {
  entry.changed = [...(entry.changed ?? []), { spec: "059", date: "2026-11-29" }];
  writeFileSync(FILE, `${JSON.stringify(atlas, null, 2)}\n`);
  console.log("ROOM-056 updated");
} else console.log("already applied");
