import { useEffect, useMemo, useRef } from "react";
import {
  segmentRangeLayerIdSchema,
  segmentRangeLayerSchema,
  type SegmentRangeLayer,
  type SegmentRangeMark,
  type SurfaceHost,
} from "@sefaria-social/host-contract";
import { useHost } from "~/features/host/host-context";
import { useRoomSession, useSessionState } from "~/features/session/use-room-session";
import { marksOf } from "./highlights";

const LAYER_ID = segmentRangeLayerIdSchema.parse("social.highlights");

/** The readers already told that their range layer does not work, so that coming into a room again does not tell them again. */
const told = new WeakSet<SurfaceHost>();

/**
 * The reader's range layer, set only when the marks changed. A reader that throws, or hands back something else than a layer, is
 * told to `invalid` and asked for nothing more; what it drew before is taken away.
 */
function openLayer(segments: NonNullable<SurfaceHost["reader"]["segments"]>, invalid: () => void) {
  let layer: SegmentRangeLayer | null = null;
  let shown = "[]";
  const attempt = (call: () => void) => {
    try {
      call();
      return true;
    } catch {
      invalid();
      return false;
    }
  };
  const dispose = () => {
    const open = layer;
    layer = null;
    if (open) attempt(() => open.dispose());
  };
  attempt(() => {
    const made = segments.ranges!(LAYER_ID);
    if (segmentRangeLayerSchema.safeParse(made).success) layer = made;
    else invalid();
  });
  return {
    show(marks: SegmentRangeMark[]) {
      const next = JSON.stringify(marks);
      if (!layer || next === shown) return;
      shown = next;
      if (!attempt(() => layer!.set(marks))) dispose();
    },
    dispose,
  };
}

/**
 * The words the others in the room selected, marked in the viewer's reader (spec 112), through SurfaceHost 1.4
 * `reader.segments.ranges`. Renders nothing: the reader draws, and decides whether the words or the whole segment is marked. On an
 * older reader it does nothing. Rendered beside SegmentPresence (FollowBar.tsx), and needs nothing from it.
 */
export function SegmentHighlights({ roomId }: { roomId: string }) {
  const host = useHost();
  const state = useSessionState(useRoomSession(roomId));
  const marks = useMemo(() => (state ? marksOf(state) : []), [state]);
  const layer = useRef<ReturnType<typeof openLayer> | null>(null);

  // A layer for each room, so that nothing of one room is ever left in another's.
  useEffect(() => {
    const segments = host?.reader.segments;
    if (!host || !segments?.ranges) return;
    const open = openLayer(segments, () => {
      if (told.has(host)) return;
      told.add(host);
      host.report({ kind: "error", name: "segment_ranges_invalid" });
    });
    layer.current = open;
    return () => {
      layer.current = null;
      open.dispose();
    };
  }, [host, roomId]);

  // After the effect above, and again whenever it ran: a new layer gets its marks at once.
  useEffect(() => layer.current?.show(marks), [marks, host, roomId]);
  return null;
}
