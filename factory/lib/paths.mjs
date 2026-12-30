// The one list of path classes the factory uses: doctor's CODEOWNERS check, `risk-files`, the atlas, prove-red and
// promotion all import from here. Plan section 5.6 (protected paths) minus `specs/**`, which is open to agents.
import { matchAny } from "./glob.mjs";

/** CODEOWNERS names a human owner for each of these. */
export const PROTECTED = [
  ".github/**",
  ".claude/**",
  "factory/**",
  "CLAUDE.md",
  "REVIEW.md",
  "app/src/server/auth/**",
  "app/src/server/webhooks/**",
  "app/src/server/db/migrations/**",
  "packages/host-contract/pinned/**",
  "packages/relay/wrangler.toml",
];

/** `risk-files` lists every change under these: a reviewer rules on each (spec 095). A subset of PROTECTED, which stays as it is. */
export const GUARDED = [
  "app/src/server/auth/**",
  "app/src/server/webhooks/**",
  "app/src/server/db/migrations/**",
  "packages/host-contract/pinned/**",
  "packages/relay/wrangler.toml",
];

/** Spec assets. Open to agents. */
export const SPECS = ["specs/**"];

/** Where `@feature` and `@ac` tags are looked for. */
export const TEST_GLOBS = [
  "app/**/*.test.{ts,tsx,mjs,js}",
  "packages/**/*.test.{ts,tsx,mjs,js}",
  "harness/**/*.test.{ts,tsx,mjs,js}",
  "e2e/**/*.{spec,test}.{ts,tsx,mjs,js}",
  "test/**/*.test.{ts,tsx,mjs,js}",
  "factory/test/**/*.test.mjs", // the factory's own features (OPS-*) are tested here
];

export const isTestFile = (file) => matchAny(TEST_GLOBS, file);
