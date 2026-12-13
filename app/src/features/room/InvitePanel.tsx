// Invite people (spec 044 AC-003): the room's full link, Copy (announced politely as "Copied") and the Share menu. Holding the
// link is the invitation (spec 011); the invite bar (spec 058) also tells people by @handle or email, and the people invited are
// listed with their answers (spec 076).
import { useState } from "react";
import { InvitationList } from "./InvitationList";
import { useHost } from "~/features/host/host-context";
import { absoluteLink } from "~/features/share/share";
import { ShareMenu } from "~/features/share/ShareMenu";
import { useStrings } from "~/features/shell/use-strings";
import { InviteBar } from "./InviteBar";
import kit from "~/ui/kit.module.css";
import styles from "./lobby.module.css";

export function InvitePanel({ roomId, title }: { roomId: string; title: string }) {
  const t = useStrings();
  const host = useHost();
  const path = `/social/r/${roomId}`;
  const link = absoluteLink(host, path);
  const [copied, setCopied] = useState(false);
  const [round, setRound] = useState(0); // spec 076: each sent invitation reads the list again

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className={styles.card} aria-labelledby="social-invite" data-invite="">
      <h2 id="social-invite" className={styles.cardTitle}>
        {t.invitePeople}
      </h2>
      <p className={kit.hint}>{t.inviteHint}</p>
      <div className={styles.linkRow}>
        <input
          className={`${kit.input} ${styles.linkInput}`}
          readOnly
          value={link}
          aria-label={t.roomLink}
          onFocus={(e) => e.currentTarget.select()}
          data-room-link=""
          dir="ltr"
        />
        <button
          type="button"
          className={`${kit.button} ${kit.secondary}`}
          onClick={() => void copy()}
          data-action="copy-room-link"
        >
          {copied ? t.copied : t.copy}
        </button>
        <ShareMenu path={path} text={title} />
      </div>
      <span className={kit.visuallyHidden} aria-live="polite">
        {copied ? t.copied : ""}
      </span>
      <InviteBar roomId={roomId} onInvited={() => setRound((r) => r + 1)} />
      <InvitationList roomId={roomId} round={round} />
    </section>
  );
}
