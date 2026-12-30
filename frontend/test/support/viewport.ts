// A viewport width for jsdom, which does no layout and has no window.matchMedia (S10 R13.7). stubViewport installs a
// matchMedia that answers width queries for the given width, and setViewportWidth changes it later and tells every
// listener whose answer changed, as a browser does on resize or rotation.
//
// Only `min-width` and `max-width` in px are evaluated, joined with `and` and separated by commas; the media types
// `all`, `screen` and `only` match. Any other feature, for example `(pointer: coarse)` or `prefers-color-scheme`,
// doesn't match, which is jsdom's honest answer for a desktop-less test runner.
type Listener = (event: MediaQueryListEvent) => void;
interface Entry {
  readonly list: MediaQueryList;
  readonly listeners: Set<Listener>;
  matches: boolean;
}
let width: number = 1024;
const entries: Entry[] = [];
const original: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(window, "matchMedia");
function clauseMatches(clause: string): boolean {
  const text: string = clause.trim().toLowerCase();
  if (text === "" || text === "all" || text === "screen" || text === "only screen") return true;
  const feature: RegExpMatchArray | null = /^\(\s*(min|max)-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/.exec(text);
  if (feature === null) return false;
  const limit: number = Number(feature[2]);
  return feature[1] === "min" ? width >= limit : width <= limit;
}
/** Whether `query` matches at the current stub width. */
export function mediaMatches(query: string): boolean {
  return query.split(",").some((alternative: string) => alternative.split(/\band\b/).every(clauseMatches));
}
function matchMedia(query: string): MediaQueryList {
  const listeners: Set<Listener> = new Set<Listener>();
  let matches: boolean = mediaMatches(query);
  const list = {
    media: query,
    get matches(): boolean {
      return matches;
    },
    onchange: null,
    addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
    // The deprecated pair, which some libraries still call.
    addListener: (listener: Listener) => listeners.add(listener),
    removeListener: (listener: Listener) => listeners.delete(listener),
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;
  entries.push({
    list,
    listeners,
    get matches(): boolean {
      return matches;
    },
    set matches(value: boolean) {
      matches = value;
    },
  });
  return list;
}
/** Installs the matchMedia stub at `initialWidth` CSS px. Call restoreViewport afterwards. */
export function stubViewport(initialWidth: number): void {
  width = initialWidth;
  entries.length = 0;
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: matchMedia });
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: initialWidth });
}
/** Changes the width and notifies each query whose answer changed. Wrap in act() when React is listening. */
export function setViewportWidth(newWidth: number): void {
  width = newWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: newWidth });
  for (const entry of entries) {
    const matches: boolean = mediaMatches(entry.list.media);
    if (matches === entry.matches) continue;
    entry.matches = matches;
    const event = { matches, media: entry.list.media } as MediaQueryListEvent;
    for (const listener of Array.from(entry.listeners)) listener(event);
    entry.list.onchange?.call(entry.list, event);
  }
}
/** Puts jsdom's window back: no matchMedia, and the default 1024 px innerWidth. */
export function restoreViewport(): void {
  entries.length = 0;
  if (original === undefined) {
    Reflect.deleteProperty(window, "matchMedia");
  } else {
    Object.defineProperty(window, "matchMedia", original);
  }
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
}
