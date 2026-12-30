// The query hooks with the real TanStack Query client the app creates, against the Fake_Api (S10 R12.1 to R12.5,
// R12.7). Jest's fake timers stand in for the clock, so a stale time or a retry delay passes without waiting; they
// also fake Date, which TanStack Query reads for staleness.
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, type ReactElement, type ReactNode } from "react";
import { ApiProvider } from "../../../src/lib/api/ApiContext";
import { ApiError, NetworkError } from "../../../src/lib/api/errors";
import { queryKeys, useCourts, useNotifications, usePreferences } from "../../../src/lib/api/queries";
import { createQueryClient } from "../../../src/lib/api/queryClient";
import { FakeApi } from "../../fakes/FakeApi";
import { COURTS_RESPONSE, notification, PREFERENCES_RESPONSE } from "../../fixtures/api";
const HOUR: number = 60 * 60 * 1000;
let client: QueryClient;
let api: FakeApi;
function wrapper({ children }: { children: ReactNode }): ReactElement {
  return (
    <QueryClientProvider client={client}>
      <ApiProvider api={api}>{children}</ApiProvider>
    </QueryClientProvider>
  );
}
/** The cursors the hooks asked for, in order. */
function cursorsRequested(): (string | undefined)[] {
  return api.calls.flatMap((call) => (call.method === "listNotifications" ? [call.cursor] : []));
}
async function advance(ms: number): Promise<void> {
  // The async form runs the promise chains each timer starts (a retry waits, then fetches) before the next timer,
  // so one call can cover several retries.
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}
beforeEach(() => {
  jest.useFakeTimers();
  client = createQueryClient();
  api = new FakeApi({ preferences: PREFERENCES_RESPONSE, notifications: [notification(0), notification(1)] });
});
afterEach(() => {
  client.clear();
  focusManager.setFocused(undefined);
  jest.useRealTimers();
});
describe("R12.1 stale times", () => {
  it("uses the design's query keys", async () => {
    const { result } = renderHook(() => ({ courts: useCourts(), preferences: usePreferences() }), { wrapper });
    await waitFor(() => expect(result.current.courts.isSuccess && result.current.preferences.isSuccess).toBe(true));
    expect(queryKeys).toEqual({ courts: ["courts"], preferences: ["preferences"], notifications: ["notifications"] });
    expect(client.getQueryData(queryKeys.courts)).toEqual(COURTS_RESPONSE);
    expect(client.getQueryData(queryKeys.preferences)).toEqual(PREFERENCES_RESPONSE);
  });
  it.each([
    { name: "courts", staleTime: HOUR, useHook: useCourts },
    { name: "preferences", staleTime: 60 * 1000, useHook: usePreferences },
    { name: "notifications", staleTime: 30 * 1000, useHook: useNotifications },
  ])("treats $name as fresh for $staleTime ms and stale after", async ({ staleTime, useHook }) => {
    const { result } = renderHook(() => useHook(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // waitFor moves the fake clock on while it polls, so measure from when the data arrived.
    const elapsed: number = Date.now() - result.current.dataUpdatedAt;
    await advance(staleTime - elapsed - 1000);
    expect(result.current.isStale).toBe(false);
    await advance(2000);
    expect(result.current.isStale).toBe(true);
  });
});
describe("R12.2 focus refetch only for notifications", () => {
  it("refetches notifications when the window regains focus, and not courts or preferences", async () => {
    const { result } = renderHook(
      () => ({ courts: useCourts(), preferences: usePreferences(), notifications: useNotifications() }),
      { wrapper },
    );
    await waitFor(() =>
      expect([
        result.current.courts.isSuccess,
        result.current.preferences.isSuccess,
        result.current.notifications.isSuccess,
      ]).toEqual([true, true, true]),
    );
    // Past every stale time, so only the focus option decides.
    await advance(2 * HOUR);
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(api.callsTo("listNotifications")).toHaveLength(2));
    expect(api.callsTo("listCourts")).toHaveLength(1);
    expect(api.callsTo("getPreferences")).toHaveLength(1);
  });
});
describe("R12.3 History pages by nextCursor", () => {
  it("asks for each page with the previous page's nextCursor and stops at nextCursor null", async () => {
    api.notifications = Array.from({ length: 45 }, (_unused: unknown, n: number) => notification(n));
    api.pageSize = 20;
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(3));
    const pages = result.current.data?.pages ?? [];
    expect(cursorsRequested()).toEqual([undefined, pages[0]?.nextCursor, pages[1]?.nextCursor]);
    expect(pages[2]?.nextCursor).toBeNull();
    expect(result.current.hasNextPage).toBe(false);
    expect(pages.flatMap((page) => page.items)).toEqual(api.notifications);
    await act(async () => {
      await result.current.fetchNextPage();
    });
    expect(cursorsRequested()).toHaveLength(3);
  });
  it("has no next page when the first page's nextCursor is null", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
    expect(cursorsRequested()).toEqual([undefined]);
  });
});
describe("R12.4 no retry on a 4xx", () => {
  it.each([400, 401, 403, 404])("makes one request for a %i and reports the error", async (status: number) => {
    api.failNext("listCourts", new ApiError(status, "No"), 3);
    const { result } = renderHook(() => useCourts(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    await advance(10_000);
    expect(api.callsTo("listCourts")).toHaveLength(1);
    expect(result.current.error).toBeInstanceOf(ApiError);
  });
});
describe("R12.5 retries through the shipped client", () => {
  it("retries a 503 after about 1 s and again after about 3 s, then shows the data", async () => {
    api.failNext("getPreferences", new ApiError(503, "Service Unavailable"), 2);
    const { result } = renderHook(() => usePreferences(), { wrapper });
    await waitFor(() => expect(api.callsTo("getPreferences")).toHaveLength(1));
    // Retry 1 comes 750 to 1250 ms after the first failure; retry 2 another 2250 to 3750 ms on, so 3000 to 5000 ms
    // after the start.
    await advance(700);
    expect(api.callsTo("getPreferences")).toHaveLength(1);
    await advance(600);
    expect(api.callsTo("getPreferences")).toHaveLength(2);
    await advance(1600);
    expect(api.callsTo("getPreferences")).toHaveLength(2);
    await advance(2200);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.callsTo("getPreferences")).toHaveLength(3);
    expect(result.current.data).toEqual(PREFERENCES_RESPONSE);
  });
  it("gives up with the error after three network failures", async () => {
    api.failNext("listCourts", new NetworkError({ cause: new TypeError("Failed to fetch") }), 5);
    const { result } = renderHook(() => useCourts(), { wrapper });
    await advance(10_000);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.callsTo("listCourts")).toHaveLength(3);
    expect(result.current.error).toBeInstanceOf(NetworkError);
  });
});
describe("S10 R12 useApi", () => {
  // Added in task 7.4 at your request: covers useApi's guard, so a missing provider fails with a clear message.
  it("throws a clear error when no ApiProvider is above the hook", () => {
    function queryOnly({ children }: { children: ReactNode }): ReactElement {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    // React logs the render error as well as throwing it; keep the test output to the assertion.
    const consoleError: jest.SpyInstance = jest.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(() => renderHook(() => useCourts(), { wrapper: queryOnly })).toThrow(
        "useApi was called outside an ApiProvider",
      );
    } finally {
      consoleError.mockRestore();
    }
  });
});
describe("R12.7 a cold signed-in load", () => {
  function SignedInPage(): null {
    useCourts();
    usePreferences();
    useNotifications();
    return null;
  }
  it.each([
    { name: "with saved preferences", preferences: PREFERENCES_RESPONSE },
    { name: "on first run (preferences 404)", preferences: null },
  ])("makes at most three requests $name, even with two consumers in StrictMode", async ({ preferences }) => {
    api.preferences = preferences;
    render(
      <StrictMode>
        {wrapper({
          children: (
            <>
              <SignedInPage />
              <SignedInPage />
            </>
          ),
        })}
      </StrictMode>,
    );
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await advance(10_000);
    expect(api.calls.length).toBeLessThanOrEqual(3);
    expect(api.calls.map((call) => call.method).sort()).toEqual(["getPreferences", "listCourts", "listNotifications"]);
    expect(client.getQueryData(queryKeys.preferences)).toEqual(preferences);
  });
});
