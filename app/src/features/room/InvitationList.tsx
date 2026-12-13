// Who was invited to the room and how they answered (spec 076 AC-005): the owner sees everyone invited, any other member the
// people they invited. Read when the card opens and after each invitation sent; nothing is shown while there are none.
import { useEffect, useState } from "react";
import { useRoomsApi, type RoomInvitation } from "~/features/api/rooms-api";
import { useInterfaceLang } from "~/features/host/host-context";
import { useStrings } from "~/features/shell/use-strings";
import styles from "./lobby.module.css";

export function InvitationList({ roomId, round }: { roomId: string; round: number }) {
  const t = useStrings();
  const lang = useInterfaceLang();
  const api = useRoomsApi();
  const [items, setItems] = useState<RoomInvitation[]>([]);

  useEffect(() => {
    if (!api?.invitations) return;
    let live = true;
    api.invitations(roomId).then(
      (list) => live && setItems(list),
      () => undefined, // the list is a convenience; the card works without it
    );
    return () => {
      live = false;
    };
  }, [api, roomId, round]);

  if (items.length === 0) return null;
  const date = new Intl.DateTimeFormat(lang === "hebrew" ? "he" : "en", { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className={styles.invitations} data-invitations="">
      <h3 className={styles.subTitle} id={`social-invited-${roomId}`}>
        {t.invitedPeople}
      </h3>
      <ul className={styles.invitationList} aria-labelledby={`social-invited-${roomId}`}>
        {items.map((i) => (
          <li key={i.id} className={styles.invitation} data-invitation={i.status}>
            <bdi dir="auto" className={styles.invitee}>
              {i.invitee.name || `@${i.invitee.handle}`}
            </bdi>
            {i.invitee.handle && i.invitee.name ? (
              <span className={styles.handle} dir="ltr">
                @{i.invitee.handle}
              </span>
            ) : null}
            <span className={`${styles.invitationStatus} ${styles[i.status] ?? ""}`}>
              {t.invitationStatus[i.status]}
              {i.respondedAt ? <time dateTime={i.respondedAt}> · {date.format(new Date(i.respondedAt))}</time> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
