// The app's one TanStack Query client (S10 R12). Defaults live here so every query and mutation gets the same retry
// policy; each hook in queries.ts sets its own stale time.
import { QueryClient } from "@tanstack/react-query";
import { retryPolicy } from "./retryPolicy";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: retryPolicy.retry,
        retryDelay: retryPolicy.retryDelay,
        // Courts and preferences change only when this user saves, so refocusing the tab shouldn't refetch them;
        // the notifications hook turns focus refetch back on (R12.2).
        refetchOnWindowFocus: false,
      },
      // PUT /me/preferences replaces the whole item, so repeating it after a 429, 5xx or network failure is safe.
      mutations: { retry: retryPolicy.retry, retryDelay: retryPolicy.retryDelay },
    },
  });
}
