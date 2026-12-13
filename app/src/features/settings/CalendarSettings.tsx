// Social settings' Calendar tab (spec 077 AC-004, AC-007): a private calendar feed of the viewer's scheduled rooms. Turning it
// on (or asking for a new address) shows the address once, to copy into a calendar app; the server keeps only its hash, so it
// cannot be shown again. Turning it off makes the address answer 404 at once.
import { useEffect, useId, useState } from "react";
import { useSocialApi } from "~/features/api/social-api";
import { useInterfaceLang } from "~/features/host/host-context";
import { useStrings } from "~/features/shell/use-strings";
import kit from "~/ui/kit.module.css";
import styles from "./settings.module.css";

type Feed = { enabled: boolean; createdAt: string | null };

export function CalendarSettings() {
  const t = useStrings();
  const lang = useInterfaceLang();
  const api = useSocialApi();
  const [feed, setFeed] = useState<Feed | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const addressId = useId();

  useEffect(() => {
    if (!api?.calendarFeed) return;
    let live = true;
    api.calendarFeed().then(
      (f) => live && setFeed(f),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [api]);

  if (!api?.calendarFeed || !api.newCalendarFeed || !api.deleteCalendarFeed) return null;

  const make = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const made = await api.newCalendarFeed!();
      setAddress(made.url);
      setFeed({ enabled: true, createdAt: made.createdAt });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const off = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.deleteCalendarFeed!();
      setAddress(null);
      setFeed({ enabled: false, createdAt: null });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const since =
    feed?.createdAt &&
    new Intl.DateTimeFormat(lang === "hebrew" ? "he" : "en", { dateStyle: "medium" }).format(new Date(feed.createdAt));

  return (
    <section className={styles.section} aria-labelledby="social-calendar-feed" data-calendar-feed={feed?.enabled ? "on" : "off"}>
      <h2 id="social-calendar-feed" className={styles.sectionTitle}>
        {t.calendarTitle}
      </h2>
      <p className={kit.hint}>{t.calendarFeedHint}</p>
      {feed?.enabled && since && !address && <p data-calendar-feed-since="">{t.calendarFeedSince(since)}</p>}
      {address && (
        <div className={kit.field}>
          <label className={kit.label} htmlFor={addressId}>
            {t.calendarFeedAddress}
          </label>
          <input
            id={addressId}
            className={kit.input}
            readOnly
            value={address}
            dir="ltr"
            onFocus={(e) => e.currentTarget.select()}
            data-calendar-feed-address=""
          />
          <p className={kit.hint}>{t.calendarFeedShownOnce}</p>
        </div>
      )}
      <div className={styles.actions}>
        <button
          type="button"
          className={`${kit.button} ${feed?.enabled ? kit.secondary : kit.primary} ${kit.small}`}
          disabled={busy || !feed}
          onClick={() => void make()}
          data-action="new-calendar-feed"
        >
          {feed?.enabled ? t.calendarFeedNew : t.calendarFeedOn}
        </button>
        {feed?.enabled && (
          <button
            type="button"
            className={`${kit.button} ${kit.ghost} ${kit.small}`}
            disabled={busy}
            onClick={() => void off()}
            data-action="calendar-feed-off"
          >
            {t.calendarFeedOff}
          </button>
        )}
      </div>
      {failed && (
        <p role="alert" className={styles.error}>
          {t.calendarFeedFailed}
        </p>
      )}
    </section>
  );
}
