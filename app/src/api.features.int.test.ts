// Acceptance tests for spec 073, L2 through the served route tree: GET /api/v1/features answers without credentials with the
// current switches, the same answer for everyone, briefly cacheable.
// @feature FEED-081 Replies come back to feed post cards, behind an on/off switch
import { afterEach, describe, expect, it } from "vitest";
import { getRouter } from "~/router";

function served(method: string, path: string): unknown {
  const [, , route] = getRouter().getMatchedRoutes(path);
  const handlers = (route as { options?: { server?: { handlers?: Record<string, unknown> } } } | undefined)?.options?.server
    ?.handlers;
  return handlers?.[method];
}

async function load(off: string | undefined) {
  if (off === undefined) delete process.env.SOCIAL_FEATURES_OFF;
  else process.env.SOCIAL_FEATURES_OFF = off;
  (await import("./server/config")).resetConfig();
  return (await import("../../test/integration/harness")).harness(getRouter());
}

afterEach(async () => {
  delete process.env.SOCIAL_FEATURES_OFF;
  (await import("./server/config")).resetConfig();
});

describe("spec 073: the feature switches endpoint", () => {
  // @ac 073/AC-002
  // @ac 073/AC-004
  it("answers signed-out callers with every switch on when nothing is configured", async () => {
    expect(served("GET", "/api/v1/features"), "GET /api/v1/features is served").toBeTypeOf("function");
    const h = await load(undefined);
    const res = await h.call("GET", "/api/v1/features");
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ feedReplies: true });
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
  });

  // @ac 073/AC-003
  // @ac 073/AC-004
  it("reports feed replies off when SOCIAL_FEATURES_OFF names them, ignoring unknown names", async () => {
    expect(served("GET", "/api/v1/features"), "GET /api/v1/features is served").toBeTypeOf("function");
    const h = await load("no-such-switch, Feed-Replies");
    const res = await h.call("GET", "/api/v1/features");
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ feedReplies: false });
  });
});
