// The enlarged screen share (spec 101): a modal <dialog> that fills the window with one participant's shared screen, whose
// screen it is, "Back to the call" and the call's own controls. CallPanel renders it beside the call window, not inside it.
// Escape (the dialog's cancel) or Back closes it and returns focus to the Enlarge button it came from. Opening is the viewer's
// own act and is never sent anywhere. The call's faces float over the share (spec 110, ./FacesPanel.tsx).
import { useCallback, useEffect, useRef, useState } from "react";
import { useInterfaceLang } from "~/features/host/host-context";
import { InModal } from "~/features/recording/use-recording";
import { useStrings } from "~/features/shell/use-strings";
import type { CallController } from "./call-controller";
import { Controls } from "./Controls";
import { FacesPanel } from "./FacesPanel";
import { DEFAULT_FACES, type FacesState } from "./faces-panel";
import { FullScreenIcon, ShrinkIcon } from "./icons";
import type { CallKind } from "./machine";
import type { CallParticipant } from "./media";
import { setStageVisible } from "./video-visibility";
import type { ScreenStageApi } from "./screen-stage-context";
import { Video } from "./Tiles";
import styles from "./av.module.css";

/**
 * The state CallPanel keeps: whose screen is enlarged, the button it came from, and what to say when the share ends under the
 * dialog (the sharer stopped, left or was removed). `call` is where the viewer's call is; the dialog is dropped silently when
 * they are not in it. The faces panel's state (spec 110) is kept here because it outlives the dialog: it lasts for the call,
 * through a reconnect, and is written nowhere.
 */
export function useScreenStage(participants: CallParticipant[], call: CallKind) {
  const t = useStrings();
  const active = call === "in-call";
  const [faces, setFaces] = useState(DEFAULT_FACES);
  const noCall = call === "off" || call === "prejoin" || call === "ended";
  useEffect(() => {
    if (noCall) setFaces(DEFAULT_FACES);
  }, [noCall]);
  const [open, setOpen] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const returnTo = useRef<HTMLElement | null>(null);
  const fallback = useRef<HTMLElement | null>(null);
  const lastName = useRef("");
  const api = useRef<ScreenStageApi>({
    enlarge: (id, from) => {
      returnTo.current = from;
      setAnnouncement("");
      setOpen(id);
    },
  });
  const close = useCallback(() => setOpen(null), []);
  const who = open ? participants.find((p) => p.id === open) : undefined;
  if (who) lastName.current = who.name || t.someone;
  const ended = open !== null && (!active || !who?.screen);
  const endedBecauseShareStopped = ended && active;
  useEffect(() => {
    if (!ended) return;
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      void Promise.resolve(document.exitFullscreen()).catch(() => undefined);
    }
    if (endedBecauseShareStopped) setAnnouncement(t.screenShareEnded(lastName.current || t.someone));
    setOpen(null);
  }, [ended, endedBecauseShareStopped, t]);
  // Once the dialog has left the page (and the rest is no longer inert), give focus back to where the viewer was; when that
  // button is gone with the share, to the call window.
  useEffect(() => {
    if (open || !returnTo.current) return;
    const from = returnTo.current;
    returnTo.current = null;
    if (from.isConnected) return from.focus();
    // The call window is not a tab stop; it is made focusable only for this one move of focus, so a press on a tile in it
    // behaves as it always has.
    const section = fallback.current;
    if (!section) return;
    section.setAttribute("tabindex", "-1");
    section.addEventListener("blur", () => section.removeAttribute("tabindex"), { once: true });
    section.focus();
  }, [open]);
  return { api: api.current, open, close, announcement, fallback, faces, setFaces };
}

export function ScreenStage({
  controller,
  participants,
  participantId,
  mic,
  camera,
  screen,
  faces,
  onFaces,
  onClose,
}: {
  controller: CallController;
  participants: CallParticipant[];
  participantId: string;
  mic: boolean;
  camera: boolean;
  screen: boolean;
  /** Spec 110: whether the faces over the share are hidden, and their corner. */
  faces: FacesState;
  onFaces: (state: FacesState) => void;
  onClose: () => void;
}) {
  const t = useStrings();
  const dir = useInterfaceLang() === "hebrew" ? "rtl" : "ltr";
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const share = useRef<HTMLDivElement>(null);
  const who = participants.find((p) => p.id === participantId);
  const name = who?.name || t.someone;
  // Fullscreen is the browser's: the label follows what it reports, so the browser's own Escape needs no handling of ours.
  const canFullscreen = typeof document !== "undefined" && document.fullscreenEnabled === true;
  const [inFullscreen, setInFullscreen] = useState(() => !!content.current && document.fullscreenElement === content.current);
  useEffect(() => {
    const sync = () => setInFullscreen(!!content.current && document.fullscreenElement === content.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const [failed, setFailed] = useState(false);
  const toggleFullscreen = async () => {
    setFailed(false);
    try {
      await (inFullscreen ? document.exitFullscreen() : content.current?.requestFullscreen());
    } catch {
      // The browser said no (a policy, a missing user gesture): say so here; the dialog works as it did.
      setFailed(true);
    }
  };

  const media = controller.media();
  const remote = who && !who.local ? participantId : null;
  // The dialog's own video request, added to the tiles' by one module so folding the window does not stop it.
  useEffect(() => {
    if (!media) return;
    setStageVisible(media, remote);
    return () => setStageVisible(media, null);
  }, [media, remote]);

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
        // Escape: close it our way, so focus goes back to the tile's button. In fullscreen the browser's Escape only leaves
        // fullscreen; a cancel that still reaches us then must not close the dialog.
        e.preventDefault();
        if (document.fullscreenElement) return;
        onClose();
      }}
    >
      <div className={styles.stageContent} ref={content} data-screen-stage-content="">
        <header className={styles.stageBar}>
          <h2 className={styles.stageTitle}>
            <bdi dir="auto">{t.screenOf(name)}</bdi>
          </h2>
          <span role="status" className={styles.stageNotice} data-screen-stage-notice="">
            {failed ? t.fullScreenFailed : ""}
          </span>
          {canFullscreen && (
            <button
              type="button"
              className={styles.stageButton}
              data-action="screen-fullscreen"
              onClick={() => void toggleFullscreen()}
            >
              <FullScreenIcon exit={inFullscreen} />
              <span>{inFullscreen ? t.exitFullScreen : t.fullScreen}</span>
            </button>
          )}
          <button type="button" className={styles.stageButton} data-action="screen-back" onClick={onClose}>
            <ShrinkIcon />
            <span>{t.backToCall}</span>
          </button>
        </header>
        <FacesPanel controller={controller} participants={participants} state={faces} onChange={onFaces} area={share} />
        <div className={styles.stageVideo} ref={share} data-screen-stage-share="">
          {who?.screen && (
            <Video controller={controller} participantId={participantId} source="screen" label={t.screenOf(name)} fit="contain" />
          )}
        </div>
        <div className={styles.stageControls}>
          {/* Spec 108: Record's notices are announced from here while the rest of the page is inert. */}
          <InModal.Provider value>
            <Controls controller={controller} mic={mic} camera={camera} screen={screen} />
          </InModal.Provider>
        </div>
      </div>
    </dialog>
  );
}
