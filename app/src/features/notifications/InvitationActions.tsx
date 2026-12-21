// Spec 100 AC-002, AC-009: Join and Decline beside a pending invitation in Activity. Join accepts it and takes the person into
// the room and its call in one press (spec 049), with no Join in the lobby; Decline answers without joining. Either answer
// replaces the buttons with "Accepted" or "Declined", moves focus to it and says it in a polite live region; a failed answer
// keeps the buttons and says so. The buttons are named with the room's title, so a screen reader tells one invitation from
// another.
import { useEffect, useRef, useState } from "react";
import { useSocialApi, type InvitedRoom } from "~/features/api/social-api";
import { useCallController } from "~/features/av/use-call";
import { useHost, useInterfaceLang } from "~/features/host/host-context";
import { enterRoom, lobbyPath } from "~/features/room/enter";
import { useRoomController } from "~/features/session/use-room-session";
import { langAttrs } from "~/features/shell/strings";
import { useStrings } from "~/features/shell/use-strings";
import kit from "~/ui/kit.module.css";
import styles from "./activity.module.css";

export type InvitationStatus = "pending" | "accepted" | "declined";

export interface InvitationActionsProps {
  invitation: { id: string; status: InvitationStatus };
  room: { id: string; title: string };
  /**
   * Told of an answer given here, so that Activity shows it on every notification of the same invitation (a person told again
   * on a later day has two). The invitation's status in props is then that answer.
   */
  onAnswered?: (invitationId: string, status: Exclude<InvitationStatus, "pending">) => void;
}

export function InvitationActions({ invitation, room, onAnswered }: InvitationActionsProps) {
  const t = useStrings();
  const lang = useInterfaceLang();
  const api = useSocialApi();
  const host = useHost();
  const { controller } = useRoomController();
  const call = useCallController();
  // The answer given in this row, shown at once; otherwise what Activity knows (the server's, or one given in another row).
  const [answeredHere, setAnsweredHere] = useState<InvitationStatus | null>(null);
  const status = answeredHere ?? invitation.status;
  const [announcement, setAnnouncement] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const answerRef = useRef<HTMLSpanElement>(null);
  const justAnswered = useRef(false);

  // The buttons are gone once answered here: focus goes to the answer that replaced them, not to the page.
  useEffect(() => {
    if (!justAnswered.current || status === "pending") return;
    justAnswered.current = false;
    answerRef.current?.focus();
  }, [status]);

  const answered = (next: Exclude<InvitationStatus, "pending">) => {
    justAnswered.current = true;
    setAnsweredHere(next);
    onAnswered?.(invitation.id, next);
    setAnnouncement(next === "accepted" ? t.youAcceptedInvitation(room.title) : t.youDeclinedInvitation(room.title));
  };

  const enter = async (joined: InvitedRoom) => {
    if (!controller) {
      host?.navigate(lobbyPath(joined.id)); // no room controller (a page without one): the lobby, where they are a member
      return;
    }
    try {
      await enterRoom({
        roomId: joined.id,
        owner: joined.role === "owner",
        calls: joined.calls.available,
        rooms: controller,
        call,
      });
    } catch {
      host?.navigate(lobbyPath(joined.id)); // they are a member: the lobby lets them enter
    }
  };

  const answer = async (accept: boolean) => {
    if (!api || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      if (accept) {
        const joined = await api.acceptInvitation(invitation.id);
        answered("accepted");
        await enter(joined);
      } else {
        await api.declineInvitation(invitation.id);
        answered("declined");
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span
      className={styles.answer}
      data-invitation={invitation.id}
      data-invitation-status={status}
      aria-busy={busy}
      {...langAttrs(lang)}
    >
      {status === "pending" ? (
        <>
          <button
            type="button"
            className={`${kit.button} ${kit.primary}`}
            data-action="accept-invitation"
            aria-label={t.joinInvitationTo(room.title)}
            onClick={() => void answer(true)}
          >
            {t.joinInvitedRoom}
          </button>
          <button
            type="button"
            className={`${kit.button} ${kit.secondary}`}
            data-action="decline-invitation"
            aria-label={t.declineInvitationTo(room.title)}
            onClick={() => void answer(false)}
          >
            {t.declineInvitation}
          </button>
        </>
      ) : (
        <span ref={answerRef} tabIndex={-1} className={styles.answered} data-invitation-answer="">
          {status === "accepted" ? t.invitationAccepted : t.invitationDeclined}
        </span>
      )}
      {failed ? (
        <span role="alert" className={styles.answerError}>
          {t.invitationAnswerFailed}
        </span>
      ) : null}
      <span aria-live="polite" className={kit.visuallyHidden}>
        {announcement}
      </span>
    </span>
  );
}
