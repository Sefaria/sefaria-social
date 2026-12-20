// The weekly retro's computed half (plan 5.9), run on fixture metrics. Tagged @guard retro/<rule>.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, cli } from "./helpers.mjs";
import {
  actionItems,
  buildRetro,
  isoWeek,
  narrativeEmpty,
  pendingWeek,
  promotionCandidates,
  publishChange,
  publishProblems,
  sections,
} from "../retro.mjs";

const FIX = path.join(REPO, "factory/test/fixtures");
const build = (o = {}) =>
  buildRetro({ metricsDir: path.join(FIX, "metrics"), retrosDir: path.join(FIX, "retros"), root: REPO, week: "2026-W48", ...o });

describe("retro", () => {
  it("computes ISO weeks", () => {
    expect([
      isoWeek(new Date("2026-11-23T00:00:00Z")),
      isoWeek(new Date("2026-11-22T23:59:00Z")),
      isoWeek(new Date("2027-01-01T00:00:00Z")),
    ]).toEqual(["2026-W48", "2026-W47", "2026-W53"]);
  });

  it("computes the week's numbers, the change against last week, and recurring problems", () => {
    const r = build();
    expect(r.stats.runs).toBe(22);
    expect(r.md).toContain("- CI job runs this week: 22 (+9 vs 2026-W47)");
    expect(r.md).toContain("| ci / static | 4 | 25% | 0 | 29 s |");
    expect(r.md).toContain("- Agent QA: 8 pass, 1 failed-then-recovered, 4 cannot-reach; planner gaps: 1");
    expect(r.md).toContain("- ci / spec-gate: failed in 2 weeks (2026-W47, 2026-W48)");
  });

  // @guard retro/action-items
  it("reports every past action item as done, not done or dropped", () => {
    expect(
      actionItems("## Narrative\n- [ ] not an item\n## Action items\n- [x] a\n- [ ] b\n- [~] c\n## Other\n- [ ] d\n"),
    ).toEqual([
      { done: true, dropped: false, text: "a" },
      { done: false, dropped: false, text: "b" },
      { done: false, dropped: true, text: "c" },
    ]);
    expect(build().md).toContain("- NOT DONE (2026-W47): Find why spec-gate failed on Wednesday (unassigned)");
  });

  // @guard retro/metrics-valid
  it("lists invalid metrics lines in the retro and exits 1, instead of dropping them", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "retro-"));
    writeFileSync(path.join(dir, "2026-11.jsonl"), '{"v":1,"job":"x"}\n');
    const r = cli(REPO, ["retro", "--metrics", dir, "--week", "2026-W48", "--out", path.join(dir, "r.md")]);
    expect(r.code).toBe(1);
    expect(readFileSync(path.join(dir, "r.md"), "utf8")).toContain("## Invalid metrics lines");
  });

  it("proposes QA promotion only after 20 consecutive runs with no false failure", () => {
    const runs = (n, falseAt = -1) =>
      Array.from({ length: n }, (_, i) => ({
        job: "qa",
        at: `2026-11-${String(1 + i).padStart(2, "0")}T00:00:00Z`,
        extra: { surface: "feed", false_failure: String(i === falseAt) },
      }));
    expect(promotionCandidates(runs(20))).toEqual([{ surface: "feed", streak: 20 }]);
    expect(promotionCandidates(runs(20, 5))).toEqual([]);
  });

  it("the committed fixture retro in docs/retros/ is exactly what the script produces (and says it is a fixture)", () => {
    const committed = readFileSync(path.join(REPO, "docs/retros/2026-W48.md"), "utf8");
    expect(committed).toBe(build({ fixture: true, root: null }).md);
    expect(committed).toContain("**FIXTURE RUN.**");
  });
});

