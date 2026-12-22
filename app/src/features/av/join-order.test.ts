import { describe, expect, it } from "vitest";
import type * as JoinOrder from "./join-order";

const mods = import.meta.glob<typeof JoinOrder>("./join-order.ts");
// On a base without the module the engine keeps the order it learned of people in, so the assertions below fail on their
// values, not on a missing import.
const load = async (): Promise<typeof JoinOrder> => {
  const loader = mods["./join-order.ts"];
  return loader ? loader() : { joinOrder: <T>(xs: readonly T[]) => [...xs] };
};

const at = (identity: string, ms?: number) => ({ identity, joinedAt: ms === undefined ? undefined : new Date(ms) });
const ids = (xs: { identity: string }[]) => xs.map((x) => x.identity);

describe("joinOrder", () => {
  // @ac 105/AC-007
  // @feature SESS-085 Faces in the call window stay in place when someone starts speaking
  it("gives one order whatever order the others were learned in: by joinedAt, then identity", async () => {
    const { joinOrder } = await load();
    const dana = at("u:1", 1000);
    const avi = at("u:2", 2000);
    const ruth = at("u:3", 2000);
    const eli = at("u:4", 3000);
    const one = joinOrder([eli, ruth, dana, avi]);
    const two = joinOrder([avi, eli, dana, ruth]);
    expect(ids(one)).toEqual(["u:1", "u:2", "u:3", "u:4"]);
    expect(ids(two)).toEqual(ids(one));
  });

  // @ac 105/AC-004
  // @feature SESS-085 Faces in the call window stay in place when someone starts speaking
  it("sorts a rejoin, which has a later joinedAt, last", async () => {
    const { joinOrder } = await load();
    const out = joinOrder([at("u:1", 9000), at("u:2", 2000), at("u:3", 3000)]);
    expect(ids(out)).toEqual(["u:2", "u:3", "u:1"]);
  });

  // @ac 105/AC-003
  // @feature SESS-085 Faces in the call window stay in place when someone starts speaking
  it("puts someone with no joinedAt yet after everyone who has one, by identity, and does not change its input", async () => {
    const { joinOrder } = await load();
    const input = [at("u:9"), at("u:5"), at("u:2", 5000), at("u:1", 100)];
    const copy = [...input];
    expect(ids(joinOrder(input))).toEqual(["u:1", "u:2", "u:5", "u:9"]);
    expect(input).toEqual(copy);
  });
});
