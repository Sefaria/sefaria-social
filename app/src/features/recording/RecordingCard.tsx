import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useChromeInsets } from "~/features/av/insets";
import type { Area, Box, Dir } from "~/features/av/window-geometry";
import { useInterfaceLang } from "~/features/host/host-context";
import { cardPlace } from "./card-place";
import type { RecordingController } from "./recording-controller";
import { RecordingNotices, saying, type Saying } from "./RecordButton";
import { useHasNoticePlace, useRecordingController, useRecordingView, useSeconds } from "./use-recording";
import styles from "./recording.module.css";

/** The room window's styles (features/session/room-window.module.css). */
type RoomStyles = Readonly<Record<string, string | undefined>>;

/** How long no other place is on the page before the card stands in: a control may only be on its way to another window. */
const STAND_IN_AFTER_MS = 1_000;
/** A live region says what changes in it, so it is on the page this long before its words are. */
const REGION_FIRST_MS = 100;

/**
 * What this browser's recording has to say, wherever the reader is, while no Record control or notice is on the page to say it (spec
 * 108 AC-002, AC-007): the room closed, its window folded or minimised, another room's control hidden. The card asks only whether
 * there is such a place (use-recording.ts), not why there is none. Nothing while there is nothing to say (R18).
 */
export function RecordingCard({ room }: { room: RoomStyles }) {
  const controller = useRecordingController();
  return controller ? <StandIn controller={controller} room={room} /> : null;
}

function StandIn({ controller, room }: { controller: RecordingController; room: RoomStyles }) {
  const view = useRecordingView(controller);
  const elsewhere = useHasNoticePlace(controller);
  const [alone, setAlone] = useState(false);
  useEffect(() => {
    if (elsewhere) return;
    const timer = setTimeout(() => setAlone(true), STAND_IN_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setAlone(false);
    };
  }, [elsewhere]);
  useSeconds(view.kind === "recording" && !view.paused);
  const says = saying(view, null);
  const shown = alone && !elsewhere && (says.reconnecting || !!says.warning || !!says.ended);
  const announce = useUnheard(says, shown, elsewhere);
  if (!shown) return null;
  return <Card announce={announce} controller={controller} says={says} room={room} />;
}

/** Which notices the card's live region says: those no other place said before, once the region is there. */
function useUnheard({ reconnecting, warning }: Saying, shown: boolean, elsewhere: boolean) {
  const [announce, setAnnounce] = useState({ reconnecting: false, warning: false });
  const heard = useRef<Pick<Saying, "reconnecting" | "warning">>({ reconnecting: false, warning: undefined });
  useEffect(() => {
    if (elsewhere || !reconnecting) heard.current.reconnecting = reconnecting;
    if (elsewhere || !warning) heard.current.warning = warning;
  }, [elsewhere, reconnecting, warning]);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(
      () => setAnnounce({ reconnecting: !heard.current.reconnecting, warning: heard.current.warning !== warning }),
      REGION_FIRST_MS,
    );
    return () => clearTimeout(timer);
  }, [shown, reconnecting, warning]);
  useEffect(() => (shown ? () => setAnnounce({ reconnecting: false, warning: false }) : undefined), [shown]);
  return announce;
}

/** What the card must not cover. */
const WINDOWS = "[data-room-window], [data-room-closed], [data-call-window], [data-call-strip]";

function Card({
  room,
  ...notices
}: {
  room: RoomStyles;
  controller: RecordingController;
  says: Saying;
  announce: { reconnecting: boolean; warning: boolean };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const insets = useChromeInsets();
  const dir: Dir = useInterfaceLang() === "hebrew" ? "rtl" : "ltr";
  const [place, setPlace] = useState({ left: 0, top: 0 });
  // The windows beside it come, go, move and grow with who is in the room, so it is placed again whenever anything there changes.
  useLayoutEffect(() => {
    const card = ref.current;
    const mount = card?.parentElement;
    if (!card || !mount) return;
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => put());
    const put = () => {
      const windows = [...mount.querySelectorAll(WINDOWS)];
      for (const el of [card, ...windows]) sizes?.observe(el);
      const [left, right] = dir === "ltr" ? [insets.inlineStart, insets.inlineEnd] : [insets.inlineEnd, insets.inlineStart];
      const area: Area = {
        left,
        top: insets.top,
        right: document.documentElement.clientWidth - right,
        bottom: window.innerHeight - insets.bottom,
      };
      const taken: Box[] = windows.map((el) => el.getBoundingClientRect());
      const next = cardPlace(card.getBoundingClientRect(), area, taken, dir);
      setPlace((now) => (now.left === next.left && now.top === next.top ? now : next));
    };
    put();
    const changes = new MutationObserver(put);
    changes.observe(mount, { childList: true, subtree: true, attributeFilter: ["style"] });
    window.addEventListener("resize", put);
    return () => {
      sizes?.disconnect();
      changes.disconnect();
      window.removeEventListener("resize", put);
    };
  }, [insets, dir]);
  return (
    <div ref={ref} data-recording-card="" className={`${room.window} ${styles.card}`} style={place}>
      <div className={room.actions}>
        <RecordingNotices {...notices} />
      </div>
    </div>
  );
}
