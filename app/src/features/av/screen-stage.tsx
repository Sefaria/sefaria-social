// The enlarged screen share (spec 101): a modal <dialog> that fills the window with one participant's shared screen, whose
// screen it is, "Back to the call" and the call's own controls. CallPanel renders it beside the call window, not inside it.
// Escape (the dialog's cancel) or Back closes it and returns focus to the Enlarge button it came from. Opening is the viewer's
// own act and is never sent anywhere.
import { useCallback, useEffect, useRef, useState } from "react";
import { useInterfaceLang } from "~/features/host/host-context";
import { useStrings } from "~/features/shell/use-strings";
import type { CallController } from "./call-controller";
import { Controls } from "./Controls";
import { ShrinkIcon } from "./icons";
import type { CallParticipant } from "./media";
import type { ScreenStageApi } from "./screen-stage-context";
import { Video } from "./Tiles";
import styles from "./av.module.css";

/** The state CallPanel keeps: whose screen is enlarged, and the button it came from. */
export function useScreenStage() {
  const [open, setOpen] = useState<string | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const api = useRef<ScreenStageApi>({
    enlarge: (id, from) => {
      returnTo.current = from;
      setOpen(id);
    },
  });
  const close = useCallback(() => setOpen(null), []);
  // Once the dialog has left the page (and the rest is no longer inert), give focus back to where the viewer was.
  useEffect(() => {
    if (open || !returnTo.current) return;
    const from = returnTo.current;
    returnTo.current = null;
    if (from.isConnected) from.focus();
  }, [open]);
  return { api: api.current, open, close };
}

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
  onClose: () => void;
}) {
  const t = useStrings();
  const dir = useInterfaceLang() === "hebrew" ? "rtl" : "ltr";
  const dialog = useRef<HTMLDialogElement>(null);
  const who = participants.find((p) => p.id === participantId);
  const name = who?.name || t.someone;

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (!d.open) d.showModal();
    // showModal focuses the first button; put focus on Back, the way out.
    d.querySelector<HTMLButtonElement>('[data-action="screen-back"]')?.focus();
    return () => {
      if (d.open) d.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.stage}
      data-screen-stage={participantId}
      aria-label={t.screenOf(name)}
      dir={dir}
      onCancel={(e) => {
        // Escape: close it our way, so focus goes back to the tile's button.
        e.preventDefault();
        onClose();
      }}
    >
      <div className={styles.stageContent}>
        <header className={styles.stageBar}>
          <h2 className={styles.stageTitle}>
            <bdi dir="auto">{t.screenOf(name)}</bdi>
          </h2>
          <button type="button" className={styles.stageButton} data-action="screen-back" onClick={onClose}>
            <ShrinkIcon />
            <span>{t.backToCall}</span>
          </button>
        </header>
        <div className={styles.stageVideo}>
          {who?.screen && (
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
