// Spec 100 AC-004, AC-005, AC-009: under Invite people, the people invited and what they answered. Each row: the person's name
// and handle (or "Someone" while they have no Social profile; never an address), Waiting, Accepted or Declined, and, once
// answered, when. The server decides what this caller may see (the owner every invitation, another member those they sent,
// one made from an email address only once accepted); this shows what it answers and filters nothing. The list is read when
// the card opens and again each time `sent` changes (after each send); an empty answer shows no list. What it holds is said
// in a polite live region, so a screen reader hears the change after a send.
import { useEffect, useId, useState } from "react";
import { useRoomsApi, type RoomInvitation } from "~/features/api/rooms-api";
import { useInterfaceLang } from "~/features/host/host-context";
import { langAttrs } from "~/features/shell/strings";
import { useStrings } from "~/features/shell/use-strings";
import { RelativeTime } from "~/ui/RelativeTime";
import kit from "~/ui/kit.module.css";
import styles from "./lobby.module.css";

export function InvitationList({ roomId, sent }: { roomId: string; sent: number }) {
  const t = useStrings();
  const lang = useInterfaceLang();
  const api = useRoomsApi();
  const headingId = useId();
  const [items, setItems] = useState<RoomInvitation[]>([]);
  const [failed, setFailed] = useState(false);

  // Read on open and after each send; an answer that arrives after a newer read was asked for (or after the card closed) is
  // dropped, so the list always shows the latest read.
  useEffect(() => {
    if (!api?.invitations) return;
    let latest = true;
    api.invitations(roomId).then(
      (list) => {
        if (!latest) return;
        setItems(list);
        setFailed(false);
      },
      () => {
        if (latest) setFailed(true);
      },
    );
    return () => {
      latest = false;
    };
  }, [api, roomId, sent]);

  const count = (status: RoomInvitation["status"]) => items.filter((i) => i.status === status).length;

  return (
    <div className={styles.invitations} data-invitations="" {...langAttrs(lang)}>
      {items.length > 0 ? (
        <>
          <h3 id={headingId} className={styles.invitationsTitle}>
            {t.invitedPeople}
          </h3>
          <ul className={styles.invitationList} aria-labelledby={headingId} data-invitation-list="" {...langAttrs(lang)}>
            {items.map((i) => (
              <li key={i.id} className={styles.invitationRow} data-invitation-row={i.id} data-status={i.status}>
                <span className={styles.invitee} data-invitee="">
                  {i.invitee ? (
                    <>
                      <span dir="auto">{i.invitee.name}</span>{" "}
                      <span dir="ltr" className={styles.suggestionHandle}>
                        @{i.invitee.handle}
                      </span>
                    </>
                  ) : (
                    t.someone
                  )}
                </span>
                <span className={styles.invitationStatus} data-invitation-status="">
                  {t.invitationState[i.status]}
                </span>
                {i.answeredAt ? (
                  <span className={styles.invitationTime}>
                    <RelativeTime iso={i.answeredAt} t={t} lang={lang} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <span className={kit.visuallyHidden} aria-live="polite" data-invitation-summary="">
        {items.length > 0 ? t.invitationSummary(count("pending"), count("accepted"), count("declined")) : ""}
      </span>
      {failed ? (
        <p className={kit.hint} data-invitation-error="">
          {t.invitationsUnreadable}
        </p>
      ) : null}
    </div>
  );
}