describe("retro pending and publish (spec 088)", () => {
  const RETROS = path.join(FIX, "retros");
  const fixture = (week) => readFileSync(path.join(RETROS, `${week}.md`), "utf8");
  const NUMBERS = fixture("2026-W50");
  const finish = (text) =>
    text
      .replace(/_Written by the retro agent[^\n]*_/, "Quiet week.\n\nOpened one issue.")
      .replace(/_The retro agent lists[^\n]*_/, "- [ ] Look at the skipped lanes (unassigned)");
  const FINISHED = finish(NUMBERS);

  it("splits a retro into its heading and sections, in order", () => {
    expect(sections(NUMBERS).map((s) => s.name)).toEqual([
      "",
      "Numbers",
      "Past action items",
      "Recurring problems",
      "QA promotion candidates",
      "Narrative",
      "Action items",
    ]);
    expect(sections(NUMBERS)[1].body).toBe("- CI job runs this week: 12\n- Agent lanes skipped for missing credentials: 3");
  });

  // @guard retro/pending
  it("calls a narrative empty only when it holds nothing but the placeholder or blank lines", () => {
    expect([
      narrativeEmpty(NUMBERS),
      narrativeEmpty(NUMBERS.replace(/_Written by the retro agent[^\n]*_/, "")),
      narrativeEmpty(FINISHED),
      narrativeEmpty(fixture("2026-W49")),
      narrativeEmpty("# Retro 2026-W01\n\n## Numbers\n\n- none\n"),
      narrativeEmpty(NUMBERS.replace(/_Written by the retro agent[^\n]*_/, "_CI was quiet this week._")),
    ]).toEqual([true, true, false, false, true, false]);
  });

  // @guard retro/pending
  it("names the oldest week with an empty narrative, from a folder of retros, and none when all are written", () => {
    const r = cli(REPO, ["retro", "pending", "--retros", RETROS]);
    expect(r.out).toContain("retro: PENDING 2026-W50");
    expect(r.code).toBe(0);
    const week = (w, text) => ({ week: w, text });
    expect(pendingWeek([week("2026-W50", NUMBERS), week("2026-W02", NUMBERS), week("2026-W49", FINISHED)]).pending).toBe(
      "2026-W02",
    );
    expect(pendingWeek([week("2026-W50", FINISHED)])).toMatchObject({ pending: null, count: 1 });
    expect(pendingWeek([])).toMatchObject({ pending: null, count: 0 });
  });

  it("writes the pending week's numbers and the retros before it when asked", () => {
    const out = mkdtempSync(path.join(tmpdir(), "retro-out-"));
    const r = cli(REPO, ["retro", "pending", "--retros", RETROS, "--out", out]);
    expect(r.code).toBe(0);
    expect(readFileSync(path.join(out, "2026-W50.md"), "utf8")).toBe(NUMBERS);
    expect(readFileSync(path.join(out, "past/2026-W49.md"), "utf8")).toBe(fixture("2026-W49"));
  });

  it("says how to fetch the data branch when the ref is not there", () => {
    const r = cli(REPO, ["retro", "pending", "--ref", "refs/no/such-ref"]);
    expect(r.out).toContain("refs/no/such-ref is not a ref in this repository");
    expect(r.out).toContain("git fetch origin factory-data");
    expect(r.code).toBe(1);
  });

  it("accepts a finished retro that differs only in the two written sections", () => {
    expect(publishProblems(NUMBERS, FINISHED)).toEqual([]);
    expect(publishProblems(NUMBERS, FINISHED.replace(/\n/g, "\r\n"))).toEqual([]);
  });

  // @guard retro/numbers-unchanged
  it.each([
    [
      "a changed figure",
      FINISHED.replace("this week: 12", "this week: 21"),
      'section "Numbers" differs from the published numbers',
    ],
    ["a changed heading", FINISHED.replace("FIXTURE:", "Note:"), "the heading above the first section differs"],
    ["a removed section", FINISHED.replace(/## Recurring problems\n\n[^\n]*\n\n/, ""), 'section "Recurring problems" is missing'],
    ["an added section", `${FINISHED}\n## Extra numbers\n\n- 1\n`, 'section "Extra numbers" is not in the published numbers'],
    ["a second Numbers section", `${FINISHED}\n## Numbers\n\n- 1\n`, 'section "Numbers" appears 2 times'],
    [
      "sections in another order",
      FINISHED.replace(/(## Narrative\n[\s\S]*?)(## Action items\n[\s\S]*)$/, (_m, n, a) => `${a}\n${n}`),
      "the sections are in a different order",
    ],
    [
      "an empty narrative",
      NUMBERS.replace(/_The retro agent lists[^\n]*_/, "- [ ] x (unassigned)"),
      'section "Narrative" is empty',
    ],
  ])("refuses a finished retro with %s", (_name, finished, problem) => {
    expect(publishProblems(NUMBERS, finished).join("\n")).toContain(problem);
  });

  // @guard retro/numbers-unchanged
  it("publish refuses through the CLI with exit 1, names the section, and a dry run pushes nothing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "retro-publish-"));
    const file = path.join(dir, "2026-W50.md");
    const numbers = path.join(RETROS, "2026-W50.md");
    writeFileSync(file, FINISHED.replace("skipped for missing credentials: 3", "skipped for missing credentials: 0"));
    const bad = cli(REPO, ["retro", "publish", file, "--numbers", numbers, "--dry-run"]);
    expect(bad.out).toContain('retro: REFUSED\n  x section "Numbers" differs from the published numbers');
    expect(bad.code).toBe(1);
    writeFileSync(file, FINISHED);
    const ok = cli(REPO, ["retro", "publish", file, "--numbers", numbers, "--dry-run"]);
    expect(ok.out).toContain("retro: WOULD PUBLISH retros/2026-W50.md (dry run; nothing was pushed)");
    expect(ok.code).toBe(0);
  });

  // @guard retro/numbers-unchanged
  it("compares again with the branch's file at the moment of the commit, so numbers that changed meanwhile are not overwritten", () => {
    const checkout = (text) => {
      const wt = mkdtempSync(path.join(tmpdir(), "retro-wt-"));
      mkdirSync(path.join(wt, "retros"));
      writeFileSync(path.join(wt, "retros/2026-W50.md"), text);
      return wt;
    };
    const change = publishChange("retros/2026-W50.md", FINISHED);
    const moved = checkout(NUMBERS.replace("this week: 12", "this week: 13"));
    expect(() => change(moved)).toThrow('refused: section "Numbers" differs from the published numbers');
    expect(readFileSync(path.join(moved, "retros/2026-W50.md"), "utf8")).toContain("this week: 13");
    expect(() => change(mkdtempSync(path.join(tmpdir(), "retro-wt-")))).toThrow("refused: factory-data no longer has");
    const same = checkout(NUMBERS);
    expect(change(same)).toEqual(["retros/2026-W50.md"]);
    expect(readFileSync(path.join(same, "retros/2026-W50.md"), "utf8")).toBe(FINISHED);
  });

  // @guard retro/numbers-unchanged
  it("refuses to replace a retro whose narrative is already written, at the check and again at commit time", () => {
    const other = FINISHED.replace("Quiet week.", "Another writer's week.");
    expect(publishProblems(FINISHED, other)).toEqual([
      'section "Narrative" is already written in the published retro; a finished retro is never replaced',
    ]);
    const wt = mkdtempSync(path.join(tmpdir(), "retro-wt-"));
    mkdirSync(path.join(wt, "retros"));
    writeFileSync(path.join(wt, "retros/2026-W50.md"), FINISHED);
    expect(() => publishChange("retros/2026-W50.md", other)(wt)).toThrow('refused: section "Narrative" is already written');
    expect(readFileSync(path.join(wt, "retros/2026-W50.md"), "utf8")).toBe(FINISHED);
  });

  it("publish refuses a file whose name is not a week, or whose first line names another week", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "retro-publish-"));
    writeFileSync(path.join(dir, "notes.md"), FINISHED);
    expect(cli(REPO, ["retro", "publish", path.join(dir, "notes.md"), "--dry-run"]).code).toBe(2);
    writeFileSync(path.join(dir, "2026-W51.md"), FINISHED);
    const r = cli(REPO, [
      "retro",
      "publish",
      path.join(dir, "2026-W51.md"),
      "--numbers",
      path.join(RETROS, "2026-W50.md"),
      "--dry-run",
    ]);
    expect(r.out).toContain('the file\'s first line is not "# Retro 2026-W51"');
    expect(r.code).toBe(1);
  });
});
