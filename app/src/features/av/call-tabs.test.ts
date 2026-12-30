// Spec 115 AC-005, two tabs of one person asking about the same call: whoever's question has the lower id goes in.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCallTabs, type CallTabs } from "./call-tabs";

const ROOM = "6f1c2d3e-4b5a-4c6d-8e7f-001122334455";
const LOW = "00000000-0000-4000-8000-000000000001";
const HIGH = "00000000-0000-4000-8000-000000000002";

const open: CallTabs[] = [];
const tab = (viewer = "4242") => {
  const t = createCallTabs(
    () => viewer,
    () => false,
  );
  open.push(t);
  return t;
};
type Id = ReturnType<typeof crypto.randomUUID>;
const idsAre = (first: Id, second: Id) => vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(first).mockReturnValueOnce(second);
afterEach(() => {
  while (open.length) open.pop()!.dispose();
  vi.restoreAllMocks();
});

describe("two tabs asking at the same time", () => {
  it.each([
    ["the first asked with the lower id", LOW, HIGH, [false, true]],
    ["the second asked with the lower id", HIGH, LOW, [true, false]],
  ] as const)("one is told the person is elsewhere: %s", async (_name, first, second, expected) => {
    idsAre(first, second);
    const [a, b] = [tab(), tab()];
    expect(await Promise.all([a.elsewhere(ROOM), b.elsewhere(ROOM)])).toEqual(expected);
  });

  it("gives way to a lower id even when the other tab was not there yet to hear the first question", async () => {
    idsAre(HIGH, LOW);
    const a = tab().elsewhere(ROOM);
    const b = tab().elsewhere(ROOM);
    expect(await Promise.all([a, b])).toEqual([true, false]);
  });

  it("answers no once this tab has stopped listening", async () => {
    const t = tab();
    t.dispose();
    await expect(t.elsewhere(ROOM)).resolves.toBe(false);
  });

  it("does not hold for another person, or another room", async () => {
    const answers = await Promise.all([
      tab().elsewhere(ROOM),
      tab("7777").elsewhere(ROOM),
      tab().elsewhere("6f1c2d3e-4b5a-4c6d-8e7f-001122334466"),
    ]);
    expect(answers).toEqual([false, false, false]);
  });
});
