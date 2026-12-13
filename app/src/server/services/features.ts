// Feature switches (spec 073): one environment variable, SOCIAL_FEATURES_OFF, lists the switches turned off; everything else is
// on. Read at start with the rest of the configuration, so changing it takes a restart, not a code change or a build. The
// answer is the same for everyone and carries no user data; the surface reads it from GET /api/v1/features.
import { getConfig } from "../config";

/** The one list of switches: the name in SOCIAL_FEATURES_OFF and the field in the API's answer. */
const SWITCHES = {
  /** The reply action (icon, count, link) on post cards in lists; the post page keeps replies whatever this says. */
  "feed-replies": "feedReplies",
} as const;

export type FeatureSwitches = { [K in (typeof SWITCHES)[keyof typeof SWITCHES]]: boolean };

/** Turn the variable's value into switches: comma-separated, spaces and case ignored, unknown names ignored. */
export function featureSwitches(off: string | undefined): FeatureSwitches {
  const named = new Set(
    (off ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const out = {} as FeatureSwitches;
  for (const [name, field] of Object.entries(SWITCHES) as [keyof typeof SWITCHES, keyof FeatureSwitches][]) {
    out[field] = !named.has(name);
  }
  return out;
}

/** The switches as configured on this server. */
export const currentFeatureSwitches = (): FeatureSwitches => featureSwitches(getConfig().SOCIAL_FEATURES_OFF);
