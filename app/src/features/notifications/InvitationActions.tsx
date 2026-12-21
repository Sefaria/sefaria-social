// Spec 100 AC-002, AC-009: Join and Decline beside a pending invitation in Activity. Join accepts it and takes the person into
// the room and its call in one press (spec 049), with no Join in the lobby; Decline answers without joining. Either answer
// replaces the buttons with "Accepted" or "Declined", moves focus to it and says it in a polite live region; a failed answer
// keeps the buttons and says so. The buttons are named with the room's title, so a screen reader tells one invitation from
// another.
//
// A person told again on a later day has two notifications of one invitation. Its answer, and whether an answer is on its way,
// are kept once per invitation (InvitationAnswers, around Activity's list): every notification of it shows the same answer,
// and one answer at a time is sent for it, so two rows cannot send Decline and Join together.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
type Answer = Exclude<InvitationStatus, "pending">;

interface Answers {
  /** Answers given on this page, by invitation id. */
  answers: Readonly<Record<string, Answer>>;
  /** Invitations whose answer is on its way. */
  sending: Readonly<Record<string, true>>;
  /** Start answering; false when an answer to this invitation is already on its way. */
  begin(id: string): boolean;
  /** The answer arrived (or, with none, failed). */
  end(id: string, answer?: Answer): void;
}

const AnswersContext = createContext<Answers | null>(null);

/** Keeps answers once per invitation for every InvitationActions inside it. */
export function InvitationAnswers({ children }: { children: ReactNode }) {
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [sending, setSending] = useState<Record<string, true>>({});
  const inFlight = useRef(new Set<string>());
  const value = useMemo<Answers>(
    () => ({
      answers,
      sending,
      begin(id) {
        if (inFlight.current.has(id)) return false;
        inFlight.current.add(id);
        setSending((s) => ({ ...s, [id]: true }));
        return true;
      },
      end(id, answer) {
        inFlight.current.delete(id);
        setSending(({ [id]: _done, ...rest }) => rest);
        if (answer) setAnswers((a) => ({ ...a, [id]: answer }));
      },
    }),
    [answers, sending],
  );
  return <AnswersContext.Provider value={value}>{children}</AnswersContext.Provider>;
}

export interface InvitationActionsProps {
  invitation: { id: string; status: InvitationStatus };
  room: { id: string; title: string };
}

export function InvitationActions(props: InvitationActionsProps) {
  // Outside Activity's list (a single invitation) it keeps its own answers.
  return useContext(AnswersContext) ? (
    <Actions {...props} />
  ) : (
    <InvitationAnswers>
      <Actions {...props} />
    </InvitationAnswers>
  );
}

function Actions({ invitation, room }: InvitationActionsProps) {
  const t = useStrings();
  const lang = useInterfaceLang();
  const api = useSocialApi();
  const host = useHost();
  const { controller } = useRoomController();
  const call = useCallController();
  const shared = useContext(AnswersContext)!;
  const status: InvitationStatus = shared.answers[invitation.id] ?? invitation.status;
  const busy = shared.sending[invitation.id] === true;
  const [announcement, setAnnouncement] = useState("");
  const [failed, setFailed] = useState(false);
  const answerRef = useRef<HTMLSpanElement>(null);
  const answeredHere = useRef(false);

  // The buttons are gone once answered here: focus goes to the answer that replaced them, not to the page.
  useEffect(() => {
    if (!answeredHere.current || status === "pending") return;
    answeredHere.current = false;
    answerRef.current?.focus();
  }, [status]);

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
    if (!api || !shared.begin(invitation.id)) return;
    setFailed(false);
    let given: Answer | undefined;
    let joined: InvitedRoom | null = null;
    try {
      if (accept) joined = await api.acceptInvitation(invitation.id);
      else await api.declineInvitation(invitation.id);
      given = accept ? "accepted" : "declined";
    } catch {
      setFailed(true);
    }
    if (given) {
      answeredHere.current = true;
      setAnnouncement(given === "accepted" ? t.youAcceptedInvitation(room.title) : t.youDeclinedInvitation(room.title));
    }
    shared.end(invitation.id, given);
    if (joined) await enter(joined);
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
            aria-disabled={busy}
            onClick={() => void answer(true)}
          >
            {t.joinInvitedRoom}
          </button>
          <button
            type="button"
            className={`${kit.button} ${kit.secondary}`}
            data-action="decline-invitation"
            aria-label={t.declineInvitationTo(room.title)}
            aria-disabled={busy}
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
