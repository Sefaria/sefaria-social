// A room's time in its lobby (spec 077 AC-001 – AC-003, AC-007). Every member sees it in their own locale and time zone, with
// "Add to Google Calendar" (Google's own event form, filled in; no connection needed) and the room's .ics file. The owner sets,
// moves or cancels it with a date-and-time field and a length, both labelled, in the interface language.
import { useId, useState, type FormEvent } from "react";
import { googleCalendarTemplate } from "~/lib/ical";
import { useRoomsApi, type Room } from "~/features/api/rooms-api";
import { useHost, useInterfaceLang } from "~/features/host/host-context";
import { absoluteLink } from "~/features/share/share";
import { useStrings } from "~/features/shell/use-strings";
import kit from "~/ui/kit.module.css";
import styles from "./lobby.module.css";

export const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480] as const;

/** A Date as the value of an <input type="datetime-local"> in this browser's time zone. */
function localInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The next whole hour from now, a starting point for a new time. */
function nextHour(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

export function ScheduleCard({ room, onChanged }: { room: Room; onChanged: (room: Room) => void }) {
  const t = useStrings();
  const lang = useInterfaceLang();
  const host = useHost();
  const api = useRoomsApi();
  const owner = room.role === "owner";
  const schedule = room.schedule;
  const [editing, setEditing] = useState(false);
  const [when, setWhen] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const whenId = useId();
  const lengthId = useId();

  const locale = lang === "hebrew" ? "he" : "en";
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = schedule ? new Date(schedule.startsAt) : null;
  const end = schedule && start ? new Date(start.getTime() + schedule.durationMinutes * 60_000) : null;
  const cancelled = !!schedule?.cancelledAt;
  const link = absoluteLink(host, `/social/r/${room.id}`);

  const open = () => {
    setWhen(localInputValue(start && !cancelled ? start : nextHour()));
    setMinutes(schedule?.durationMinutes ?? 60);
    setFailed(false);
    setEditing(true);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const at = new Date(when); // a datetime-local value is read in this browser's time zone
    if (!api?.setSchedule || Number.isNaN(at.getTime())) return;
    setBusy(true);
    setFailed(false);
    try {
      onChanged(await api.setSchedule(room.id, at.toISOString(), minutes));
      setEditing(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!api?.cancelSchedule) return;
    setBusy(true);
    setFailed(false);
    try {
      onChanged(await api.cancelSchedule(room.id));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    const file = await api?.calendarFile?.(room.id).catch(() => null);
    if (!file) return;
    const url = URL.createObjectURL(new Blob([file], { type: "text/calendar" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${room.title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "room"}.ics`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  if (!schedule && !owner) return null;
  return (
    <section className={styles.card} aria-labelledby={`social-schedule-${room.id}`} data-schedule="">
      <h2 id={`social-schedule-${room.id}`} className={styles.cardTitle}>
        {t.scheduleTitle}
      </h2>
      {start && end ? (
        <p className={cancelled ? `${styles.when} ${styles.cancelledTime}` : styles.when} data-schedule-when={schedule!.startsAt}>
          <time dateTime={schedule!.startsAt}>
            {new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short" }).format(start)}
          </time>
          {" – "}
          <time dateTime={end.toISOString()}>{new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(end)}</time>
          {cancelled && (
            <span className={kit.badge} data-schedule-cancelled="">
              {t.scheduleCancelled}
            </span>
          )}
        </p>
      ) : (
        <p className={kit.hint}>{t.scheduleNone}</p>
      )}
      {start && <p className={kit.hint}>{t.scheduleZone(zone)}</p>}
      {start && end && !cancelled && (
        <div className={styles.actions}>
          <a
            className={`${kit.button} ${kit.secondary} ${kit.small}`}
            href={googleCalendarTemplate({ title: room.title, start, end, details: `${room.title}\n${link}` })}
            target="_blank"
            rel="noopener noreferrer"
            data-action="add-to-google-calendar"
          >
            {t.addToGoogleCalendar}
          </a>
          {api?.calendarFile && (
            <button
              type="button"
              className={`${kit.button} ${kit.secondary} ${kit.small}`}
              onClick={() => void download()}
              data-action="download-ics"
            >
              {t.downloadIcs}
            </button>
          )}
        </div>
      )}
      {owner &&
        (editing ? (
          <form className={styles.scheduleForm} onSubmit={(e) => void save(e)} data-schedule-form="">
            <label className={kit.field} htmlFor={whenId}>
              <span className={kit.label}>{t.scheduleStarts}</span>
              <input
                id={whenId}
                className={kit.input}
                type="datetime-local"
                required
                value={when}
                onChange={(e) => setWhen(e.target.value)}
                data-schedule-input=""
                autoFocus
              />
            </label>
            <label className={kit.field} htmlFor={lengthId}>
              <span className={kit.label}>{t.scheduleLength}</span>
              <select
                id={lengthId}
                className={kit.input}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
                data-schedule-length=""
              >
                {DURATIONS.map((m) => (
                  <option key={m} value={m}>
                    {t.duration(m)}
                  </option>
                ))}
              </select>
            </label>
            <div className={styles.actions}>
              <button
                type="submit"
                className={`${kit.button} ${kit.primary} ${kit.small}`}
                disabled={busy || when === ""}
                data-action="save-schedule"
              >
                {busy ? t.saving : t.save}
              </button>
              <button
                type="button"
                className={`${kit.button} ${kit.ghost} ${kit.small}`}
                disabled={busy}
                onClick={() => setEditing(false)}
                data-action="cancel-schedule-edit"
              >
                {t.cancel}
              </button>
            </div>
          </form>
        ) : (
          <div className={styles.actions}>
            <button
              type="button"
              className={`${kit.button} ${kit.secondary} ${kit.small}`}
              onClick={open}
              data-action="edit-schedule"
            >
              {start && !cancelled ? t.scheduleChange : t.scheduleSet}
            </button>
            {start && !cancelled && (
              <button
                type="button"
                className={`${kit.button} ${kit.ghost} ${kit.small} ${styles.dangerText}`}
                disabled={busy}
                onClick={() => void cancel()}
                data-action="cancel-schedule"
              >
                {t.scheduleCancel}
              </button>
            )}
          </div>
        ))}
      {failed && (
        <p role="alert" className={styles.error}>
          {t.scheduleFailed}
        </p>
      )}
    </section>
  );
}
