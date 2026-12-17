import {
  startTransition,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { segmentLayerIdSchema, segmentRefsSchema, type SegmentLayer } from "@sefaria-social/host-contract";
import { useHost } from "~/features/host/host-context";
import { useRoomController, useRoomSession, useSessionState } from "~/features/session/use-room-session";
import { useStrings } from "~/features/shell/use-strings";
import { initialsOf, toneOf } from "~/ui/Avatar";
import kit from "~/ui/kit.module.css";
import { circlesBySegment, MAX_CIRCLES, MAX_CIRCLES_AT_START, type Circle, type SegmentCircles } from "./places";
import styles from "./segment-presence.module.css";

const LAYER_ID = segmentLayerIdSchema.parse("social.presence");
const NO_CIRCLES = new Map<string, SegmentCircles>();
/** The popover's distance from its circle, and from the edge of the screen. */
const POPOVER_GAP = 6;
const POPOVER_EDGE = 8;
/** A circle's move from one verse to another (spec 072 AC-006). */
const GLIDE_MS = 280;
const GLIDE_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** A circle that left the page this long ago or less glides to where it is now; older, the person arrives afresh. */
const GLIDE_WINDOW_MS = 1500;
/** Where each person's circle last was on the screen, and when it left (by person: a move is one circle leaving, one arriving). */
const lastSeen = new Map<string, { left: number; top: number; at: number }>();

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
 * Circles beside the verses people in the room are reading (spec 068), in the room's reader context: rendered by the follow bar.
 * On a reader with SurfaceHost 1.3 `reader.segments` it opens the decoration layer `social.presence`, sets it to the segments
 * where someone is (spec 067's places, grouped by ./places.ts), and renders each segment's circles through a portal into the
 * element the reader hands over — one React root, no reading of the reader's markup. On an older reader it renders nothing.
 *
 * Spec 072: on a reader that offers the `inline-start` slot (SurfaceHost 1.4 `reader.segments.slots`) the circles are at the
 * start of the verse, on the side its own text starts from: 24px, the person's initials on their colour, stacked down the
 * margin, gliding when the person reads on. On a 1.3 reader they stay spec 068's 16px marks after the verse.
 */
export function SegmentPresence({ roomId }: { roomId: string }) {
  const host = useHost();
  const segments = host?.reader.segments;
  // The member is checked, never the contract's minor number (PLAN 4.2).
  const atStart = Array.isArray(segments?.slots) && segments.slots.includes("inline-start");
  const state = useSessionState(useRoomSession(roomId));
  const { controller } = useRoomController();
  const [store] = useState(createSlotStore);
  const slots = useSyncExternalStore(store.subscribe, store.get, store.get);
  const layer = useRef<SegmentLayer | null>(null);
  // Room updates are not urgent: they never hold up the reader's scrolling (spec 068 notes).
  const [bySegment, setBySegment] = useState(NO_CIRCLES);
  useEffect(() => {
    const next = state ? circlesBySegment(state, atStart ? MAX_CIRCLES_AT_START : MAX_CIRCLES) : NO_CIRCLES;
    startTransition(() => setBySegment(next));
  }, [state, atStart]);
  // Which circle's popover is open: the person and the slot it was opened from (the same verse can show in two panels). The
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
        slot: atStart ? "inline-start" : "inline-end",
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
  }, [segments, store, host, atStart]);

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
          ? createPortal(
              <Circles
                seg={seg}
                large={atStart}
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
  large,
  openId,
  onOpen,
  register,
}: {
  seg: SegmentCircles;
  /** In the slot at the start of the verse (spec 072): 24px, initials on the person's colour. */
  large: boolean;
  openId: string | null;
  onOpen: (circle: Circle) => void;
  register: (id: string, button: HTMLButtonElement | null) => void;
}) {
  const t = useStrings();
  return (
    <span className={styles.circles} data-size={large ? "large" : "small"}>
      {seg.circles.map((c) => (
        <CircleButton
          key={c.id}
          circle={c}
          large={large}
          open={openId === c.id}
          onOpen={onOpen}
          register={register}
          name={c.name || t.someone}
        />
      ))}
      {seg.more > 0 && (
        <span className={styles.more} data-more="">
          <span aria-hidden="true">+{seg.more}</span>
          <span className={kit.visuallyHidden}>{t.moreReading(seg.more)}</span>
        </span>
      )}
    </span>
  );
}

