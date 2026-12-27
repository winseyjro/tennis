import { z } from "zod";

import { UserId } from "../../../domain/shared/UserId";

/** One stored day-time window: plain integers, range-checked by DayTimeWindow.of in the mapper. */
export interface UserPreferencesWindowItem {
  day: number;
  hourStart: number;
  hourEnd: number;
}

/**
 * One stored UserPreferences item (DATA_MODEL.md §3.1). This file is the only place its attribute names live
 * (SOFTWARE_ARCHITECTURE.md §6.1).
 */
export interface UserPreferencesItem {
  /** Partition key: the user's Cognito `sub`, a lowercase UUID. */
  userId: string;
  email: string;
  /** Absent rather than empty when the user gave none, so AP-10 removes it. */
  name?: string;
  /** In the user's order. */
  courts: string[];
  /** In Preferences order (day, then hourStart). */
  dayTimeWindows: UserPreferencesWindowItem[];
  active: boolean;
  /** ISO 8601 UTC, kept from the first save by AP-10's if_not_exists. */
  createdAt: string;
  /** ISO 8601 UTC. */
  updatedAt: string;
}

/**
 * Every attribute AP-10 writes, which is every attribute but the key. The update builder iterates this list, so an
 * attribute added to the item and left out here is a failing unit test rather than a silently unsaved field.
 */
export const USER_PREFERENCES_UPDATE_ATTRIBUTES: readonly (keyof Omit<UserPreferencesItem, "userId">)[] = [
  "email",
  "name",
  "courts",
  "dayTimeWindows",
  "active",
  "createdAt",
  "updatedAt",
];

/** True when UserId.of accepts the value, so the stored and domain formats can't drift. */
function isUserId(value: string): boolean {
  try {
    UserId.of(value);
    return true;
  } catch {
    return false;
  }
}

// Z only, no offset: toItem always writes toISOString().
const TIMESTAMP: z.ZodISODateTime = z.iso.datetime({ error: "must be an ISO 8601 UTC timestamp" });

/**
 * Parsed on every read, including stream images (rule 3). Shape only: court ID format, window ranges and the
 * Preferences rules are checked by the domain factories in the mapper, which report them with their own details.
 * Strict, so a legacy-shaped item (`lastNotifiedSlots`, a numeric `id`) fails loudly instead of losing fields.
 */
export const UserPreferencesItem: z.ZodType<UserPreferencesItem> = z
  .object({
    userId: z.string().refine(isUserId, "must be a lowercase UUID"),
    email: z.string(),
    name: z.string().optional(),
    courts: z.array(z.string()),
    dayTimeWindows: z.array(
      z.object({ day: z.number().int(), hourStart: z.number().int(), hourEnd: z.number().int() }).strict(),
    ),
    active: z.boolean(),
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  })
  .strict();
