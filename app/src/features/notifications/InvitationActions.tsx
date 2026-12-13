// An invitation's answer in Activity (spec 076 AC-003, AC-007): Join and Decline while it is pending, then what was answered.
// Join accepts (which makes the person a member) and enters the room (spec 049), like the lobby's Join; Decline answers without
// joining. Both buttons are named with the room's title; the answer is announced politely.
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { Notification } from "~/features/api/social-api";
import { useSocialApi } from "~/features/api/social-api";
import { useCallController } from "~/features/av/use-call";
import { useHost } from "~/features/host/host-context";
import { enterRoom } from "~/features/room/enter";
import { useRoomController } from "~/features/session/use-room-session";
import type { Strings } from "~/features/shell/strings";
import kit from "~/ui/kit.module.css";
import styles from "./activity.module.css";

type Status = "pending" | "accepted" | "declined";

export function InvitationActions({ n, t }: { n: Notification; t: Strings }) {
  const api = useSocialApi();
  const host = useHost();
  const { controller: rooms } = useRoomController();
  const call = useCallController();
  const room = n.room!;
  const [status, setStatus] = useState<Status | null>(n.invitation?.status ?? null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [said, setSaid] = useState("");

  // No invitation to answer (an older one, or a server without spec 076): Join opens the lobby, as before.
  if (!n.invitation || !api?.answerInvitation) {
    return (
      <Link
        to="/social/r/$roomId"
        params={{ roomId: room.id }}
        className={`${kit.button} ${kit.primary}`}
        data-action="join-invited-room"
        aria-label={`${t.joinInvitedRoom}: ${room.title}`}
      >
        {t.joinInvitedRoom}
      </Link>
    );
  }
  const invitationId = n.invitation.id;

  const join = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const joined = await api.answerInvitation!(invitationId, "accept");
      setStatus("accepted");
      if (joined && rooms && host)
        await enterRoom({ roomId: room.id, owner: false, calls: joined.calls?.available ?? false, rooms, call });
      else host?.navigate(`/social/r/${room.id}`);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const decline = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.answerInvitation!(invitationId, "decline");
      setStatus("declined");
      setSaid(t.invitationDeclinedAnnounce(room.title));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className={styles.answer} data-invitation-status={status ?? "none"}>
      {status === "accepted" ? (
        <Link to="/social/r/$roomId" params={{ roomId: room.id }} className={styles.answered} data-invitation-answer="accepted">
          {t.invitationStatus.accepted}
        </Link>
      ) : (
        <>
          {status === "declined" && (
            <span className={styles.answered} data-invitation-answer="declined">
              {t.invitationStatus.declined}
            </span>
          )}
          <button
            type="button"
            className={`${kit.button} ${kit.primary} ${kit.small}`}
            disabled={busy}
            onClick={() => void join()}
            data-action="accept-invitation"
            aria-label={`${t.joinInvitedRoom}: ${room.title}`}
          >
            {t.joinInvitedRoom}
          </button>
          {status !== "declined" && (
            <button
              type="button"
              className={`${kit.button} ${kit.ghost} ${kit.small}`}
              disabled={busy}
              onClick={() => void decline()}
              data-action="decline-invitation"
              aria-label={`${t.declineInvitation}: ${room.title}`}
            >
              {t.declineInvitation}
            </button>
          )}
        </>
      )}
      {failed && (
        <span role="alert" className={styles.failed}>
          {t.invitationAnswerFailed}
        </span>
      )}
      <span className={kit.visuallyHidden} aria-live="polite">
        {said}
      </span>
    </span>
  );
}
