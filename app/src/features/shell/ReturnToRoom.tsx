// Spec 070 AC-002: while the person is in a live room and Social's column shows another of its pages (the feed, a profile), a way
// straight back to the room's page, at the top of Social's layout. Leaving the room is the follow bar's Leave, never this.
import { useSyncExternalStore, type MouseEvent } from "react";
import { useHost } from "~/features/host/host-context";
import type { SessionView } from "~/features/session/machine";
import { useRoomController } from "~/features/session/use-room-session";
import { useStrings } from "./use-strings";
import styles from "./shell.module.css";

/** The room's page to return to, or null (not in a room, or already on its page). */
export function returnToRoomTarget(view: SessionView, pathname: string): string | null {
  if (view.kind !== "expanded" && view.kind !== "detached") return null;
  const page = `/social/r/${view.context.id}`;
  return pathname === page ? null : page;
}

const noop = () => () => {};

export function ReturnToRoom() {
  const t = useStrings();
  const host = useHost();
  const { view } = useRoomController();
  const pathname = useSyncExternalStore(
    host ? (cb) => host.location.subscribe(cb) : noop,
    () => host?.location.get().pathname ?? "",
    () => "",
  );
  const to = host ? returnToRoomTarget(view, pathname) : null;
  if (!host || !to) return null;
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    host.navigate(to);
  };
  return (
    <a href={host.href(to)} onClick={onClick} className={styles.returnToRoom} data-action="return-to-room">
      {t.returnToRoom}
    </a>
  );
}
