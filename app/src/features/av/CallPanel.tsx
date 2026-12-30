import { useStrings } from "~/features/shell/use-strings";
import { RecordingNotice } from "~/features/recording/RecordButton";
import type { Strings } from "~/features/shell/strings";
import { CallFrame } from "./CallFrame";
import { Controls } from "./Controls";
import { Pill } from "./Pill";
import { ScreenStage, useScreenStage } from "./screen-stage";
import { ScreenStageContext } from "./screen-stage-context";
import { PreJoin } from "./PreJoin";
import { Tiles } from "./Tiles";
import { WindowPrompt } from "./WindowPrompt";
import type { EndReason } from "./machine";
import { usePaused } from "./use-paused";
import { useCallController, useCallView, useParticipants } from "./use-call";
import { useRoomController } from "~/features/session/use-room-session";
import styles from "./av.module.css";

// The room's side window loads these from this chunk (./CallSlot.tsx).
export { RoomCallControls } from "./RoomCallControls";

/** What the panel says when a call ended by something other than Leave. */
const ENDED: Record<EndReason, (t: Strings) => string> = {
  removed: (t) => t.callRemoved,
  elsewhere: (t) => t.callElsewhere,
  "room-closed": (t) => t.callClosed,
  error: (t) => t.callLost,
};

const NO_ROOMS = { pick: () => undefined };

/**
 * The call, rendered by the persistent mount so it survives every route (spec 034; AV3). Nothing while there is no call.
 * Spec 035 puts the content in the floating window (./CallWindow.tsx); the pill is its smallest size. Spec 037 docks it as a
 * strip on a phone (./CallFrame.tsx chooses).
 */
export function CallPanel() {
  const t = useStrings();
  const controller = useCallController();
  const view = useCallView(controller);
  const everyone = useParticipants(controller);
  const { paused, resume } = usePaused(controller);
  // Spec 048: a tile click follows that person in the room (LiveKit identities are `u:<userId>`, room participants `<userId>`).
  const rooms = useRoomController().controller ?? NO_ROOMS;
  const stage = useScreenStage(everyone, view.kind);
  if (!controller || view.kind === "off") return null;
  const media = controller.media();
  // A broadcast's viewer (spec 043) is hidden and publishes nothing: no tile of their own, no microphone.
  const viewer = controller.mode() === "viewer";
  const participants = viewer ? everyone.filter((p) => !p.local) : everyone;

  const mic = view.kind === "in-call" && !viewer ? view.mic : null;
  const pausedNotice = paused ? (
    <div role="status" data-call-paused="">
      <span>{t.callPaused}</span>{" "}
      <button type="button" data-action="resume-call" onClick={resume}>
        {t.resume}
      </button>
    </div>
  ) : null;
  const enlarged = view.kind === "in-call" && stage.open ? participants.find((p) => p.id === stage.open) : undefined;
  return (
    <ScreenStageContext.Provider value={stage.api}>
      <CallFrame
        notice={pausedNotice}
        prompt={<WindowPrompt holder="call" />}
        pill={(expand) => <Pill controller={controller} participants={participants} mic={mic} onExpand={expand} />}
      >
        <section
          ref={(el) => {
            stage.fallback.current = el;
          }}
          data-social-call={view.kind}
          data-call-mode={controller.mode()}
          aria-label={t.call}
          className={styles.panel}
        >
          {view.kind === "prejoin" && <PreJoin controller={controller} devices={view.devices} />}
          {view.kind === "connecting" && (
            <>
              <p role="status">{t.callConnecting}</p>
              <Controls controller={controller} mic={view.mic} camera={view.camera} screen={false} />
            </>
          )}
          {view.kind === "in-call" && (
            <>
              {pausedNotice}
              {controller.notice() === "muted-by-host" && (
                <p role="status" data-call-notice="">
                  {t.hostMutedYou}
                </p>
              )}
              <Tiles
                controller={controller}
                participants={participants}
                onPick={viewer ? undefined : (id) => rooms.pick(id.replace(/^u:/, ""))}
              />
              {media?.audioBlocked() && (
                <button
                  type="button"
                  data-action="start-audio"
                  className={styles.startAudio}
                  onClick={() => void media.startAudio()}
                >
                  {t.startAudio}
                </button>
              )}
              <Controls controller={controller} mic={view.mic} camera={view.camera} screen={view.screen} />
              {view.switchTo && (
                <div role="alertdialog" aria-label={t.switchCall} data-switch-call={view.switchTo} className={styles.switch}>
                  <p>{t.switchCall}</p>
                  <button type="button" data-action="confirm-switch" onClick={() => void controller.confirmSwitch()}>
                    {t.switchYes}
                  </button>
                  <button type="button" data-action="cancel-switch" onClick={() => controller.cancelSwitch()}>
                    {t.switchNo}
                  </button>
                </div>
              )}
            </>
          )}
          {view.kind === "reconnecting" && (
            <>
              <p role="status">{t.callReconnecting}</p>
              <button type="button" data-action="leave-call" onClick={() => void controller.leave()}>
                {t.leaveCall}
              </button>
            </>
          )}
          {/* Spec 108: Record is with the controls, which are gone now; what it has to say is not. Shown where Record is. */}
          {(view.kind === "reconnecting" || view.kind === "ended") &&
            controller.mode() === "room" &&
            controller.role() === "owner" && <RecordingNotice roomId={view.roomId} />}
          {view.kind === "ended" && (
            <>
              <p role="status">{ENDED[view.reason](t)}</p>
              {(view.reason === "error" || view.reason === "elsewhere") && !viewer && (
                <button type="button" data-action="rejoin" onClick={() => void controller.open(view.roomId)}>
                  {t.rejoin}
                </button>
              )}
              <button type="button" data-action="dismiss-call" onClick={() => controller.dismiss()}>
                {t.close}
              </button>
            </>
          )}
        </section>
      </CallFrame>
      {view.kind === "in-call" && enlarged && (
        <ScreenStage
          controller={controller}
          participants={participants}
          participantId={enlarged.id}
          mic={view.mic}
          camera={view.camera}
          screen={view.screen}
          faces={stage.faces}
          onFaces={stage.setFaces}
          onClose={stage.close}
        />
      )}
      <div role="status" aria-live="polite" data-screen-announcement="" className={styles.srOnly}>
        {stage.announcement}
      </div>
    </ScreenStageContext.Provider>
  );
}
