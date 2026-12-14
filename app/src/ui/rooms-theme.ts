// Page and floating room controls share one preference. No reader theme changes.
const key = "sefaria.rooms.theme";
type Mode = "light" | "dark";
const listeners = new Set<() => void>();
let mode: Mode = "dark";
try {
  if (typeof localStorage !== "undefined" && localStorage.getItem(key) === "light") mode = "light";
} catch {
  /* Private browsing. */
}
export const roomsTheme = () => mode;
export function observeTheme(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function toggleTheme() {
  mode = mode === "dark" ? "light" : "dark";
  try {
    localStorage.setItem(key, mode);
  } catch {
    /* Remains available for this visit. */
  }
  listeners.forEach((fn) => fn());
}
