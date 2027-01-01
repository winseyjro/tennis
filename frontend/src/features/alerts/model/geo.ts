// geo.ts measures and orders courts by distance from an Origin for the court finder (S17 D8, R5). It is pure, so the
// finder and its tests can pass plain points.
import type { CourtView } from "@tennis/api-contracts";

export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

export interface RankedCourt {
  readonly court: CourtView;
  readonly miles: number;
}

/** Mean Earth radius in miles. Fixed so every caller, and the tests, agree on one distance. */
const EARTH_RADIUS_MILES = 3958.8;

/** Below this the figure is noise: an outward-code Origin is only good to a kilometre or two (S17 D3). */
const MIN_SHOWN_MILES = 0.1;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance in miles (R5.1). Haversine, because it stays accurate for the short distances we compare. */
export function haversineMiles(a: GeoPoint, b: GeoPoint): number {
  const dLat: number = radians(b.lat - a.lat);
  const dLng: number = radians(b.lng - a.lng);
  const h: number =
    Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  // Clamp so rounding can't push sqrt's argument past 1 and give NaN.
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** One decimal place, or "< 0.1 mi" when it would round to nothing (R5.3). */
export function formatDistance(miles: number): string {
  return miles < MIN_SHOWN_MILES ? "< 0.1 mi" : `${miles.toFixed(1)} mi`;
}

/** Courts nearest first, each with its distance; equal distances go in name order (R5.4). Doesn't change the input. */
export function sortByDistance(courts: readonly CourtView[], origin: GeoPoint): readonly RankedCourt[] {
  return courts
    .map((court: CourtView): RankedCourt => ({ court, miles: haversineMiles(origin, court) }))
    .sort((a: RankedCourt, b: RankedCourt): number => {
      if (a.miles !== b.miles) return a.miles - b.miles;
      // Code-unit comparison rather than localeCompare, so the order doesn't depend on the browser's locale.
      if (a.court.name === b.court.name) return 0;
      return a.court.name < b.court.name ? -1 : 1;
    });
}
