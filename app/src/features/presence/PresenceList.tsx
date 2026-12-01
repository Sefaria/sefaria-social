import type { MouseEvent } from "react";
import type { PresentParticipant, SessionState } from "@sefaria-social/session";
import { useHost } from "~/features/host/host-context";
import { ReaderRefLink, refWorkspace } from "~/features/host/ReaderRefLink";
import styles from "./presence.module.css";
import { useRoomSession, useSessionState } from "~/features/session/use-room-session";
import { useStrings } from "~/features/shell/use-strings";

/**
 * Who is in the room, live (spec 012): each person's name, whether they lead (hold the spotlight), whom they follow, and
 * whether they stepped away. The viewer's own entry says "you". Names may be Hebrew: each carries dir="auto". With
 * `onFollow`, every other person gets a Follow button (spec 014). Spec 067: under each other person, where they are reading, as
 * a link to that ref; with `onGo` (the room window) a plain click goes there once without following, otherwise (the lobby) it
 * is a reader link like any other.
 */
export function PresenceList({
  roomId,
  onFollow,
  onGo,
}: {
  roomId: string;
  onFollow?: (participantId: string) => void;
  onGo?: (ref: string) => void;
}) {
  const t = useStrings();
  const session = useRoomSession(roomId);
  const state = useSessionState(session);
  if (!state) return null;
  const nameOf = (id: string | null) => state.participants.find((p) => p.id === id)?.name || t.someone;
  const reconnecting = state.status === "reconnecting" || state.status === "connecting";
  return (
    <section aria-label={t.whoIsHere} data-social-presence={roomId} data-session-status={state.status}>
      <h2>{t.whoIsHere}</h2>
      {reconnecting && <p role="status">{t.reconnecting}</p>}
      <ul>
        {state.participants.map((p) => (
          <Entry key={p.id} p={p} state={state} nameOf={nameOf} onFollow={onFollow} onGo={onGo} />
        ))}
      </ul>
    </section>
  );
}

function Entry({
  p,
  state,
  nameOf,
  onFollow,
  onGo,
}: {
  p: PresentParticipant;
  state: SessionState;
  nameOf: (id: string | null) => string;
  onFollow?: (participantId: string) => void;
  onGo?: (ref: string) => void;
}) {
  const t = useStrings();
  const self = p.id === state.self.id;
  const leading = state.room.spotlight === p.id;
  return (
    <li data-participant={p.id} data-self={self || undefined} data-leading={leading || undefined} data-away={p.away || undefined}>
      <bdi dir="auto" data-name="">
        {p.name || t.someone}
      </bdi>
      {self && <span data-you=""> ({t.you})</span>}
      {leading && <span data-role="leading"> · {t.leading}</span>}
      {p.following && (
        <span data-following={p.following}>
          {" "}
          · {t.following} <bdi dir="auto">{nameOf(p.following)}</bdi>
        </span>
      )}
      {p.away && <span data-role="away"> · {t.away}</span>}
      {!self && !p.following && p.at && <Place refText={p.at.ref} onGo={onGo} />}
      {!self && onFollow && (
        <button type="button" data-action="follow" onClick={() => onFollow(p.id)} aria-pressed={state.following === p.id}>
          {t.follow}
        </button>
      )}
    </li>
  );
}

/** Spec 067: a person's place. Rendered as text only; the ref is the reader's own and travels to it unparsed. */
function Place({ refText, onGo }: { refText: string; onGo?: (ref: string) => void }) {
  const t = useStrings();
  const host = useHost();
  const label = <bdi dir="auto">{refText}</bdi>;
  if (!onGo || !host) {
    return (
      <span data-place="" className={styles.place}>
        <ReaderRefLink textRef={refText}>{label}</ReaderRefLink>
      </span>
    );
  }
  const ctx = host.reader.commands.current().ctx;
  const href = host.reader.commands.href({ ...refWorkspace(refText), ...(ctx ? { ctx } : {}) });
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onGo(refText);
  };
  return (
    <span data-place="" className={styles.place}>
      <a href={href} onClick={onClick} title={t.goThere}>
        {label}
      </a>
    </span>
  );
}
