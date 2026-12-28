import { z } from "zod";

// The request body checks shape only: types, unknown keys and array lengths (S07 D13). Integer and range rules, the
// catalogue, repeats, overlaps and the caps belong to Preferences.create, so each rule has one message and one test.
// The bounds only limit parse work: 50 is five times maxCourts, and 168 (7 × 24) is the most windows a week can hold
// without two overlapping.
export const DayTimeWindowBody = z.object({ day: z.number(), hourStart: z.number(), hourEnd: z.number() }).strict();
export type DayTimeWindowBody = z.infer<typeof DayTimeWindowBody>;

export const PreferencesBody = z
  .object({
    courts: z.array(z.string().max(64)).max(50),
    dayTimeWindows: z.array(DayTimeWindowBody).max(168),
    active: z.boolean(),
  })
  .strict();
export type PreferencesBody = z.infer<typeof PreferencesBody>;

// The response schemas are stricter than the body: the handlers build these from valid domain objects, so a body
// that fails here is a mapping bug, and a test checks every one.
export const DayTimeWindowView = z
  .object({
    day: z.number().int().min(0).max(6),
    hourStart: z.number().int().min(0).max(23),
    hourEnd: z.number().int().min(1).max(24),
  })
  .strict();
export type DayTimeWindowView = z.infer<typeof DayTimeWindowView>;

export const PreferencesResponse = z
  .object({
    email: z.string().min(1).max(254),
    name: z.string().min(1).max(256).optional(),
    courts: z.array(z.string().min(1).max(64)).min(1).max(50),
    dayTimeWindows: z.array(DayTimeWindowView).min(1).max(168),
    active: z.boolean(),
  })
  .strict();
export type PreferencesResponse = z.infer<typeof PreferencesResponse>;
