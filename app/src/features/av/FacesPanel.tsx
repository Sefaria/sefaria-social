// The faces over an enlarged screen (spec 110): the call's tiles in a small panel floating over the share, or, hidden, a pill of
// avatars. Its handle moves it to another corner of the share, dragged (./use-faces-drag.ts) or from a menu of the four corners.
// The stage renders it inside the element that goes full screen. Its state is the call's and is kept by useScreenStage, so it
// outlives the dialog; it never touches the call window's own place or size.
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { useInterfaceLang } from "~/features/host/host-context";
import { useStrings } from "~/features/shell/use-strings";
import type { CallController } from "./call-controller";
import type { FacesState } from "./faces-panel";
import { GripIcon } from "./icons";
import type { CallParticipant } from "./media";
import { PillFaces } from "./Pill";
import { Tiles } from "./Tiles";
import { useFacesDrag } from "./use-faces-drag";
import { PHYSICAL, toLogical, toPhysical, type Corner, type Dir } from "./window-geometry";
import styles from "./faces.module.css";

export function FacesPanel({
  controller,
  participants,
  state,
  onChange,
  area,
}: {
  controller: CallController;
  participants: CallParticipant[];
  state: FacesState;
  onChange: (state: FacesState) => void;
  /** The share's row of the stage, whose corners the panel moves between. */
  area: RefObject<HTMLElement | null>;
}) {
  const t = useStrings();
  const dir: Dir = useInterfaceLang() === "hebrew" ? "rtl" : "ltr";
  const { collapsed, corner } = state;
  const button = useRef<HTMLButtonElement>(null);
  // The pressed button is replaced by its opposite: focus goes to that one. Not on opening, when Back has the focus.
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    button.current?.focus();
  }, [collapsed]);
  const panel = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  // Said inside the dialog: everything outside a modal dialog is hidden from a screen reader.
  const [status, setStatus] = useState("");
  const move = (to: Corner) => {
    onChange({ ...state, corner: to });
    setStatus(t.facesMoved(t.windowWhere[toPhysical(to, dir)]));
  };
  /** The focus was in the menu; the handle takes it back, since not every browser focuses a pressed button. */
  const closeMenu = () => {
    if (!menu) return;
    handle.current?.focus();
    setMenu(false);
  };
  const drag = useFacesDrag({ panel, area, dir, onStart: closeMenu, onDrop: move });
  const toggle = () => {
    pressed.current = true;
    setMenu(false);
    drag.cancel(); // hiding removes the handle, which would not hear the pointer let go
    onChange({ ...state, collapsed: !collapsed });
  };
  return (
    <div
      ref={panel}
      role="group"
      aria-label={t.faces}
      data-faces-panel=""
      data-corner={corner}
      className={`${styles.panel} ${collapsed ? styles.collapsed : ""} ${drag.offset ? styles.dragging : ""}`}
      style={{ transform: drag.offset ? `translate(${drag.offset.dx}px, ${drag.offset.dy}px)` : undefined }}
    >
      {collapsed ? (
        <>
          <PillFaces participants={participants} />
          <button key="show" ref={button} type="button" className={styles.button} data-action="show-faces" onClick={toggle}>
            {t.showFaces}
          </button>
        </>
      ) : (
        <>
          <div className={styles.bar}>
            <button
              ref={handle}
              type="button"
              className={styles.handle}
              data-action="move-faces"
              aria-label={t.moveFaces}
              aria-haspopup="menu"
              aria-expanded={menu}
              {...drag.handlers}
              onClick={(e) => {
                if (drag.endsDrag(e.detail)) return;
                if (menu) closeMenu();
                else setMenu(true);
              }}
            >
              <GripIcon />
              {t.faces}
            </button>
            <button key="hide" ref={button} type="button" className={styles.button} data-action="hide-faces" onClick={toggle}>
              {t.hideFaces}
            </button>
          </div>
          {/* Mounted only while the faces show, so hidden faces ask for no video. */}
          {/* When it scrolls, a browser may make it a stop for the keyboard, so it has a name and a ring. */}
          <div className={styles.tiles} role="group" aria-label={t.faces} data-faces-tiles="">
            <Tiles controller={controller} participants={participants} faces />
          </div>
          {menu && (
            <CornerMenu
              handle={handle}
              onPick={(to) => {
                setMenu(false);
                move(to);
              }}
              onClose={() => setMenu(false)}
              dir={dir}
            />
          )}
        </>
      )}
      <p data-faces-status="" aria-live="polite" className={styles.status}>
        {status}
      </p>
    </div>
  );
}

/**
 * The handle's menu of the four corners, over the faces under the bar. It takes the focus when it opens and gives it back to
 * the handle; the arrow keys move in it, and Escape, Tab or a press anywhere else closes it.
 */
function CornerMenu({
  handle,
  onPick,
  onClose,
  dir,
}: {
  handle: RefObject<HTMLButtonElement | null>;
  onPick: (corner: Corner) => void;
  onClose: () => void;
  dir: Dir;
}) {
  const t = useStrings();
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
  useEffect(() => {
    items()[0]?.focus();
    const elsewhere = (e: Event) => {
      const at = e.target as Node;
      // the handle's own press closes the menu itself
      if (!menu.current?.contains(at) && !handle.current?.contains(at)) close.current();
    };
    document.addEventListener("pointerdown", elsewhere, true);
    return () => document.removeEventListener("pointerdown", elsewhere, true);
  }, [handle]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab") {
      // Escape is the menu's alone: unclaimed, the browser would cancel the dialog too. Tab goes on from the handle.
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
      }
      handle.current?.focus();
      onClose();
      return;
    }
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 };
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    all.at(next % all.length)?.focus();
  };
  return (
    <div ref={menu} role="menu" aria-label={t.moveFaces} tabIndex={-1} className={styles.menu} onKeyDown={onKeyDown}>
      {PHYSICAL.map((p) => (
        <button
          key={p}
          type="button"
          role="menuitem"
          tabIndex={-1}
          data-move-to={p}
          onClick={() => {
            handle.current?.focus();
            onPick(toLogical(p, dir));
          }}
        >
          {t.corners[p]}
        </button>
      ))}
    </div>
  );
}
