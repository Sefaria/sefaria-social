import {
  startTransition,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import type { createPortal } from "react-dom";
import { segmentLayerIdSchema, segmentRefsSchema, type SegmentLayer } from "@sefaria-social/host-contract";
import { useHost } from "~/features/host/host-context";
import { useRoomController, useRoomSession, useSessionState } from "~/features/session/use-room-session";
import { useStrings } from "~/features/shell/use-strings";
import { toneOf } from "~/ui/Avatar";
import kit from "~/ui/kit.module.css";
import { circlesBySegment, type Circle, type SegmentCircles } from "./places";
import styles from "./segment-presence.module.css";

const LAYER_ID = segmentLayerIdSchema.parse("social.presence");
const NO_CIRCLES = new Map<string, SegmentCircles>();
/** The popover's distance from its circle, and from the edge of the screen. */
const POPOVER_GAP = 6;
const POPOVER_EDGE = 8;

/** The elements the reader handed the layer, by segment (outside React: the reader calls mount and cleanup on its own time). */
function createSlotStore() {
  let slots: { key: number; el: HTMLElement; ref: string }[] = [];
  let next = 0;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((cb) => cb());
  return {
    get: () => slots,
    subscribe(cb: () => void) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    add(el: HTMLElement, ref: string) {
      slots = [...slots, { key: next++, el, ref }];
      emit();
    },
    remove(el: HTMLElement) {
      slots = slots.filter((s) => s.el !== el);
      emit();
    },
  };
}

/**
 * Circles beside the verses people in the room are reading (spec 068), and beside those where they selected words, with a mark
 * (spec 112), in the room's reader context: rendered by the follow bar.
 * On a reader with SurfaceHost 1.3 `reader.segments` it opens the decoration layer `social.presence`, sets it to the segments
 * where someone is or highlights (grouped by ./places.ts), and renders each segment's circles through a portal into the
 * element the reader hands over — one React root, no reading of the reader's markup. On an older reader it renders nothing.
 * It is in a lazy chunk (spec 112), so `portal`, react-dom's createPortal, comes from the entry (FollowBar.tsx).
 */
export function SegmentPresence({ roomId, portal }: { roomId: string; portal: typeof createPortal }) {
  const host = useHost();
  const segments = host?.reader.segments;
  const state = useSessionState(useRoomSession(roomId));
  const { controller } = useRoomController();
  const [store] = useState(createSlotStore);
  const slots = useSyncExternalStore(store.subscribe, store.get, store.get);
  const layer = useRef<SegmentLayer | null>(null);
  // Room updates are not urgent: they never hold up the reader's scrolling (spec 068 notes).
  const [bySegment, setBySegment] = useState(NO_CIRCLES);
  useEffect(() => {
    const next = state ? circlesBySegment(state) : NO_CIRCLES;
    startTransition(() => setBySegment(next));
  }, [state]);
  // Which circle's popover is open: the person and the slot it was opened from (the same verse can show in two panels, and one
  // person can have circles beside several verses; beside one verse they have one, so the two together name a circle). The
  // button itself is looked up when it is needed: the reader may have drawn the verse again since.
  const [open, setOpen] = useState<{ id: string; slot: number } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    if (!segments || !host) return;
    // What the reader hands back is checked like anything that crosses the contract: a reader that breaks it costs the circles
    // and one report, never the room window (the rule spec 036 set for ui.chrome).
    let reported = false;
    const invalid = () => {
      if (reported) return;
      reported = true;
      host.report({ kind: "error", name: "segment_layer_invalid" });
    };
    let l: SegmentLayer | null = null;
    try {
      const made: unknown = segments.layer(LAYER_ID, {
        slot: "inline-end",
        mount(el: unknown, ref: unknown) {
          if (!(el instanceof HTMLElement) || typeof ref !== "string") {
            invalid();
            return () => {};
          }
          store.add(el, ref);
          return () => store.remove(el);
        },
      });
      if (isLayer(made)) l = made;
      else invalid();
    } catch {
      invalid();
    }
    if (!l) return;
    const made = l;
    layer.current = made;
    return () => {
      layer.current = null;
      made.dispose();
    };
  }, [segments, store, host]);

  const refsKey = useMemo(() => JSON.stringify([...bySegment.keys()]), [bySegment]);
  useEffect(() => {
    // Places were checked when they arrived (spec 067); checked again here as what crosses to the reader.
    const refs = segmentRefsSchema.safeParse((JSON.parse(refsKey) as string[]).slice(0, 500));
    layer.current?.set(refs.success ? refs.data : []);
  }, [refsKey, segments]);

  // A circle whose person moved or left, or whose verse the reader took away, takes its popover with it — for good: it does
  // not come back by itself when the person returns.
  const openSlot = open ? slots.find((s) => s.key === open.slot) : undefined;
  const openCircle = open && openSlot ? bySegment.get(openSlot.ref)?.circles.find((c) => c.id === open.id) : undefined;
  if (open && !openCircle) setOpen(null);
  const buttonOf = (slot: number, id: string) => buttons.current.get(buttonKey(slot, id));

  if (!segments) return null;
  return (
    <>
      {slots.map(({ key, el, ref }) => {
        const seg = bySegment.get(ref);
        return seg
          ? portal(
              <Circles
                seg={seg}
                openId={open && openCircle && open.slot === key ? open.id : null}
                onOpen={(circle) => setOpen({ id: circle.id, slot: key })}
                register={(id, button) => {
                  if (button) buttons.current.set(buttonKey(key, id), button);
                  else buttons.current.delete(buttonKey(key, id));
                }}
              />,
              el,
              // a stable key: a verse leaving the page does not redraw the circles of the verses after it
              String(key),
            )
          : null;
      })}
      {open && openCircle && (
        <Popover
          key={buttonKey(open.slot, open.id)}
          circle={openCircle}
          opener={() => buttonOf(open.slot, open.id) ?? null}
          onClose={() => {
            setOpen(null);
            const opener = buttonOf(open.slot, open.id);
            if (opener?.isConnected) opener.focus();
          }}
          onFollow={() => {
            controller?.pick(open.id);
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

const buttonKey = (slot: number, id: string) => `${slot}\u0000${id}`;

/** Is this what `segments.layer()` promises: something to set and to dispose? */
function isLayer(x: unknown): x is SegmentLayer {
  if (typeof x !== "object" || x === null) return false;
  const l = x as { set?: unknown; dispose?: unknown };
  return typeof l.set === "function" && typeof l.dispose === "function";
}

function Circles({
  seg,
  openId,
  onOpen,
  register,
}: {
  seg: SegmentCircles;
  openId: string | null;
  onOpen: (circle: Circle) => void;
  register: (id: string, button: HTMLButtonElement | null) => void;
}) {
  const t = useStrings();
  return (
    <span className={styles.circles}>
      {seg.circles.map((c) => {
        const name = c.name || t.someone;
        return (
          <button
            key={c.id}
            ref={(b) => {
              register(c.id, b);
              return () => register(c.id, null);
            }}
            type="button"
            className={styles.circle}
            data-circle={c.id}
            data-away={c.away || undefined}
            data-leads={c.leads || undefined}
            data-highlighting={c.highlighting || undefined}
            // the colour of their marks on the words (./highlights.ts)
            style={c.highlighting ? ({ "--circle-tone": toneOf(c.id) } as CSSProperties) : undefined}
            aria-label={t.circleLabel(name, c.ref, c.followers, c.away, c.highlighting)}
            aria-haspopup="dialog"
            aria-expanded={openId === c.id}
            onClick={() => onOpen(c)}
          >
            <span aria-hidden="true">{initialOf(name)}</span>
            {c.followers > 0 && (
              <span className={styles.followers} data-followers="" aria-hidden="true">
                +{c.followers}
              </span>
            )}
          </button>
        );
      })}
      {seg.more > 0 && (
        <span className={styles.more} data-more="">
          <span aria-hidden="true">+{seg.more}</span>
          <span className={kit.visuallyHidden}>{t.moreHere(seg.more, seg.moreHighlight)}</span>
        </span>
      )}
    </span>
  );
}

/** The first letter of a name (a whole character, for Hebrew and anything outside the basic plane). */
function initialOf(name: string): string {
  return (Array.from(name.trim())[0] ?? "?").toLocaleUpperCase();
}

/**
 * A circle's popover (spec 068 AC-005): a `<dialog>` opened with showModal(), placed beside the circle; the person, the verse and
 * Follow. Nothing moves until Follow. Escape, or a click outside it, closes it and returns focus to the circle.
 */
function Popover({
  circle,
  opener,
  onClose,
  onFollow,
}: {
  circle: Circle;
  /** The circle's button as it is now, if it is still on the page. */
  opener: () => HTMLButtonElement | null;
  onClose: () => void;
  onFollow: () => void;
}) {
  const t = useStrings();
  const ref = useRef<HTMLDialogElement>(null);
  const name = circle.name || t.someone;
  const openerNow = useRef(opener);
  useEffect(() => {
    openerNow.current = opener;
  });
  useEffect(() => {
    const d = ref.current;
    const from = openerNow.current();
    if (!d || !from?.isConnected) return;
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
    // Beside the circle, and always on the screen: below it, or above when there is no room below.
    const r = from.getBoundingClientRect();
    const rtl = getComputedStyle(from).direction === "rtl";
    const height = d.offsetHeight;
    const below = r.bottom + POPOVER_GAP;
    const top = below + height + POPOVER_EDGE <= window.innerHeight ? below : r.top - POPOVER_GAP - height;
    d.style.top = `${Math.round(Math.max(POPOVER_EDGE, top))}px`;
    if (rtl) d.style.left = `${Math.max(POPOVER_EDGE, Math.round(r.left))}px`;
    else d.style.right = `${Math.max(POPOVER_EDGE, Math.round(window.innerWidth - r.right))}px`;
    d.querySelector<HTMLButtonElement>("button[data-action=follow]")?.focus();
    return () => {
      if (typeof d.close === "function" && d.open) d.close();
    };
    // Opened once, for the circle it was opened from (the parent keys it by that circle).
  }, []);
  // Close the dialog before the caller returns focus: while it is modal, the circle cannot take focus.
  const close = () => {
    const d = ref.current;
    if (d && typeof d.close === "function" && d.open) d.close();
    onClose();
  };
  return (
    <dialog
      ref={ref}
      className={styles.popover}
      data-presence-popover=""
      aria-label={name}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e: KeyboardEvent<HTMLDialogElement>) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
      // a click on the backdrop lands on the dialog itself
      onClick={(e: MouseEvent<HTMLDialogElement>) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className={styles.popoverBody}>
        <bdi dir="auto" className={styles.popoverName}>
          {name}
        </bdi>
        <bdi dir="auto" className={styles.popoverPlace}>
          {circle.ref}
        </bdi>
        <button type="button" className={`${kit.button} ${kit.primary} ${kit.small}`} data-action="follow" onClick={onFollow}>
          {t.follow}
        </button>
      </div>
    </dialog>
  );
}
