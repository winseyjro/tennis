// Values only (D14): composition/savePreferences.ts builds the policy object from these next to the catalogue, so
// config/ stays free of domain imports. MAX_COURTS is DATA_MODEL.md §8 Q1's suggestion; the row cap is lower.

/** The most courts one user's preferences may name. With 3 catalogue courts this can't bite yet. */
export const MAX_COURTS: number = 10;

/**
 * The most subscription rows (courts × hours) one user's preferences may expand to. Lower than DATA_MODEL.md §8 Q1's
 * 500 because self sign-up is open: a scripted client alternating two maximal sets makes the sync remove and add
 * every row on each save, about 100 rows at 50 instead of about 1,000 at 500 (D14). 50 still lets one user watch
 * all three catalogue courts for 16 hours a week.
 */
export const MAX_SUBSCRIPTION_ROWS: number = 50;
