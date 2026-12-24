import type { ReactNode } from "react";
import { useStrings } from "~/features/shell/use-strings";
import { CONTRACT_VERSION } from "~/lib/surface-info";

/**
 * The page at `/social` (plan R6): headed "Sefaria Rooms" from the shell's strings (spec 103), then the feed (spec 015) as
 * children. `main` keeps the SurfaceHost contract version the surface was built for as `data-contract-version`, for developers.
 */
export function FeedPage({ children }: { children?: ReactNode }) {
  const t = useStrings();
  return (
    <main data-contract-version={CONTRACT_VERSION}>
      <h1>{t.pageTitle}</h1>
      {children}
    </main>
  );
}
