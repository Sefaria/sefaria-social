import { useEffect, useRef, useState, type RefObject } from "react";
import type { Strings } from "~/features/shell/strings";
import { useStrings } from "~/features/shell/use-strings";
import kit from "~/ui/kit.module.css";
import type { RecordingController, RecordingView } from "./recording-controller";
import { useNoticePlace, useRecordingController, useRecordingView, useSeconds } from "./use-recording";
import { rememberLanguage, rememberedLanguage, TRANSCRIPT_LANGUAGES, type TranscriptLanguage } from "./recording-api";
import styles from "./recording.module.css";

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  return h > 0 ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
};

/** No recording runs: Record is offered. */
const isFree = (view: RecordingView) => view.kind === "idle" || view.kind === "stopped" || view.kind === "failed";

/**
 * Another room is being recorded: one recording at a time, so there is nothing to offer here. While that recording is only being
 * saved, which can take minutes (spec 108), the control stays and says so: a recording asked for meanwhile does not start.
 */
const elsewhere = (view: RecordingView, roomId: string) =>
  (view.kind === "starting" || view.kind === "recording") && view.roomId !== roomId;

/** A time of day as this browser's locale writes it: 18:40, or 06:40 PM. */
const timeOfDay = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(ms);

/** What a recording has to say (spec 108 AC-002, AC-005 – AC-008). */
export interface Saying {
  /** Uploads are being retried. */
  reconnecting: boolean;
  /** About how long is left before a limit. */
  warning: (RecordingView & { kind: "recording" })["warning"];
  /** Why the recording stopped, or did not start. */
  ended: (RecordingView & { kind: "stopped" | "failed" }) | null;
}

/**
 * What the recording has to say in this room's control, or outside every room (`roomId` null). One that ended by itself says so in
 * whichever room its leader is by now, as starting another there clears it; one that did not start says so in its own room only.
 */
export function saying(view: RecordingView, roomId: string | null): Saying {
  return {
    reconnecting: (view.kind === "recording" || view.kind === "stopping") && !!view.reconnecting,
    warning: view.kind === "recording" ? view.warning : undefined,
    ended: view.kind === "stopped" || (view.kind === "failed" && ("savedUntil" in view || view.roomId === roomId)) ? view : null,
  };
}

/** The notices in a room's Record control, or where that control would be: a place where the recording says what it has to say. */
function RoomNotices({
  controller,
  view,
  roomId,
  record,
}: {
  controller: RecordingController;
  view: RecordingView;
  roomId: string;
  record?: RefObject<HTMLButtonElement | null>;
}) {
  const announces = useNoticePlace(controller);
  const announce = announces ? { reconnecting: true, warning: true } : null;
  return <RecordingNotices controller={controller} says={saying(view, roomId)} announce={announce} record={record} />;
}

/**
 * That uploads are being retried and that a limit is near are announced from a polite live region that is always there, each once:
 * the region keeps the minutes as they were first said, while the line on screen counts them down. `announce` says which of the two
 * this region says; null: another place has the region. Why the recording ended is an alert in that same place only, and stays in
 * every place until it is dismissed or a new recording starts.
 *
 * `record` is the control's button, if it has one: the focus goes there when a message is dismissed.
 */
export function RecordingNotices({
  controller,
  says: { reconnecting, warning, ended },
  announce,
  record,
}: {
  controller: RecordingController;
  says: Saying;
  announce: { reconnecting: boolean; warning: boolean } | null;
  record?: RefObject<HTMLButtonElement | null>;
}) {
  const t = useStrings();
  const cameFrom = useRef<HTMLElement | null>(null);
  const minutesNow = warning && Math.max(1, warning.minutesLeft - Math.floor((controller.elapsed() - warning.at) / 60_000));
  return (
    <>
      {announce && (
        // Not atomic: what stays is not said again when the other notice comes or goes.
        <span role="status" aria-live="polite" aria-atomic="false" data-recording-announcement="" className={kit.visuallyHidden}>
          {announce.reconnecting && reconnecting && <span key="reconnecting">{t.recordingReconnecting}</span>}
          {announce.warning && warning && <span key="limit">{t.recordingLimitWarning[warning.limit](warning.minutesLeft)}</span>}
        </span>
      )}
      {reconnecting && (
        <p data-recording-reconnecting="" className={styles.notice}>
          {t.recordingReconnecting}
        </p>
      )}
      {warning && minutesNow && (
        <p data-recording-limit-warning={warning.limit} className={styles.notice}>
          {t.recordingLimitWarning[warning.limit](minutesNow)}
        </p>
      )}
      {ended && (
        <>
          <p role={announce ? "alert" : undefined} data-recording-error={ended.reason} className={styles.error}>
            {endMessage(t, ended)}
          </p>
          <button
            type="button"
            className={`${kit.button} ${kit.ghost} ${kit.small}`}
            data-action="dismiss-recording-message"
            onFocus={(e) => {
              if (e.relatedTarget instanceof HTMLElement) cameFrom.current = e.relatedTarget;
            }}
            onClick={(e) => {
              focusAfterDismiss(e.currentTarget, record?.current, cameFrom.current);
              controller.dismiss();
            }}
          >
            {t.dismissNotice}
          </button>
        </>
      )}
    </>
  );
}

/**
 * The dismissed message takes its button with it: the focus goes to Record, or without one to the window the message was in; from the
 * card, which goes too, to a window beside it, else to "The room was closed.", else back to where it was before (`cameFrom`).
 */