function CircleButton({
  circle: c,
  large,
  open,
  onOpen,
  register,
  name,
}: {
  circle: Circle;
  large: boolean;
  open: boolean;
  onOpen: (circle: Circle) => void;
  register: (id: string, button: HTMLButtonElement | null) => void;
  name: string;
}) {
  const t = useStrings();
  const button = useRef<HTMLButtonElement | null>(null);
  // Spec 072 AC-006: a person who reads on is one circle leaving and one arriving; the new one starts where the old one was.
  useLayoutEffect(() => {
    const el = button.current;
    if (!el || !large) return;
    glideFrom(el, lastSeen.get(c.id));
    return () => {
      const r = el.getBoundingClientRect();
      lastSeen.set(c.id, { left: r.left, top: r.top, at: Date.now() });
    };
    // once per circle: it is keyed by the person, in one slot
  }, [c.id, large]);
  return (
    <button
      ref={(b) => {
        button.current = b;
        register(c.id, b);
        return () => register(c.id, null);
      }}
      type="button"
      className={styles.circle}
      style={large ? ({ "--tone": toneOf(c.id) } as CSSProperties) : undefined}
      data-circle={c.id}
      data-away={c.away || undefined}
      data-leads={c.leads || undefined}
      aria-label={t.circleLabel(name, c.ref, c.followers, c.away)}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => onOpen(c)}
    >
      <span aria-hidden="true">{large ? initialsOf(c.name ?? "") : initialOf(name)}</span>
      {c.followers > 0 && (
        <span className={styles.followers} data-followers="" aria-hidden="true">
          +{c.followers}
        </span>
      )}
    </button>
  );
}

/**
 * Starts `el` from where this person's circle last was and lets it travel to its own place (first, last, invert, play, on the
 * `translate` property). Nothing happens when they were not on the page a moment ago, when nothing moved, when the viewer
 * prefers reduced motion, or where the browser has no `animate`.
 */
export function glideFrom(el: HTMLElement, from: { left: number; top: number; at: number } | undefined): boolean {
  if (!from || Date.now() - from.at > GLIDE_WINDOW_MS || typeof el.animate !== "function") return false;
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  const now = el.getBoundingClientRect();
  const dx = Math.round(from.left - now.left);
  const dy = Math.round(from.top - now.top);
  if (dx === 0 && dy === 0) return false;
  // it was here already: no fade-in on top of the move
  el.setAttribute("data-glide", "");
  el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }], { duration: GLIDE_MS, easing: GLIDE_EASING });
  return true;
}

/** The first letter of a name (a whole character, for Hebrew and anything outside the basic plane). */
function initialOf(name: string): string {
  return (Array.from(name.trim())[0] ?? "?").toLocaleUpperCase();
}

/**
 * A circle's popover (spec 068 AC-005): a `<dialog>` opened with showModal(), placed beside the circle; the person, their place and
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
    const height = d.offsetHeight;
    const width = d.offsetWidth;
    const below = r.bottom + POPOVER_GAP;
    const top = below + height + POPOVER_EDGE <= window.innerHeight ? below : r.top - POPOVER_GAP - height;
    d.style.top = `${Math.round(Math.max(POPOVER_EDGE, top))}px`;
    // Towards the middle of the screen from the circle (a circle at the start of a verse is at the left of an English text and
    // the right of a Hebrew one; spec 068's is at the other end), and never past an edge.
    const towardsRight = r.left + r.width / 2 < window.innerWidth / 2;
    const left = towardsRight ? r.left : r.right - width;
    d.style.left = `${Math.round(Math.min(Math.max(POPOVER_EDGE, left), Math.max(POPOVER_EDGE, window.innerWidth - width - POPOVER_EDGE)))}px`;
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
