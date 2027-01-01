// The Court_Finder (S17 D8 to D12): one search box that takes a postcode (nearest first), a park or area name, or
// "Use my location", a Result_List and the chosen courts as chips. The list is responsive: on phones the first 3 rows
// then a "Show N more" button (no inner scroll box, so swipes scroll the page); from `sm` up a scroll window about
// 3 rows tall with a 4th part visible as a scroll hint. It replaces CourtPicker.
// Why: "Use my location" is temporarily disabled (S17 R7.10/R7.11). Restore the lines marked LOCATION with the button.
// The typed text and any coordinates live in component state only (R11.1).
import type { CourtView } from "@tennis/api-contracts";
// LOCATION: import { MapPin } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { Alert } from "../../../ui/Alert";
import { Button } from "../../../ui/Button";
import { ERROR } from "../../../ui/fieldStyles";
import { TextField } from "../../../ui/TextField";
import { useIsSmUp } from "../../../ui/useIsSmUp";
import { searchCourts } from "../model/courtSearch";
import { sortByDistance, type GeoPoint } from "../model/geo";
import { loadOutcodes, originFor, type OriginResult, type OutcodeTable } from "../model/loadOutcodes";
import { parseOutcode } from "../model/outcode";
import type { Problem } from "../model/validate";
import { CourtFinderRow } from "./CourtFinderRow";
import { SelectedCourts } from "./SelectedCourts";

export interface CourtFinderProps {
  readonly courts: readonly CourtView[];
  readonly value: ReadonlySet<string>;
  readonly onChange: (courts: ReadonlySet<string>) => void;
  /** validate's problems for the whole state; the finder shows the ones about courts. */
  readonly problems: readonly Problem[];
  /** `limits.maxCourts` from GET /courts. */
  readonly maxCourts: number;
}

/** sm and up: 3 rows (a row is ~78px plus an 8px gap) with the 4th part visible as a scroll hint. No smooth scrolling. */
const LIST_WINDOW = "max-h-[19rem] overflow-y-auto p-1";
/** Phones: rows shown before "Show N more". */
const PHONE_ROWS = 3;
/** `undefined` while loading, "failed" if the chunk couldn't load (R7.14). */
type TableState = OutcodeTable | "failed" | undefined;
interface Row {
  readonly court: CourtView;
  readonly miles?: number;
}
interface Listing {
  readonly rows: readonly Row[];
  /** The live region's text (R7.9). */
  readonly status: string;
  readonly notice?: string;
}

const plural = (n: number): string => `${n} ${n === 1 ? "court" : "courts"}`;

function nearest(courts: readonly CourtView[], origin: GeoPoint, where: string): Listing {
  return { rows: sortByDistance(courts, origin), status: `${plural(courts.length)} ${where}` };
}

/** What to show for the typed text, the table and the device position (D8). */
function listing(courts: readonly CourtView[], query: string, table: TableState, here: GeoPoint | undefined): Listing {
  const q: string = query.trim();
  let notice: string | undefined;
  if (parseOutcode(q) !== undefined) {
    if (table === undefined) return { rows: [], status: "Loading postcodes…" };
    if (table === "failed") {
      notice = "Postcode search isn't available. Try a park or area name.";
    } else {
      const found: OriginResult | undefined = originFor(q, table);
      if (found?.kind === "found") return nearest(courts, found.origin, `near ${found.outcode}`);
      return { rows: [], status: "We only know London postcodes. Try a park or area name." };
    }
  }
  if (q.length >= 2) {
    const hits: readonly CourtView[] = searchCourts(courts, q);
    const status: string = hits.length === 0 ? `No courts match '${q}'.` : `${plural(hits.length)} matching '${q}'`;
    return { rows: hits.map((court: CourtView): Row => ({ court })), status, notice };
  }
  if (here !== undefined) return nearest(courts, here, "near you");
  return { rows: courts.map((court: CourtView): Row => ({ court })), status: plural(courts.length), notice };
}

function courtsMessage(problems: readonly Problem[]): string | undefined {
  for (const problem of problems) {
    if (problem.code === "noCourts") return "Pick at least one court";
    if (problem.code === "tooManyCourts") return `Pick up to ${problem.max} courts`;
  }
  return undefined;
}

