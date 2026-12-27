import type { Court } from "./Court";
import { CourtId } from "./CourtId";

/**
 * The catalogue data: the three Islington Better courts (S02 D1, amended by D33; S05 D3). COURT_LIMIT in
 * config/courtLimit.ts caps its size until the worker cost estimate is redone (S05 D5).
 */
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
  // S05 D3: the legacy stack already polls this court at the same venue, and SPEC.md FR1 names it.
  {
    id: CourtId.of("tufnell-park-tennis"),
    displayName: "Tufnell Park Tennis", // as in docs/reference/COURT_CONFIGURATION.md
    venue: { system: "better", venueSlug: "islington-tennis-centre", activitySlug: "tufnell-park-tennis" },
  },
];
