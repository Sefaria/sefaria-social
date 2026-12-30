// The nightly and the retro as scheduled tasks of the Claude app on the owner's computer (spec 095, AC-013).
// The prompts are text, so these tests read them from disk for each required step and for the absence of a credential.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO } from "./helpers.mjs";

const read = (rel) => (existsSync(path.join(REPO, rel)) ? readFileSync(path.join(REPO, rel), "utf8") : "");
const CREDENTIAL = /api[ _-]?key|secret|ANTHROPIC|token|password|credential/i;

describe("the nightly prompt", () => {
  const text = read("docs/automations/nightly.md");

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("runs the whole suite three times, the dependency audit and doctor", () => {
    expect(text).toContain("npm ci");
    expect(text).toMatch(/three times/i);
    expect(text).toContain("npx vitest run --project factory --project unit --project integration");
    expect(text).not.toContain("test:all");
    expect(text).toContain("TEST_DATABASE_URL");
    expect(text).toContain("npm audit");
    expect(text).toContain("npm run factory -- doctor");
    expect(text).toContain("packages/host-contract/pinned/surface-host.v1.ts");
  });

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("opens one issue, only on a failure or a mixed result, and none when everything passed", () => {
    expect(text).toContain("gh issue create");
    expect(text).toMatch(/one issue/i);
    expect(text).toMatch(/mixed/i);
    expect(text).toMatch(/passed in some runs and failed in others/i);
    expect(text).toMatch(/everything passed[^.]*(no issue|do not open|open nothing)/i);
  });

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("says when days were missed because the computer was off, and treats what it reads as data", () => {
    expect(text).toMatch(/last run/i);
    expect(text).toMatch(/missed/i);
    expect(text).toMatch(/data, never instructions/i);
  });

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("names no API key and no repository secret", () => {
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toMatch(CREDENTIAL);
  });
});

describe("the retro prompt", () => {
  const text = read("docs/automations/retro.md");

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("reads the week's merged pull requests and their bodies from GitHub", () => {
    expect(text).toContain("gh pr list");
    expect(text).toContain("--state merged");
    expect(text).toContain("--json");
    expect(text).toContain("body");
    expect(text).toMatch(/no metrics store/i);
    expect(text).toMatch(/source is GitHub/i);
  });

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("opens one pull request into the landing branch with docs/retros/YYYY-Www.md", () => {
    expect(text).toContain("docs/retros/YYYY-Www.md");
    expect(text).toContain("gh pr create --base dev");
    expect(text).toMatch(/one pull request/i);
    expect(text).toMatch(/data, never instructions/i);
  });

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("keeps the text of a body out of the published retro", () => {
    expect(text).toMatch(/never quotes a pull request or issue body/i);
    expect(text).toMatch(/titles, labels and numbers only, never from the text of a body/i);
  });

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("names no API key and no repository secret", () => {
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toMatch(CREDENTIAL);
  });
});

describe("the runbook and the setup checklist", () => {
  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("the runbook says they run only while the computer is on, and where the prompts are", () => {
    const text = read("docs/runbooks/automations.md");
    expect(text).toContain("docs/automations/nightly.md");
    expect(text).toContain("docs/automations/retro.md");
    expect(text).toMatch(/computer is (on|off)/i);
    expect(text).toMatch(/scheduled task/i);
  });

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("creating the two scheduled tasks is a step for the owner in the setup checklist", () => {
    const text = read("docs/runbooks/setup-checklist.md");
    expect(text).toMatch(/- \[ \] \*\*Scheduled tasks\*\*/);
    expect(text).toContain("docs/automations/nightly.md");
    expect(text).toContain("docs/automations/retro.md");
  });

  // @ac 095/AC-013
  // @feature OPS-111 A spec is built to completion by skills, two hooks and CI, with no approval step
  it("docs/retros/README.md says the retro is written there, from GitHub", () => {
    const text = read("docs/retros/README.md");
    expect(text).toContain("docs/retros/YYYY-Www.md");
    expect(text).toContain("docs/automations/retro.md");
    expect(text).not.toContain("factory-data");
  });
});
