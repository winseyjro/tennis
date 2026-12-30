// Whether a media query matches, kept in step with the viewport (S10 R13.7). The navigation layout is chosen in
// script rather than with CSS display utilities, so the page holds exactly one "Main" navigation landmark at a time.
import { useCallback, useMemo, useSyncExternalStore } from "react";

export function useMediaQuery(query: string): boolean {
  // null where there is no layout to query, such as a prerender or a test runner without a viewport stub.
  const list: MediaQueryList | null = useMemo(
    () => (typeof window === "undefined" || typeof window.matchMedia !== "function" ? null : window.matchMedia(query)),
    [query],
  );
  const subscribe = useCallback(
    (onChange: () => void): (() => void) => {
      if (list === null) return () => undefined;
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [list],
  );
  const getSnapshot = useCallback((): boolean => list?.matches ?? false, [list]);
  // Without a viewport the answer is "no match", which gives the mobile-first phone layout.
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
