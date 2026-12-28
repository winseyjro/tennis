import { z } from "zod";

// The body of every 4xx and 5xx the handlers build. `details` is optional because a 404 or a 500 has none.
export const ErrorResponse = z
  .object({ message: z.string().min(1).max(1000), details: z.array(z.string().max(1000)).max(500).optional() })
  .strict();
export type ErrorResponse = z.infer<typeof ErrorResponse>;
