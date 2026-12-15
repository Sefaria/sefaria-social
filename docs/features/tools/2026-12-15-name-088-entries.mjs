// Names the atlas entries `factory compile 088` created, so each says what it covers. They stay planned.
// Idempotent: a second run prints "already applied".
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../features.json", import.meta.url);
const ENTRIES = {
  "OPS-097": {
    name: "Codex reviews a task before its pull request is opened",
    description:
      "After /verify passes, the building agent has the local Codex CLI review the change against the base, with REVIEW.md from the base and no file writes. The evidence goes in the pull request body; a blocking, stale or not-run review makes the pull request a draft.",
    acs: ["088/AC-001", "088/AC-002", "088/AC-003", "088/AC-004", "088/AC-005", "088/AC-006", "088/AC-007", "088/AC-008"],
    tests: ["factory/test/acceptance-088.test.mjs"],
  },
  "OPS-098": {
    name: "Weekly retro narrative written by a scheduled session",
    description:
      "A scheduled Claude session finds the week whose published retro has no narrative, writes the Narrative and Action items sections under the retro skill, and publishes it; a change to any generated section is refused.",
    acs: ["088/AC-009", "088/AC-010", "088/AC-011"],
  },
};

const atlas = JSON.parse(readFileSync(FILE, "utf8"));
const list = Array.isArray(atlas) ? atlas : atlas.features;
let changed = 0;
for (const [id, want] of Object.entries(ENTRIES)) {
  const entry = list.find((f) => f.id === id);
  if (!entry) throw new Error(`${id} is not in the atlas; run npm run factory -- compile 088 --draft first`);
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
