// Social settings' Calendar tab (spec 077 AC-004, AC-007): a private calendar feed of the viewer's scheduled rooms. Turning it
// on (or asking for a new address) shows the address once, to copy into a calendar app; the server keeps only its hash, so it
// cannot be shown again. Turning it off makes the address answer 404 at once.
import { useEffect, useId, useRef, useState } from "react";
import { useSocialApi } from "~/features/api/social-api";
import { useInterfaceLang } from "~/features/host/host-context";
import { useStrings } from "~/features/shell/use-strings";
import kit from "~/ui/kit.module.css";
import styles from "./settings.module.css";

type Feed = { enabled: boolean; createdAt: string | null };
type Google = { connected: boolean; connectedAt: string | null };

export function CalendarSettings() {
  return (
    <>
      <FeedSection />
      <GoogleSection />
    </>
  );
}

function FeedSection() {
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
        {t.calendarFeedTitle}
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

/**
 * Spec 077 AC-005: connect Google Calendar, shown only when the server offers it. Connecting fetches Google's consent address
 * (its signed state lasts 10 minutes) and offers it as a link that opens in a new tab; when the person comes back to this tab,
 * the state is read again.
 */
function GoogleSection() {
  const t = useStrings();
  const lang = useInterfaceLang();
  const api = useSocialApi();
  const [google, setGoogle] = useState<Google | null>(null);
  const [consent, setConsent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const continueRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (!api?.googleCalendar) return;
    let live = true;
    const read = () =>
      api.googleCalendar!().then(
        (g) => {
          if (!live) return;
          setGoogle(g);
          if (g?.connected) setConsent(null);
        },
        () => undefined,
      );
    void read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [api]);

  useEffect(() => {
    if (consent) continueRef.current?.focus();
  }, [consent]);

  if (!google || !api?.connectGoogleCalendar || !api.disconnectGoogleCalendar) return null;

  const connect = async () => {
    setBusy(true);
    setFailed(false);
    try {
      setConsent(await api.connectGoogleCalendar!());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.disconnectGoogleCalendar!();
      setGoogle({ connected: false, connectedAt: null });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const since =
    google.connectedAt &&
    new Intl.DateTimeFormat(lang === "hebrew" ? "he" : "en", { dateStyle: "medium" }).format(new Date(google.connectedAt));

  return (
    <section
      className={styles.section}
      aria-labelledby="social-google-calendar"
      data-google-calendar={google.connected ? "connected" : "off"}
    >
      <h2 id="social-google-calendar" className={styles.sectionTitle}>
        {t.googleTitle}
      </h2>
      <p className={kit.hint}>{t.googleHint}</p>
      {google.connected && since && <p>{t.googleConnected(since)}</p>}
      <div className={styles.actions}>
        {google.connected ? (
          <button
            type="button"
            className={`${kit.button} ${kit.ghost} ${kit.small}`}
            disabled={busy}
            onClick={() => void disconnect()}
            data-action="disconnect-google-calendar"
          >
            {t.googleDisconnect}
          </button>
        ) : consent ? (
          <a
            ref={continueRef}
            className={`${kit.button} ${kit.primary} ${kit.small}`}
            href={consent}
            target="_blank"
            rel="noopener noreferrer"
            data-action="continue-to-google"
          >
            {t.googleContinue}
          </a>
        ) : (
          <button
            type="button"
            className={`${kit.button} ${kit.secondary} ${kit.small}`}
            disabled={busy}
            onClick={() => void connect()}
            data-action="connect-google-calendar"
          >
            {t.googleConnect}
          </button>
        )}
      </div>
      {failed && (
        <p role="alert" className={styles.error}>
          {t.googleFailed}
        </p>
      )}
    </section>
  );
}
