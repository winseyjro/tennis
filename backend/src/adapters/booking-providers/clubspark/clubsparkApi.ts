import { z } from "zod";

/**
 * One session of a ClubSpark resource's day, cut down to the fields ClubSparkProvider reads. ClubSpark sends many
 * more (ID, Name, Colour, MemberPrice, …); they are stripped, so a change to them can't fail a court check (S12
 * design "clubsparkApi.ts").
 */
export interface ClubSparkSession {
  /** Minutes after midnight, London time. */
  readonly StartTime: number;
  readonly EndTime: number;
  /** The bookable step within the session, in minutes. EndTime − StartTime is a whole number of them. */
  readonly Interval: number;
  /** 0 when the session can't be booked. Not a court count: it was 4 on one free court at Wimbledon Park (I6). */
  readonly Capacity: number;
  readonly Category: number;
  /** Pounds. Present only on free sessions (I14). */
  readonly Cost?: number;
  /** Kept as sent: the booking page treats a session with restrictions as unavailable (I6, R8.2). */
  readonly Restrictions?: unknown;
}

export interface ClubSparkDay {
  /** The London date at midnight with no zone, `YYYY-MM-DDT00:00:00`. */
  readonly Date: string;
  readonly Sessions: readonly ClubSparkSession[];
}

export interface ClubSparkResource {
  readonly ID: string;
  readonly Name: string;
  /** 1 is Tennis; mixed venues list padel, netball and others in the same response (I9). */
  readonly Category: number;
  readonly Days: readonly ClubSparkDay[];
}

export interface ClubSparkSessionsResponse {
  readonly TimeZone: "Europe/London";
  /** The shortest booking the venue allows, in minutes (I13). */
  readonly MinimumInterval: number;
  readonly Resources: readonly ClubSparkResource[];
}

// 1440 is midnight at the end of the day, which a session's EndTime can be.
const MINUTE_OF_DAY: z.ZodInt = z.int().min(0).max(1440);
const WIRE_DATE: RegExp = /^\d{4}-\d{2}-\d{2}T00:00:00$/;

const ClubSparkSessionSchema: z.ZodType<ClubSparkSession> = z
  .object({
    StartTime: MINUTE_OF_DAY,
    EndTime: MINUTE_OF_DAY,
    Interval: z.int().positive(),
    Capacity: z.int().nonnegative(),
    Category: z.int(),
    Cost: z.number().nonnegative().optional(),
    Restrictions: z.unknown().optional(),
  })
  // Held for every recorded session. The provider steps through a session by Interval, so a session that breaks
  // this would make it invent or miss start times; failing the body is safer.
  .refine((s: { StartTime: number; EndTime: number; Interval: number }): boolean => s.EndTime > s.StartTime, {
    message: "EndTime must be greater than StartTime",
  })
  .refine(
    (s: { StartTime: number; EndTime: number; Interval: number }): boolean =>
      s.Interval > 0 && (s.EndTime - s.StartTime) % s.Interval === 0,
    { message: "EndTime − StartTime must be a multiple of Interval" },
  );

const ClubSparkDaySchema: z.ZodType<ClubSparkDay> = z.object({
  Date: z.string().regex(WIRE_DATE, "must be YYYY-MM-DDT00:00:00"),
  Sessions: z.array(ClubSparkSessionSchema),
});

const ClubSparkResourceSchema: z.ZodType<ClubSparkResource> = z.object({
  ID: z.string(),
  Name: z.string(),
  Category: z.int(),
  Days: z.array(ClubSparkDaySchema),
});

/**
 * The `GetVenueSessions` body. Objects are non-strict (Zod's default), so unknown fields are stripped; only
 * `Restrictions` is declared, as `unknown`, to keep it. The zone is checked because session minutes and day keys
 * are read as London time.
 */
export const ClubSparkSessionsResponse: z.ZodType<ClubSparkSessionsResponse> = z.object({
  TimeZone: z.literal("Europe/London"),
  MinimumInterval: z.int().positive(),
  Resources: z.array(ClubSparkResourceSchema),
});