function focusAfterDismiss(dismiss: HTMLElement, record: HTMLButtonElement | null | undefined, cameFrom: HTMLElement | null) {
  if (record && !record.disabled) return record.focus();
  const beside = dismiss.closest("[data-recording-card]")?.parentElement;
  const around =
    dismiss.closest<HTMLElement>("section") ??
    beside?.querySelector<HTMLElement>("section") ??
    beside?.querySelector<HTMLElement>("[data-room-closed]");
  if (!around) return cameFrom?.focus(); // nothing happens when it has left the page
  around.tabIndex = -1; // focusable from here only, not by Tab
  around.focus();
}

function endMessage(t: Strings, view: RecordingView & { kind: "stopped" | "failed" }): string {
  switch (view.reason) {
    case "already-recording":
      return t.recordingAlreadyRunning;
    case "unavailable":
    case "forbidden":
    case "error":
      return t.recordingUnavailable;
    case "connection-lost": {
      const savedUntil = view.kind === "failed" ? view.savedUntil : null;
      return t.recordingConnectionLost(savedUntil === null ? null : timeOfDay(savedUntil));
    }
    default:
      return t.recordingStopped[view.reason];
  }
}

/**
 * Record and Stop recording, with the elapsed time (spec 041 AC-007). Shown to the room's owner only (the caller decides; the
 * server refuses anyone else). What happens to the recording is said here too (AC-008, spec 108).
 */
export function RecordButton({ roomId }: { roomId: string }) {
  const t = useStrings();
  const controller = useRecordingController();
  const view = useRecordingView(controller);
  const [now, setNow] = useState(() => Date.now());
  const record = useRef<HTMLButtonElement>(null);
  const running = view.kind === "recording";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!controller) return null;
  if (elsewhere(view, roomId)) return null;
  return (
    <div className={styles.record} data-recording-state={view.kind}>
      {view.kind === "recording" ? (
        <>
          <button type="button" data-action="stop-recording" onClick={() => void controller.stop()}>
            {t.stopRecording}
          </button>
          <span data-recording-elapsed="">{t.recordingElapsed(clock(now - view.since))}</span>
        </>
      ) : view.kind === "starting" || view.kind === "stopping" ? (
        <button type="button" data-action="record" disabled>
          {view.kind === "starting" ? t.startingRecording : t.stoppingRecording}
        </button>
      ) : (
        <button ref={record} type="button" data-action="record" onClick={() => void controller.start(roomId)}>
          {t.record}
        </button>
      )}
      <RoomNotices controller={controller} view={view} roomId={roomId} record={record} />
    </div>
  );
}

/**
 * What the recording has to say, without a control, where the control is gone for now (the call window while its call reconnects
 * or has ended); nothing while there is no recording to speak of.
 */
export function RecordingNotice({ roomId }: { roomId: string }) {
  const controller = useRecordingController();
  const view = useRecordingView(controller);
  useSeconds(view.kind === "recording" && !view.paused);
  if (!controller || view.kind === "idle" || elsewhere(view, roomId)) return null;
  return (
    <div className={styles.record} data-recording-notices="">
      <RoomNotices controller={controller} view={view} roomId={roomId} />
    </div>
  );
}

/**
 * The one Record control of the room window (spec 050 AC-001), for the room's owner while they lead: Record starts recording the
 * room, then the same control pauses and resumes it, any number of times; the time shown leaves the paused stretches out. The
 * recording is finished by the session's ending (Finish and save, Close room) or Stop recording in the lobby.
 *
 * While they do not lead (`leading` false: following someone, or the connection to the room is lost, when uploads fail too) only
 * what the recording has to say is shown. It stays the same component then, so its live region is there before it speaks.
 */
export function RecordToggle({ roomId, leading = true }: { roomId: string; leading?: boolean }) {
  const t = useStrings();
  const controller = useRecordingController();
  const view = useRecordingView(controller);
  const record = useRef<HTMLButtonElement>(null);
  // Spec 054 (D10): the transcript's language, chosen before recording starts; remembered for next time.
  // English first, the remembered choice after mounting: the same first render on the server and in the browser.
  const [language, setLanguage] = useState<TranscriptLanguage>("en");
  useEffect(() => setLanguage(rememberedLanguage()), []);
  useSeconds(view.kind === "recording" && !view.paused);
  if (!controller) return null;
  if (elsewhere(view, roomId)) return null;
  const busy = view.kind === "starting" || view.kind === "stopping";
  const state = view.kind === "recording" ? (view.paused ? "paused" : "recording") : view.kind;
  const press = () => {
    if (view.kind === "recording") return view.paused ? controller.resume() : controller.pause();
    if (isFree(view)) void controller.start(roomId, { transcriptLanguage: language });
  };
  const label =
    view.kind === "recording"
      ? view.paused
        ? t.resumeRecording
        : t.pauseRecording
      : view.kind === "starting"
        ? t.startingRecording
        : view.kind === "stopping"
          ? t.stoppingRecording
          : t.record;
  return (
    <div className={styles.record} data-record-toggle={leading ? state : undefined}>
      {leading && (
        <button
          ref={record}
          type="button"
          data-action="record-toggle"
          aria-pressed={view.kind === "recording" && !view.paused}
          disabled={busy}
          onClick={press}
        >
          {label}
        </button>
      )}
      {leading && view.kind === "recording" && (
        <span data-recording-elapsed="">{t.recordingElapsed(clock(controller.elapsed()))}</span>
      )}
      {leading && isFree(view) && (
        <label className={styles.language}>
          <span>{t.transcriptLanguage}</span>
          <select
            data-transcript-language=""
            value={language}
            onChange={(e) => {
              const next = e.currentTarget.value as TranscriptLanguage;
              setLanguage(next);
              rememberLanguage(next);
            }}
          >
            {TRANSCRIPT_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {t.languageNames[l]}
              </option>
            ))}
          </select>
        </label>
      )}
      <RoomNotices controller={controller} view={view} roomId={roomId} record={record} />
    </div>
  );
}
