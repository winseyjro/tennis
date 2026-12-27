import type { Court } from "./Court";
import { CourtId } from "./CourtId";

/** The catalogue data. S02 checks two Better courts (design D1, amended by D33); S05 adds the rest. */
export const COURTS: readonly Court[] = [
  {
    id: CourtId.of("highbury-tennis"),
    displayName: "Highbury Fields Tennis", // as in docs/reference/COURT_CONFIGURATION.md
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "highbury-tennis" },
  },
  // D33: Highbury listed no sessions at all over Christmas 2026, so the dev deploy couldn't show a scheduled run
  // writing items (R17.4, R17.5). This court, at the same venue, was the one Better listed bookable slots for.
  {
    id: CourtId.of("tennis-court-outdoor"),
    displayName: "Islington Outdoor Tennis", // as in docs/reference/COURT_CONFIGURATION.md
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tennis-court-outdoor" },
  },
];
