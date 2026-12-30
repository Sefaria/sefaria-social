import { useStrings } from "~/features/shell/use-strings";
import { RecordingBadge } from "~/features/recording/RecordingBadge";
import { useCallRecording } from "~/features/recording/use-recording";
import type { CallController } from "./call-controller";
import type { CallParticipant } from "./media";
import { ParticipantPhoto, tileOrder } from "./Tiles";
import styles from "./window.module.css";
import avStyles from "./av.module.css";

const AVATARS = 4;
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase() || "?";

/** The pill's avatars and "+N": the call's order, a ring on who is speaking. The collapsed faces panel (spec 110) draws them too. */
export function PillFaces({ participants }: { participants: CallParticipant[] }) {
  const t = useStrings();
  const ordered = tileOrder(participants);
  const shown = ordered.slice(0, AVATARS);
  return (
    <>
      {shown.map((p) => (
        <span
          key={p.id}
          data-pill-participant={p.id}
          data-speaking={p.speaking}
          className={styles.avatar}
          title={p.name || t.someone}
          aria-label={`${p.name || t.someone}${p.speaking ? `, ${t.speaking}` : ""}`}
          role="img"
        >
          <span className={avStyles.pillInitials}>{initials(p.name || t.someone)}</span>
          {!p.camera && <ParticipantPhoto picture={p.picture} className={avStyles.pillPhoto} />}
        </span>
      ))}
      {ordered.length > shown.length && <span className={styles.more}>{t.moreParticipants(ordered.length - shown.length)}</span>}
    </>
  );
}

/**
 * The call window's smallest size (spec 035 AC-003): who is on the call (the viewer, then the others in arrival order, spec 105), who is speaking, the microphone, and Expand. No video
 * is received while it shows (AC-011).
 */
export function Pill({
  controller,
  participants,
  mic,
  onExpand,
}: {
  controller: CallController;
  participants: CallParticipant[];
  mic: boolean | null;
  onExpand: () => void;
}) {
  const t = useStrings();
  const recording = useCallRecording(controller);
  return (
    <div data-call-pill="" className={styles.pill} data-social-call={controller.view().kind}>
      <RecordingBadge on={recording} />
      <PillFaces participants={participants} />
      {mic !== null && (
        <button type="button" data-action="mic" aria-pressed={mic} onClick={() => void controller.setMic(!mic)}>
          {t.microphone}
        </button>
      )}
      <button type="button" data-action="expand-call" onClick={onExpand}>
        {t.expand}
      </button>
    </div>
  );
}
