import type { ReactNode } from "react";
import { CONTRACT_VERSION, SURFACE } from "~/lib/surface-info";
import kit from "~/ui/kit.module.css";

export function FeedPage({ children }: { children?: ReactNode }) {
  return (
    <main data-surface-id={SURFACE.id} data-contract={CONTRACT_VERSION}>
      <h1 className={kit.visuallyHidden}>{SURFACE.name}</h1>
      {children}
    </main>
  );
}
