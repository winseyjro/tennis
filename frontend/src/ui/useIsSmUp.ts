// Whether the viewport is at Tailwind's `sm` breakpoint (40rem = 640px) or wider.
// Why a hook and not CSS alone: the Court_Finder must not render rows it hides on phones, because hidden rows that
// stay focusable or in the accessibility tree break keyboard and screen reader use. Rendering only the visible rows
// keeps the DOM honest, and a media query is the one thing jsdom tests can stub (test/support/viewport.ts).
import { useSyncExternalStore } from "react";

const SM_UP = "(min-width: 640px)";

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query: MediaQueryList = window.matchMedia(SM_UP);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

// Without matchMedia (jsdom's default, or a very old browser) the roomy layout is the safe one: every row stays
// reachable with no extra button.
function current(): boolean {
  return typeof window.matchMedia !== "function" || window.matchMedia(SM_UP).matches;
}

export function useIsSmUp(): boolean {
  return useSyncExternalStore(subscribe, current, () => true);
}
