// loadOutcodes fetches the Outcode_Table on demand and originFor turns typed input into an Origin (S17 D3, R4.3, R4.4).
import type { GeoPoint } from "./geo";
import { parseOutcode } from "./outcode";

export type OutcodeTable = Readonly<Record<string, readonly [number, number]>>;

export type OriginResult =
  | { readonly kind: "found"; readonly outcode: string; readonly origin: GeoPoint }
  | { readonly kind: "unknown"; readonly outcode: string };

/** A dynamic import, so the table is its own chunk and stays out of the Home route and Landing_Page (R4.3, R10.2). */
export async function loadOutcodes(): Promise<OutcodeTable> {
  const { OUTCODES } = await import("./outcodes");
  return OUTCODES;
}

/** The Origin for a postcode or outward code, `unknown` if well-formed but not in the table, or undefined if not a postcode. */
export function originFor(input: string, table: OutcodeTable): OriginResult | undefined {
  const outcode: string | undefined = parseOutcode(input);
  if (outcode === undefined) return undefined;
  const point: readonly [number, number] | undefined = Object.hasOwn(table, outcode) ? table[outcode] : undefined;
  if (point === undefined) return { kind: "unknown", outcode };
  return { kind: "found", outcode, origin: { lat: point[0], lng: point[1] } };
}
