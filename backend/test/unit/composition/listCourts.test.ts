import { bookingUrlTemplate } from "../../../src/adapters/booking-providers/bookingUrlTemplate";
import { type CourtList, ListCourts } from "../../../src/application/use-cases/ListCourts";
import type { SavePreferences } from "../../../src/application/use-cases/SavePreferences";
import { buildListCourts } from "../../../src/composition/listCourts";
import { buildSavePreferences } from "../../../src/composition/savePreferences";
import type { Court } from "../../../src/domain/courts/Court";
import { COURTS } from "../../../src/domain/courts/courts";
import type { PreferencePolicy } from "../../../src/domain/preferences/Preferences";
import { type ModuleImport, moduleImports, readSrc } from "../architecture/sourceScan";

// ListCourts reads only memory, so these cases may call execute: nothing here can reach AWS.

const BUILDER: string = "composition/listCourts.ts";

function ids(courts: readonly Court[]): string[] {
  return courts.map((court: Court) => court.id.value);
}

describe("S10 R2.2 buildListCourts", () => {
  // R3.1: the function has no environment beyond the TennisFunction defaults, so the builder takes none.
  it("builds a ListCourts without any environment variable", () => {
    expect(buildListCourts().listCourts).toBeInstanceOf(ListCourts);
  });

  it("wires the court catalogue: every COURTS court, in order", () => {
    const result: CourtList = buildListCourts().listCourts.execute();

    expect(ids(result.courts)).toEqual(ids(COURTS));
    expect(result.courts).toStrictEqual(COURTS);
  });

  it("wires the preference policy's caps, maxCourts 10 and maxSubscriptionRows 50", () => {
    expect(buildListCourts().listCourts.execute().limits).toStrictEqual({ maxCourts: 10, maxSubscriptionRows: 50 });
  });

  // The caps the SPA shows must be the ones a save is checked against. Bracket access reads the private
  // constructor fields without widening the classes' public surface.
  it("uses the same catalogue and caps as the use case buildSavePreferences returns", () => {
    const listPolicy: PreferencePolicy = buildListCourts().listCourts["policy"];
    const savePreferences: SavePreferences = buildSavePreferences({ USER_PREFERENCES_TABLE: "TennisDev-Test" });
    const savePolicy: PreferencePolicy = savePreferences["policy"];

    expect(ids(listPolicy.catalogue.all())).toEqual(ids(savePolicy.catalogue.all()));
    expect(listPolicy.maxCourts).toBe(savePolicy.maxCourts);
    expect(listPolicy.maxSubscriptionRows).toBe(savePolicy.maxSubscriptionRows);
  });

  // S12 R17.1: the template is chosen by booking system, so ClubSpark courts get their LTA Play page.
  it("passes the per-system bookingUrlTemplate for the handler to build each court's template", () => {
    expect(buildListCourts().bookingUrlTemplate).toBe(bookingUrlTemplate);
  });
});

describe("S10 R2.8 the list-courts wiring reaches no DynamoDB, SQS or SES", () => {
  it("imports no AWS SDK package, no shared SDK clients and no adapter except the booking template builder", () => {
    const forbidden: string[] = moduleImports(BUILDER, readSrc(BUILDER))
      .filter(
        (i: ModuleImport) =>
          i.target.startsWith("@aws-sdk/") ||
          i.target === "composition/clients" ||
          (i.target.startsWith("adapters/") && i.target !== "adapters/booking-providers/bookingUrlTemplate"),
      )
      .map((i: ModuleImport) => `${BUILDER}:${i.line} → ${i.target}`);

    expect(forbidden).toEqual([]);
  });
});
