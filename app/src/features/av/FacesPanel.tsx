// The faces over an enlarged screen (spec 110): the call's tiles in a small panel floating over the share, or, hidden, a pill of
// avatars. The stage renders it inside the element that goes full screen. Its state is the call's and is kept by useScreenStage,
// so it outlives the dialog; it never touches the call window's own place or size.
import { useEffect, useRef } from "react";
import { useStrings } from "~/features/shell/use-strings";
import type { CallController } from "./call-controller";
import type { FacesState } from "./faces-panel";
import type { CallParticipant } from "./media";
import { PillFaces } from "./Pill";
import { Tiles } from "./Tiles";
import styles from "./faces.module.css";

export function FacesPanel({
  controller,
  participants,
  state,
  onChange,
}: {
  controller: CallController;
  participants: CallParticipant[];
  state: FacesState;
  onChange: (state: FacesState) => void;
}) {
  const t = useStrings();
  const { collapsed, corner } = state;
  const button = useRef<HTMLButtonElement>(null);
  // The pressed button is replaced by its opposite: focus goes to that one. Not on opening, when Back has the focus.
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    button.current?.focus();
  }, [collapsed]);
  const toggle = () => {
    pressed.current = true;
    onChange({ ...state, collapsed: !collapsed });
  };
  return (
    <div
      role="group"
      aria-label={t.faces}
      data-faces-panel=""
      data-corner={corner}
      className={`${styles.panel} ${collapsed ? styles.collapsed : ""}`}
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
            <span className={styles.title}>{t.faces}</span>
            <button key="hide" ref={button} type="button" className={styles.button} data-action="hide-faces" onClick={toggle}>
              {t.hideFaces}
            </button>
          </div>
          {/* Mounted only while the faces show, so hidden faces ask for no video. */}
          <Tiles controller={controller} participants={participants} faces />
        </>
      )}
    </div>
  );
}
