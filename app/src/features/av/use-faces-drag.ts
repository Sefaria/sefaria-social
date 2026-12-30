// Dragging the faces panel by its handle (spec 110 AC-005): the panel follows the pointer inside the share's row and, on release,
// goes to the corner nearest its centre, by the call window's own arithmetic (window-geometry.ts). It only says which corner:
// nothing is stored, and the call window's place is neither read nor written.
import { useRef, useState, type PointerEvent, type RefObject } from "react";
import { DEFAULT_PLACEMENT, snap, type Corner, type Dir } from "./window-geometry";

/** A press that moves less than this is a press, not a drag. */
const DRAG_FROM = 4;

interface Gesture {
  pointerId: number;
  x: number;
  y: number;
  /** Where the panel and the share's row were when the handle was pressed. */
  panel: DOMRect;
  area: DOMRect;
  moving: boolean;
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

export function useFacesDrag({
  panel,
  area,
  dir,
  onStart,
  onDrop,
}: {
  panel: RefObject<HTMLElement | null>;
  /** The share's row, which the panel stays inside. */
  area: RefObject<HTMLElement | null>;
  dir: Dir;
  onStart: () => void;
  onDrop: (corner: Corner) => void;
}) {
  const [offset, setOffset] = useState<{ dx: number; dy: number } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const dragged = useRef(false);

  /** How far the panel has moved: with the pointer, but not out of the share's row. */
  const moved = (g: Gesture, e: PointerEvent) => ({
    dx: clamp(e.clientX - g.x, g.area.left - g.panel.left, g.area.right - g.panel.right),
    dy: clamp(e.clientY - g.y, g.area.top - g.panel.top, g.area.bottom - g.panel.bottom),
  });
  const stop = () => {
    gesture.current = null;
    setOffset(null);
  };

  const handlers = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0 || gesture.current || !panel.current || !area.current) return;
      dragged.current = false;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      gesture.current = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        panel: panel.current.getBoundingClientRect(),
        area: area.current.getBoundingClientRect(),
        moving: false,
      };
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const g = gesture.current;
      if (!g || g.pointerId !== e.pointerId) return;
      if (!g.moving) {
        if (Math.abs(e.clientX - g.x) + Math.abs(e.clientY - g.y) < DRAG_FROM) return;
        g.moving = true;
        onStart();
      }
      setOffset(moved(g, e));
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const g = gesture.current;
      if (!g || g.pointerId !== e.pointerId) return;
      stop();
      if (!g.moving) return;
      dragged.current = true;
      const { dx, dy } = moved(g, e);
      const { left, top, width, height } = g.panel;
      onDrop(snap(DEFAULT_PLACEMENT, { left: left + dx, top: top + dy, width, height }, g.area, dir).corner);
    },
    // The browser took the pointer (a system gesture, a lost capture): the panel goes back to its corner.
    onPointerCancel(e: PointerEvent<HTMLElement>) {
      if (gesture.current?.pointerId === e.pointerId) stop();
    },
    onLostPointerCapture(e: PointerEvent<HTMLElement>) {
      if (gesture.current?.pointerId === e.pointerId) stop();
    },
  };

  /** Is this click only the end of a drag? A click from the keyboard or a screen reader (no click count) never is. */
  const endsDrag = (detail: number) => {
    const was = dragged.current;
    dragged.current = false;
    return was && detail > 0;
  };

  return { offset, handlers, endsDrag, cancel: stop };
}
