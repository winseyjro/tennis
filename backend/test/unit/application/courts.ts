// Test catalogue data for the use-case tests: small Better courts that aren't the production catalogue, so the tests
// don't change meaning when S05 adds courts to COURTS.
import type { Court } from "../../../src/domain/courts/Court";
import { CourtId } from "../../../src/domain/courts/CourtId";

export function testCourt(id: string): Court {
  return {
    id: CourtId.of(id),
    displayName: `Test court ${id}`,
    venue: { system: "better", venueSlug: "test-venue", activitySlug: id },
    daysAhead: 6,
    location: { lat: 51.5, lng: -0.1 },
    area: "Islington",
    courtCount: 1,
  };
}
