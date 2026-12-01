import {
  startTransition,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { segmentLayerIdSchema, segmentRefsSchema, type SegmentLayer } from "@sefaria-social/host-contract";
import { useHost } from "~/features/host/host-context";
import { useRoomController, useRoomSession, useSessionState } from "~/features/session/use-room-session";
import { useStrings } from "~/features/shell/use-strings";
import kit from "~/ui/kit.module.css";
import { circlesBySegment, type Circle, type SegmentCircles } from "./places";
import styles from "./segment-presence.module.css";

const LAYER_ID = segmentLayerIdSchema.parse("social.presence");
const NO_CIRCLES = new Map<string, SegmentCircles>();

/** The elements the reader handed the layer, by segment (outside React: the reader calls mount and cleanup on its own time). */
function createSlotStore() {
  let slots: { el: HTMLElement; ref: string }[] = [];
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((cb) => cb());
  return {
    get: () => slots,
    subscribe(cb: () => void) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    add(el: HTMLElement, ref: string) {
      slots = [...slots, { el, ref }];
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
 */
export function SegmentPresence({ roomId }: { roomId: string }) {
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
  const [open, setOpen] = useState<{ circle: Circle; opener: HTMLButtonElement } | null>(null);

  useEffect(() => {
    if (!segments) return;
    const l = segments.layer(LAYER_ID, {
      slot: "inline-end",
      mount(el, ref) {
        store.add(el, ref);
        return () => store.remove(el);
      },
    });
    layer.current = l;
    return () => {
      layer.current = null;
      l.dispose();
    };
  }, [segments, store]);

  const refsKey = useMemo(() => JSON.stringify([...bySegment.keys()]), [bySegment]);
  useEffect(() => {
    // Places were checked when they arrived (spec 067); checked again here as what crosses to the reader.
    const refs = segmentRefsSchema.safeParse((JSON.parse(refsKey) as string[]).slice(0, 500));
    layer.current?.set(refs.success ? refs.data : []);
  }, [refsKey, segments]);

  // A circle whose person moved or left takes its popover with it.
  const openStill = open && bySegment.get(open.circle.ref)?.circles.some((c) => c.id === open.circle.id) ? open : null;

  if (!segments) return null;
  return (
    <>
      {slots.map(({ el, ref }) => {
        const seg = bySegment.get(ref);
        return seg
          ? createPortal(
              <Circles
                seg={seg}
                openId={openStill?.circle.id ?? null}
                onOpen={(circle, opener) => setOpen({ circle, opener })}
              />,
              el,
            )
          : null;
      })}
      {openStill && (
        <Popover
          circle={openStill.circle}
          opener={openStill.opener}
          onClose={() => {
            openStill.opener.focus();
            setOpen(null);
          }}
          onFollow={() => {
            controller?.pick(openStill.circle.id);
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

function Circles({
  seg,
  openId,
  onOpen,
}: {
  seg: SegmentCircles;
  openId: string | null;
  onOpen: (circle: Circle, opener: HTMLButtonElement) => void;
}) {
  const t = useStrings();
  return (
    <span className={styles.circles}>
      {seg.circles.map((c) => {
        const name = c.name || t.someone;
        return (
          <button
            key={c.id}
            type="button"
            className={styles.circle}
            data-circle={c.id}
            data-away={c.away || undefined}
            data-leads={c.leads || undefined}
            aria-label={t.circleLabel(name, c.ref, c.followers, c.away)}
            aria-haspopup="dialog"
            aria-expanded={openId === c.id}
            onClick={(e: MouseEvent<HTMLButtonElement>) => onOpen(c, e.currentTarget)}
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
        <span className={styles.more} data-more="" title={t.moreReading(seg.more)}>
          +{seg.more}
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
  opener: HTMLButtonElement;
  onClose: () => void;
  onFollow: () => void;
}) {
  const t = useStrings();
  const ref = useRef<HTMLDialogElement>(null);
  const name = circle.name || t.someone;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const r = opener.getBoundingClientRect();
    const rtl = getComputedStyle(opener).direction === "rtl";
    d.style.top = `${Math.round(r.bottom + 6)}px`;
    if (rtl) d.style.left = `${Math.max(8, Math.round(r.left))}px`;
    else d.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
    d.querySelector<HTMLButtonElement>("button[data-action=follow]")?.focus();
    return () => {
      if (typeof d.close === "function" && d.open) d.close();
    };
  }, [opener]);
  return (
    <dialog
      ref={ref}
      className={styles.popover}
      data-presence-popover=""
      aria-label={name}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e: KeyboardEvent<HTMLDialogElement>) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
      // a click on the backdrop lands on the dialog itself
      onClick={(e: MouseEvent<HTMLDialogElement>) => {
        if (e.target === e.currentTarget) onClose();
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
