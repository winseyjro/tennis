import { z } from "zod";

// The SPA reads courts, booking links and caps from GET /courts instead of copying them (S10 D7).
export const CourtView = z
  .object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(100),
    // The booking system's name for the link label, "Book on {providerName}": "Better" or "ClubSpark" (S12 D14).
    providerName: z.string().min(1).max(50),
    // The booking page; replace any {date} with YYYY-MM-DD. ClubSpark's LTA Play page takes no date, so {date} is
    // optional (S12 R17.2, design Q8 option 1).
    bookingUrlTemplate: z.string().max(512).startsWith("https://"),
    // For the court finder's distance search and list (S17 D7). The app copies no court data.
    lat: z.number(),
    lng: z.number(),
    area: z.string().min(1).max(50),
    courtCount: z.number().int().min(0).max(100),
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
