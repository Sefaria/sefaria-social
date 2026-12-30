// What the viewer has selected in the reader's text, for the session client to share with the room (spec 112): positions as the
// reader reports them (SurfaceHost 1.4 `reader.selection`), never the words, and never read from the page.
import { segmentSelectionSchema, type SurfaceHost } from "@sefaria-social/host-contract";
import type { SelectionSource } from "@sefaria-social/session";

/**
 * The reader's selection, or null on a reader that lacks either half of 1.4: who cannot see the others' highlights shares none
 * (AC-009). An answer that breaks the contract, or a reader that throws, counts as nothing selected and is reported once.
 */
export function selectionSource(host: SurfaceHost): SelectionSource | null {
  const { selection, segments } = host.reader;
  if (!selection || !segments?.ranges) return null;
  let reported = false;
  const invalid = () => {
    if (!reported) host.report({ kind: "error", name: "selection_invalid" });
    reported = true;
  };
  return {
    get() {
      try {
        const now = segmentSelectionSchema.safeParse(selection.get());
        if (now.success) return now.data;
      } catch {
        /* reported below */
      }
      invalid();
      return null;
    },
    subscribe(cb) {
      try {
        return selection.subscribe(cb);
      } catch {
        invalid();
        return () => undefined;
      }
    },
  };
}
