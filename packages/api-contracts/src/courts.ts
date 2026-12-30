import { z } from "zod";

// The SPA reads courts, booking links and caps from GET /courts instead of copying them (S10 D7).
export const CourtView = z
  .object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(100),
    // The Better page for one date: replace {date} with YYYY-MM-DD.
    bookingUrlTemplate: z.string().max(512).startsWith("https://").includes("{date}"),
  })
  .strict();
export type CourtView = z.infer<typeof CourtView>;

export const CourtsResponse = z
  .object({
    courts: z.array(CourtView).min(1).max(50),
    limits: z
      .object({ maxCourts: z.number().int().min(1), maxSubscriptionRows: z.number().int().min(1) })
      .strict(),
  })
  .strict();
export type CourtsResponse = z.infer<typeof CourtsResponse>;
