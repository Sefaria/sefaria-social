// The enlarged screen share (spec 074): a modal <dialog> that fills the window with one participant's shared screen, the call's
// controls under it, "Back to the call", and "Full screen" where the browser allows it. It belongs to the persistent call
// (CallPanel), outside the floating window, so folding the window to the pill leaves it open; it keeps its participant's video
// received (video-visibility.ts). Escape (the dialog's cancel) or Back closes it and returns focus to the Enlarge button; in
// fullscreen the browser takes the first Escape to leave fullscreen. When the share stops, it closes and says so.
import { useCallback, useEffect, useRef, useState } from "react";
import { useInterfaceLang } from "~/features/host/host-context";
import { useStrings } from "~/features/shell/use-strings";
import type { CallController } from "./call-controller";
import { Controls } from "./Controls";
import { ShrinkIcon, EnlargeIcon } from "./icons";
import type { CallParticipant } from "./media";
import { Video } from "./Tiles";
import type { ScreenStageApi } from "./screen-stage-context";
import { setStageVisible } from "./video-visibility";
import styles from "./av.module.css";

/** The state CallPanel keeps: whose screen is enlarged, the button it came from, and the last share-ended notice. */
export function useScreenStage() {
  const [open, setOpen] = useState<{ id: string; from: HTMLElement | null } | null>(null);
  const [ended, setEnded] = useState("");
  const returnTo = useRef<HTMLElement | null>(null);
  const api = useRef<ScreenStageApi>({
    enlarge: (id, from) => {
      returnTo.current = from;
      setEnded("");
      setOpen({ id, from });
    },
  });
  const close = useCallback((notice = "") => {
    setOpen(null);
    setEnded(notice);
  }, []);
  // Once the dialog has left the page (and the rest is no longer inert), give focus back to where the viewer was.
  useEffect(() => {
    if (open || !returnTo.current) return;
    const from = returnTo.current;
    returnTo.current = null;
    if (from.isConnected) from.focus();
  }, [open]);
  return { api: api.current, open, close, ended };
}

const fullscreenEl = () => (typeof document === "undefined" ? null : document.fullscreenElement);
const canFullscreen = () => typeof document !== "undefined" && !!document.fullscreenEnabled;

export function ScreenStage({
  controller,
  participants,
  participantId,
  mic,
  camera,
  screen,
  onClose,
}: {
  controller: CallController;
  participants: CallParticipant[];
  participantId: string;
  mic: boolean;
  camera: boolean;
  screen: boolean;
  /** Close the stage; with a notice when the share ended (announced by CallPanel). */
  onClose: (notice?: string) => void;
}) {
  const t = useStrings();
  const dir = useInterfaceLang() === "hebrew" ? "rtl" : "ltr";
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [isFull, setIsFull] = useState(false);
  const who = participants.find((p) => p.id === participantId);
  const name = who?.name || t.someone;
  const sharing = !!who?.screen;

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    // React's autoFocus focuses before showModal, which then moves focus to the first button: put it on Back, the way out.
    d?.querySelector<HTMLButtonElement>('[data-action="screen-back"]')?.focus();
    return () => {
      if (d?.open) d.close();
    };
  }, []);

  // AC-006: keep receiving this participant's video while the stage shows it, whatever the window shows.
  useEffect(() => {
    const media = controller.media();
    if (!media) return;
    setStageVisible(media, participantId);
    return () => setStageVisible(media, null);
  }, [controller, participantId]);

  useEffect(() => {
    const on = () => setIsFull(!!fullscreenEl() && fullscreenEl() === content.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  // AC-005: the share stopped (or its sharer left): leave fullscreen, close, and say why.
  useEffect(() => {
    if (sharing) return;
    if (fullscreenEl()) void document.exitFullscreen().catch(() => undefined);
    onClose(t.screenShareEnded(name));
  }, [sharing]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleFull = () => {
    if (fullscreenEl()) void document.exitFullscreen().catch(() => undefined);
    else void content.current?.requestFullscreen().catch(() => undefined);
  };

  return (
    <dialog
      ref={dialog}
      className={styles.stage}
      data-screen-stage={participantId}
      aria-label={t.screenOf(name)}
      dir={dir}
      onCancel={(e) => {
        // Escape: the browser would close the dialog itself; close it our way so focus returns to the tile.
        e.preventDefault();
        onClose();
      }}
    >
      <div ref={content} className={styles.stageContent} data-fullscreen={isFull || undefined}>
        <header className={styles.stageBar}>
          <h2 className={styles.stageTitle}>
            <bdi dir="auto">{t.screenOf(name)}</bdi>
          </h2>
          {canFullscreen() && (
            <button
              type="button"
              className={styles.stageButton}
              data-action="screen-fullscreen"
              aria-pressed={isFull}
              onClick={toggleFull}
            >
              {isFull ? <ShrinkIcon /> : <EnlargeIcon />}
              <span>{isFull ? t.exitFullScreen : t.fullScreen}</span>
            </button>
          )}
          <button type="button" className={styles.stageButton} data-action="screen-back" onClick={() => onClose()}>
            <ShrinkIcon />
            <span>{t.backToCall}</span>
          </button>
        </header>
        <div className={styles.stageVideo}>
          {sharing && (
            <Video controller={controller} participantId={participantId} source="screen" label={t.screenOf(name)} fit="contain" />
          )}
        </div>
        <div className={styles.stageControls}>
          <Controls controller={controller} mic={mic} camera={camera} screen={screen} />
        </div>
      </div>
    </dialog>
  );
}
