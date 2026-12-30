// The query keys and hooks for the three reads (S10 R12.1 to R12.3). Retries come from the QueryClient defaults
// (queryClient.ts); the stale times here keep a signed-in page load to at most three requests (R12.7).
import {
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
  type UseInfiniteQueryResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import type { CourtsResponse, NotificationsResponse, PreferencesResponse } from "@tennis/api-contracts";
import type { Api } from "./Api";
import { useApi } from "./ApiContext";

export const queryKeys = {
  courts: ["courts"],
  preferences: ["preferences"],
  notifications: ["notifications"],
} as const;

const SECOND: number = 1000;
const HOUR: number = 60 * 60 * SECOND;

/** The page parameter of the notifications query: undefined for the first page, then each page's nextCursor. */
type NotificationsCursor = string | undefined;

/** The catalogue changes only with a deploy, and the route sends max-age=3600 for the same reason. */
export function useCourts(): UseQueryResult<CourtsResponse> {
  const api: Api = useApi();
  return useQuery({ queryKey: queryKeys.courts, queryFn: () => api.listCourts(), staleTime: HOUR });
}

/** null means the user has no saved preferences yet (the 404 of R11.5). */
export function usePreferences(): UseQueryResult<PreferencesResponse | null> {
  const api: Api = useApi();
  return useQuery({ queryKey: queryKeys.preferences, queryFn: () => api.getPreferences(), staleTime: 60 * SECOND });
}

/** History's pages, newest first. A new alert can arrive at any time, so this one refetches on focus (R12.2). */
export function useNotifications(): UseInfiniteQueryResult<InfiniteData<NotificationsResponse, NotificationsCursor>> {
  const api: Api = useApi();
  return useInfiniteQuery({
    queryKey: queryKeys.notifications,
    queryFn: ({ pageParam }: { pageParam: NotificationsCursor }) => api.listNotifications(pageParam),
    initialPageParam: undefined as NotificationsCursor,
    // null tells TanStack Query there is no next page (R12.3).
    getNextPageParam: (lastPage: NotificationsResponse) => lastPage.nextCursor,
    staleTime: 30 * SECOND,
    refetchOnWindowFocus: true,
  });
}
