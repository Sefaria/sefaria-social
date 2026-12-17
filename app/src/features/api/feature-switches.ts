// The server's feature switches (spec 073), read once per API and shared by every component that asks. Until the answer
// arrives a switch is unknown (undefined), so a switched-off feature never flashes on screen; when the read fails, or the API
// cannot read switches at all, every switch is on (the default).
import { useEffect, useSyncExternalStore } from "react";
import type { FeatureSwitches, SocialApi } from "./social-api";
import { useSocialApi } from "./social-api";

const ALL_ON: FeatureSwitches = { feedReplies: true };

export type KnownSwitches = { [K in keyof FeatureSwitches]: FeatureSwitches[K] | undefined };
const UNKNOWN: KnownSwitches = { feedReplies: undefined };

interface Entry {
  value: FeatureSwitches | null;
  started: boolean;
  listeners: Set<() => void>;
}

const cache = new WeakMap<SocialApi, Entry>();

function entryOf(api: SocialApi): Entry {
  let e = cache.get(api);
  if (!e) {
    e = { value: null, started: false, listeners: new Set() };
    cache.set(api, e);
  }
  return e;
}

function start(api: SocialApi, e: Entry): void {
  if (e.started) return;
  e.started = true;
  const settle = (value: FeatureSwitches) => {
    e.value = value;
    e.listeners.forEach((l) => l());
  };
  if (!api.features) {
    settle(ALL_ON);
    return;
  }
  api.features().then(settle, () => settle(ALL_ON));
}

const noop = () => () => undefined;

/** The switches: each true or false once known, undefined while the first read is in flight; all on with no API. */
export function useFeatureSwitches(): KnownSwitches {
  const api = useSocialApi();
  const entry = api ? entryOf(api) : null;
  useEffect(() => {
    if (api && entry) start(api, entry);
  }, [api, entry]);
  return useSyncExternalStore(
    entry
      ? (cb) => {
          entry.listeners.add(cb);
          return () => entry.listeners.delete(cb);
        }
      : noop,
    () => (entry ? (entry.value ?? UNKNOWN) : ALL_ON),
    () => UNKNOWN,
  );
}
