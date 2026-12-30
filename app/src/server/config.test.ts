// The server's configuration (spec 040): Coolify substitutes an empty string for a variable that is not set on the app, so an
// empty call variable must count as unset, and the server must still start.
import { afterEach, describe, expect, it } from "vitest";
import { getConfig, resetConfig } from "./config";

const CALL_VARS = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "CALLS_ENABLED"] as const;
const saved = Object.fromEntries(CALL_VARS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of CALL_VARS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  resetConfig();
});

describe("server configuration", () => {
  // @feature OPS-095 Two-browser call journey on a local LiveKit
  it("treats an empty call variable as unset, so a deployment without calls still starts", () => {
    for (const k of CALL_VARS) process.env[k] = "";
    resetConfig();
    const c = getConfig();
    expect([c.LIVEKIT_URL, c.LIVEKIT_API_KEY, c.LIVEKIT_API_SECRET, c.CALLS_ENABLED]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  // @feature OPS-095 Two-browser call journey on a local LiveKit
  it("still refuses a malformed LiveKit URL", () => {
    process.env.LIVEKIT_URL = "https://not-a-websocket.example";
    resetConfig();
    expect(() => getConfig()).toThrow(/Invalid server configuration: LIVEKIT_URL/);
  });
});

const ASSET_VARS = ["ASSETS_SOURCE", "SEFARIA_ASSETS_GRANT_SECRET", "ASSET_CONTENT_SECRET", "VOICES_ORIGIN"] as const;
const savedAssets = Object.fromEntries(ASSET_VARS.map((k) => [k, process.env[k]]));

/** The configuration with exactly these asset settings. */
const configWith = (env: Partial<Record<(typeof ASSET_VARS)[number], string>>) => {
  for (const k of ASSET_VARS) delete process.env[k];
  Object.assign(process.env, env);
  resetConfig();
  return getConfig();
};

describe("spec 114: where assets come from", () => {
  afterEach(() => {
    for (const k of ASSET_VARS) {
      if (savedAssets[k] === undefined) delete process.env[k];
      else process.env[k] = savedAssets[k];
    }
    resetConfig();
  });

  // @ac 114/AC-007
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("reads ASSETS_SOURCE as social when it is unset, empty or social", () => {
    expect(configWith({}).ASSETS_SOURCE).toBe("social");
    expect(configWith({ ASSETS_SOURCE: "" }).ASSETS_SOURCE).toBe("social");
    expect(configWith({ ASSETS_SOURCE: "social" }).ASSETS_SOURCE).toBe("social");
  });

  // @ac 114/AC-007
  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("reads sefaria exactly, and refuses to start on any other ASSETS_SOURCE", () => {
    expect(configWith({ ASSETS_SOURCE: "sefaria" }).ASSETS_SOURCE).toBe("sefaria");
    for (const value of ["Sefaria", "sefaria ", "true", "library"])
      expect(() => configWith({ ASSETS_SOURCE: value }), value).toThrow(/^Invalid server configuration: ASSETS_SOURCE\./);
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("takes a grant secret of 32 characters or none, and never repeats a short one", () => {
    const secret = "s".repeat(32);
    expect(configWith({ SEFARIA_ASSETS_GRANT_SECRET: secret }).SEFARIA_ASSETS_GRANT_SECRET).toBe(secret);
    expect(configWith({ SEFARIA_ASSETS_GRANT_SECRET: "" }).SEFARIA_ASSETS_GRANT_SECRET).toBeUndefined();
    expect(() => configWith({ SEFARIA_ASSETS_GRANT_SECRET: "s".repeat(31) })).toThrow(
      /^Invalid server configuration: SEFARIA_ASSETS_GRANT_SECRET\. See [^ ]+ for the variables\.$/,
    );
  });

  // @feature SHIUR-017 A shiur pins assets that Sefaria stores
  it("refuses Social's own content secret as the one shared with Sefaria, which would make their grants the same", () => {
    const [one, other] = ["s".repeat(32), "t".repeat(32)];
    expect(configWith({ SEFARIA_ASSETS_GRANT_SECRET: one, ASSET_CONTENT_SECRET: other }).ASSET_CONTENT_SECRET).toBe(other);
    expect(() => configWith({ SEFARIA_ASSETS_GRANT_SECRET: one, ASSET_CONTENT_SECRET: one })).toThrow(
      /^Invalid server configuration: SEFARIA_ASSETS_GRANT_SECRET\. See [^ ]+ for the variables\.$/,
    );
  });

  // @feature API-085 Social asks Sefaria for assets, off by default, and answers without it
  it("links to Voices at its public address unless another is set", () => {
    expect(configWith({ VOICES_ORIGIN: "" }).VOICES_ORIGIN).toBe("https://voices.sefaria.org");
    expect(configWith({ VOICES_ORIGIN: "http://localhost:8000" }).VOICES_ORIGIN).toBe("http://localhost:8000");
    expect(() => configWith({ VOICES_ORIGIN: "javascript:alert(1)" })).toThrow(/: VOICES_ORIGIN\./);
  });
});