export function CourtFinder({ courts, value, onChange, problems, maxCourts }: CourtFinderProps): ReactElement {
  const [query, setQuery] = useState<string>("");
  const listRef = useRef<HTMLDivElement>(null);
  const smUp: boolean = useIsSmUp();
  const [table, setTable] = useState<TableState>(undefined);
  const [here, setHere] = useState<GeoPoint | undefined>(undefined);
  // LOCATION: const [locationFailed, setLocationFailed] = useState<boolean>(false);
  // Which search the Player expanded. Keying it to the search (rather than a flag reset in an effect) collapses the list
  // when the query or origin changes without a second render.
  const [expandedFor, setExpandedFor] = useState<string | undefined>(undefined);
  const searchKey: string = `${query}|${here?.lat},${here?.lng}|${table === undefined ? "loading" : table === "failed" ? "failed" : "ready"}`;
  const expanded: boolean = expandedFor === searchKey;

  // On mount, so the chunk is ready before a postcode is typed and stays out of the initial JS (R10.2).
  useEffect(() => {
    let live = true;
    loadOutcodes().then(
      (loaded: OutcodeTable) => {
        if (live) setTable(loaded);
      },
      () => {
        if (live) setTable("failed");
      },
    );
    return () => {
      live = false;
    };
  }, []);

  // The button unmounts when pressed, so hand focus to the first row it revealed rather than dropping it to <body>.
  useEffect(() => {
    if (!expanded) return;
    listRef.current?.querySelectorAll<HTMLElement>("[role=checkbox]")[PHONE_ROWS]?.focus();
  }, [expanded]);

  // A new search is a new list, so start at its top.
  useEffect(() => {
    if (listRef.current !== null) listRef.current.scrollTop = 0;
  }, [query, here, table]);

  const byId: ReadonlyMap<string, CourtView> = new Map(courts.map((court: CourtView) => [court.id, court]));
  // A saved court the catalogue no longer lists has no row to untick, so it gets its own way out; otherwise it would
  // keep Save disabled for good (validate's unknownCourt).
  const unknown: string[] = [...value].filter((id: string) => !byId.has(id));
  // Chips in the order the Player chose them, which a Set keeps.
  const chosen: CourtView[] = [...value].flatMap((id: string) => byId.get(id) ?? []);
  const atCap: boolean = value.size >= maxCourts;
  const { rows, status, notice }: Listing = listing(courts, query, table, here);
  const message: string | undefined = courtsMessage(problems);
  const collapsed: boolean = !smUp && !expanded && rows.length > PHONE_ROWS;
  const shown: readonly Row[] = collapsed ? rows.slice(0, PHONE_ROWS) : rows;
  // LOCATION: const canLocate: boolean = typeof navigator !== "undefined" && Boolean(navigator.geolocation);

  function toggle(id: string): void {
    const next: Set<string> = new Set(value);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  }
  // LOCATION: function locate(): void {
  // LOCATION:   navigator.geolocation.getCurrentPosition(
  // LOCATION:     (position: GeolocationPosition) => {
  // LOCATION:       setHere({ lat: position.coords.latitude, lng: position.coords.longitude });
  // LOCATION:       setQuery("");
  // LOCATION:       setLocationFailed(false);
  // LOCATION:     },
  // LOCATION:     () => setLocationFailed(true),
  // LOCATION:     { timeout: 10_000, maximumAge: 300_000 },
  // LOCATION:   );
  // LOCATION: }

  return (
    <div className="flex flex-col gap-4">
      <SelectedCourts
        courts={chosen}
        maxCourts={maxCourts}
        onRemove={(id: string) => onChange(new Set([...value].filter((v: string) => v !== id)))}
      />
      {message !== undefined && <p className={ERROR}>{message}</p>}
      <TextField
        label="Find courts"
        placeholder="Postcode, park or court name"
        value={query}
        onChange={(text: string) => {
          setQuery(text);
          setHere(undefined);
        }}
      />
      {/* LOCATION: {canLocate && ( */}
      {/* LOCATION: <Button variant="secondary" className="self-start" onPress={locate}> */}
      {/* LOCATION: <MapPin aria-hidden="true" className="size-4" /> */}
      {/* LOCATION: Use my location */}
      {/* LOCATION: </Button> */}
      {/* LOCATION: )} */}
      {/* LOCATION: {locationFailed && <p className="text-sm text-ink-muted">Couldn't get your location. Type a postcode instead.</p>} */}
      {notice !== undefined && <p className="text-sm text-ink-muted">{notice}</p>}
      <p aria-live="polite" role="status" className="text-sm text-ink-muted">
        {status}
      </p>
      {/* Keyboard scrolling: the rows are focusable buttons, so Tab brings each into view; no extra tab stop is added. */}
      <div ref={listRef} role="group" aria-label="Matching courts" className={smUp ? LIST_WINDOW : "p-1"}>
        <ul className="flex flex-col gap-2">
          {shown.map(({ court, miles }: Row) => {
            const selected: boolean = value.has(court.id);
            return (
              <li key={court.id}>
                <CourtFinderRow court={court} selected={selected} disabled={atCap && !selected} miles={miles} onToggle={toggle} />
              </li>
            );
          })}
        </ul>
      </div>
      {collapsed && (
        <Button variant="secondary" className="self-start" onPress={() => setExpandedFor(searchKey)}>
          {`Show ${rows.length - PHONE_ROWS} more`}
        </Button>
      )}
      {atCap && <p className="text-sm text-ink-muted">You can watch up to {maxCourts} courts. Remove one to add another.</p>}
      {unknown.length > 0 && (
        <Alert
          tone="warning"
          title={unknown.length === 1 ? "A court you chose is no longer watched" : "Some courts you chose are no longer watched"}
        >
          <p>Remove {unknown.length === 1 ? "it" : "them"} to save your other choices.</p>
          <Button
            variant="secondary"
            className="mt-3"
            onPress={() => onChange(new Set([...value].filter((id: string) => byId.has(id))))}
          >
            {unknown.length === 1 ? "Remove it" : "Remove them"}
          </Button>
        </Alert>
      )}
    </div>
  );
}
