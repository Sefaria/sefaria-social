import { useLayoutEffect, useRef } from "react";
import { useStrings } from "~/features/shell/use-strings";
import { Controls } from "./Controls";
import { useCallController, useCallView } from "./use-call";
import styles from "./av.module.css";

/**
 * The call's own Microphone, Camera and Leave call in the room's side window (spec 115 AC-008), where Join call is when there is
 * no call (./CallButton.tsx decides). Part of the call panel's chunk: it is only ever shown beside the panel.
 */
export function RoomCallControls() {
  const t = useStrings();
  const controller = useCallController();
  const view = useCallView(controller);
  const group = useRef<HTMLDivElement>(null);
  // Leaving the call from here takes the pressed button away: the keyboard goes on from Join call, which takes its place.
  useLayoutEffect(() => {
    const el = group.current;
    const window = el?.closest("[data-room-window]");
    return () => {
      if (!el?.contains(document.activeElement)) return;
      queueMicrotask(() => window?.querySelector<HTMLElement>('[data-action="join-call"]')?.focus());
    };
  }, []);
  if (!controller) return null;
  const { mic, camera } = view.kind === "connecting" || view.kind === "in-call" ? view : { mic: false, camera: false };
  return (
    <div ref={group} role="group" aria-label={t.call} data-room-call-controls="" className={styles.roomControls}>
      <Controls controller={controller} mic={mic} camera={camera} screen={false} short />
    </div>
  );
}
