// Names the atlas entries `factory compile 067` created, so each says what it covers, and marks them built.
// Idempotent: a second run prints "already applied".
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../features.json", import.meta.url);
const ENTRIES = {
  "SESS-076": {
    name: "A room carries where each member is reading",
    description:
      "Each member's place (the first panel's reading-line segment ref, public pages only, none while following) travels in room presence: settled changes only, a moved delta to every member, places in the list on join and reconnect, bad places dropped.",
    acs: ["067/AC-001", "067/AC-002", "067/AC-003", "067/AC-004", "067/AC-005", "067/AC-008"],
    status: "built",
    tests: ["packages/session/src/room.test.ts", "packages/session/src/client.test.ts", "e2e/room-places.spec.ts"],
  },
  "SESS-077": {
    name: "The presence list shows each place and goes there once",
    description:
      "Under each other person in a room's presence list: their place as a link that takes the reader there once without following (a follower is then on their own), or whom they follow.",
    acs: ["067/AC-006", "067/AC-007"],
    status: "built",
    tests: [
      "app/src/features/presence/PresenceList.test.tsx",
      "app/src/features/session/room-window.test.tsx",
      "e2e/room-places.spec.ts",
    ],
  },
};

const atlas = JSON.parse(readFileSync(FILE, "utf8"));
const list = Array.isArray(atlas) ? atlas : atlas.features;
let changed = 0;
for (const [id, want] of Object.entries(ENTRIES)) {
  const entry = list.find((f) => f.id === id);
  if (!entry) throw new Error(`${id} is not in the atlas; run npm run factory -- compile 067 first`);
  for (const [k, v] of Object.entries(want)) {
    if (JSON.stringify(entry[k]) !== JSON.stringify(v)) {
      entry[k] = v;
      changed++;
      console.log(`${id}.${k} updated`);
    }
  }
}
if (changed) writeFileSync(FILE, `${JSON.stringify(atlas, null, 2)}\n`);
else console.log("already applied");
