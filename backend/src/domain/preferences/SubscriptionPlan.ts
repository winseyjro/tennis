import type { CourtDayHour } from "./CourtDayHour";

export interface SubscriptionChanges {
  /** desired − actual, each key once, sorted by toString. */
  readonly add: readonly CourtDayHour[];
  /** actual − desired, each key once, sorted by toString. */
  readonly remove: readonly CourtDayHour[];
}

/** The sync reconciles instead of replaying diffs (DATA_MODEL.md §4 "Keeping subscriptions in sync"), so a retried
 *  or out-of-order stream record still ends with the rows the current preferences want. Instance method and
 *  injectable, like SlotChangeDetector. */
export class SubscriptionPlan {
  /** Duplicates in either input are ignored. Keys are compared by toString, because CourtDayHour instances built
   *  from different reads (preferences, stored rows) are never reference-equal. */
  reconcile(desired: readonly CourtDayHour[], actual: readonly CourtDayHour[]): SubscriptionChanges {
    const desiredByKey: Map<string, CourtDayHour> = byKey(desired);
    const actualByKey: Map<string, CourtDayHour> = byKey(actual);
    return {
      add: missingFrom(desiredByKey, actualByKey),
      remove: missingFrom(actualByKey, desiredByKey),
    };
  }
}

/** First instance per toString; a later repeat is the same value, so which one is kept doesn't matter. */
function byKey(list: readonly CourtDayHour[]): Map<string, CourtDayHour> {
  const map: Map<string, CourtDayHour> = new Map<string, CourtDayHour>();
  for (const key of list) {
    const value: string = key.toString();
    if (!map.has(value)) {
      map.set(value, key);
    }
  }
  return map;
}

/** The keys of `from` that `other` lacks, sorted by toString in code-unit order. Not localeCompare: the order must
 *  be the same on every machine and match the plain string order of the stored courtDayHour values. */
function missingFrom(from: Map<string, CourtDayHour>, other: Map<string, CourtDayHour>): CourtDayHour[] {
  const missing: [string, CourtDayHour][] = [...from.entries()].filter(
    ([value]: [string, CourtDayHour]): boolean => !other.has(value),
  );
  // Map keys are distinct, so the comparator never needs to return 0.
  missing.sort(([a]: [string, CourtDayHour], [b]: [string, CourtDayHour]): number => (a < b ? -1 : 1));
  return missing.map(([, key]: [string, CourtDayHour]): CourtDayHour => key);
}
