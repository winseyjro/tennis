import { ListCourts, type CourtList } from "../../../../src/application/use-cases/ListCourts";
import { MAX_COURTS, MAX_SUBSCRIPTION_ROWS } from "../../../../src/config/preferencePolicy";
import type { Court } from "../../../../src/domain/courts/Court";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { COURTS } from "../../../../src/domain/courts/courts";
import type { PreferencePolicy } from "../../../../src/domain/preferences/Preferences";

function court(id: string, displayName: string): Court {
  return {
    id: CourtId.of(id),
    displayName,
    venue: { system: "better", venueSlug: "some-centre", activitySlug: id },
    daysAhead: 6,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };
}

// Not in alphabetical order, so a sorted result can't pass for catalogue order.
const ZETA: Court = court("zeta-tennis", "Zeta Tennis");
const ALPHA: Court = court("alpha-tennis", "Alpha Tennis");
const MIDDLE: Court = court("middle-tennis", "Middle Tennis");

function policy(courts: readonly Court[], maxCourts: number, maxSubscriptionRows: number): PreferencePolicy {
  return { catalogue: new CourtCatalogue(courts), maxCourts, maxSubscriptionRows };
}

describe("R2.1 ListCourts returns every catalogue court in catalogue order", () => {
  it("returns the catalogue's courts, in its order, as the catalogue holds them", async () => {
    const result: CourtList = await new ListCourts(policy([ZETA, ALPHA, MIDDLE], 10, 50)).execute();

    expect(result.courts).toHaveLength(3);
    expect(result.courts[0]).toBe(ZETA);
    expect(result.courts[1]).toBe(ALPHA);
    expect(result.courts[2]).toBe(MIDDLE);
  });

  it("returns the production catalogue's ten courts in COURTS order", async () => {
    const production: PreferencePolicy = policy(COURTS, MAX_COURTS, MAX_SUBSCRIPTION_ROWS);

    const result: CourtList = await new ListCourts(production).execute();

    expect(result.courts.map((c: Court) => c.id.value)).toEqual([
      "highbury-tennis",
      "tennis-court-outdoor",
      "tufnell-park-tennis",
      "islington-indoor-tennis",
      "lee-valley-indoor-tennis",
      "rosemary-gardens-tennis",
      "gunnersbury-park-tennis",
      "lee-valley-outdoor-tennis",
      "whitton-tennis",
      "haggerston-tennis",
      // The five ClubSpark courts are withheld from COURTS (Cloudflare challenges AWS IPs).
      // "brockwell-park-tennis",
      // "clapham-common-tennis",
      // "finsbury-park-tennis",
      // "victoria-park-tennis",
      // "wimbledon-park-tennis",
    ]);
  });
});

describe("R2.1 ListCourts returns the preference policy's two limits", () => {
  it("returns maxCourts and maxSubscriptionRows from the policy and nothing else", async () => {
    const result: CourtList = await new ListCourts(policy([ALPHA], 3, 7)).execute();

    expect(result.limits).toStrictEqual({ maxCourts: 3, maxSubscriptionRows: 7 });
  });

  it("returns 10 and 50 for the production policy values", async () => {
    const result: CourtList = await new ListCourts(policy(COURTS, MAX_COURTS, MAX_SUBSCRIPTION_ROWS)).execute();

    expect(result.limits).toStrictEqual({ maxCourts: 10, maxSubscriptionRows: 50 });
  });
});
