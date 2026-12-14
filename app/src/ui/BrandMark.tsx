import type { HTMLAttributes } from "react";
import brand from "./brand.module.css";

export function BrandMark(lang: Pick<HTMLAttributes<HTMLElement>, "lang" | "dir">) {
  return <span {...lang} role="img" aria-label="Sefaria Rooms" className={brand.lockup} />;
}
