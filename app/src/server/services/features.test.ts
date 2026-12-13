// Spec 073: the server's feature switches come from one environment variable, SOCIAL_FEATURES_OFF; everything is on unless it
// is named there. The acceptance tags are on the route's test (api.features.int.test.ts); these pin the parsing. Names are matched without regard to spaces or case, and a name the server does not know is ignored.
// @feature FEED-081 Replies come back to feed post cards, behind an on/off switch
import { describe, expect, it } from "vitest";
import { featureSwitches } from "./features";

describe("feature switches (spec 073)", () => {
  it("turns every switch on when nothing is configured", () => {
    expect(featureSwitches(undefined)).toEqual({ feedReplies: true });
    expect(featureSwitches("")).toEqual({ feedReplies: true });
    expect(featureSwitches(" , ")).toEqual({ feedReplies: true });
  });

  it("turns feed replies off when the variable names them, ignoring spaces and case", () => {
    expect(featureSwitches("feed-replies")).toEqual({ feedReplies: false });
    expect(featureSwitches(" Feed-Replies ")).toEqual({ feedReplies: false });
  });

  it("ignores names it does not know", () => {
    expect(featureSwitches("no-such-switch")).toEqual({ feedReplies: true });
    expect(featureSwitches("no-such-switch,feed-replies")).toEqual({ feedReplies: false });
  });
});
