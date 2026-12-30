// The Fake_Api (S10 R11.8): an in-memory Api_Client for the query and component tests, so they run the real
// TanStack Query and React code with no network and no request-mocking library. It records every call, answers from
// its fields (which a test may set at any time), and fails a call when told to with failNext.
import { CourtsResponse, NotificationsResponse, PreferencesResponse } from "@tennis/api-contracts";
import type { NotificationView, PreferencesBody } from "@tennis/api-contracts";
import type { Api } from "../../src/lib/api/Api";
import { ApiError } from "../../src/lib/api/errors";
import { COURTS_RESPONSE } from "../fixtures/api";
export type ApiCall =
  | { readonly method: "listCourts" }
  | { readonly method: "getPreferences" }
  | { readonly method: "savePreferences"; readonly body: PreferencesBody }
  | { readonly method: "listNotifications"; readonly cursor: string | undefined };
export type ApiMethod = ApiCall["method"];
export interface FakeApiOptions {
  readonly courts?: CourtsResponse;
  /** null is a user with no saved preferences (the Http_Api_Client's answer to a 404). */
  readonly preferences?: PreferencesResponse | null;
  /** Newest first, as the API lists them. */
  readonly notifications?: readonly NotificationView[];
  /** The API's page size is 20 (S07 NOTIFICATIONS_PAGE_SIZE). */
  readonly pageSize?: number;
  readonly email?: string;
  readonly name?: string;
}
// The Fake_Api's cursors: opaque to callers, as the API's are, and different from any offset a test might write.
const CURSOR_PREFIX: string = "fake-cursor:";
export class FakeApi implements Api {
  readonly calls: ApiCall[] = [];
  courts: CourtsResponse;
  preferences: PreferencesResponse | null;
  notifications: readonly NotificationView[];
  pageSize: number;
  private readonly email: string;
  private readonly name: string | undefined;
  private readonly failures: Map<ApiMethod, unknown[]> = new Map<ApiMethod, unknown[]>();
  constructor(options: FakeApiOptions = {}) {
    this.courts = options.courts ?? COURTS_RESPONSE;
    this.preferences = options.preferences ?? null;
    this.notifications = options.notifications ?? [];
    this.pageSize = options.pageSize ?? 20;
    this.email = options.email ?? "player@example.com";
    this.name = options.name;
  }
  /** Makes the next `times` calls to `method` reject with `error` (an ApiError, NetworkError or anything else). */
  failNext(method: ApiMethod, error: unknown, times: number = 1): void {
    const queue: unknown[] = this.failures.get(method) ?? [];
    for (let i: number = 0; i < times; i += 1) queue.push(error);
    this.failures.set(method, queue);
  }
  callsTo(method: ApiMethod): ApiCall[] {
    return this.calls.filter((call: ApiCall) => call.method === method);
  }
  async listCourts(): Promise<CourtsResponse> {
    this.record({ method: "listCourts" });
    // Parsing copies the answer, so a caller can't change the fake's state by mutating it.
    return CourtsResponse.parse(this.courts);
  }
  async getPreferences(): Promise<PreferencesResponse | null> {
    this.record({ method: "getPreferences" });
    return this.preferences === null ? null : PreferencesResponse.parse(this.preferences);
  }
  async savePreferences(body: PreferencesBody): Promise<PreferencesResponse> {
    this.record({ method: "savePreferences", body });
    const saved = PreferencesResponse.safeParse({
      email: this.email,
      ...(this.name === undefined ? {} : { name: this.name }),
      courts: body.courts,
      dayTimeWindows: body.dayTimeWindows,
      active: body.active,
    });
    // Only the response schema's own rules (at least one court and one window); the catalogue and the caps are
    // the domain's, and a test that needs the API's 400 for them uses failNext.
    if (!saved.success) throw new ApiError(400, "Invalid preferences", saved.error.issues.map((i) => i.message));
    this.preferences = saved.data;
    return PreferencesResponse.parse(saved.data);
  }
  async listNotifications(cursor?: string): Promise<NotificationsResponse> {
    this.record({ method: "listNotifications", cursor });
    const start: number = cursor === undefined ? 0 : this.offsetOf(cursor);
    const end: number = start + this.pageSize;
    return NotificationsResponse.parse({
      items: this.notifications.slice(start, end),
      nextCursor: end < this.notifications.length ? `${CURSOR_PREFIX}${end}` : null,
    });
  }
  private record(call: ApiCall): void {
    this.calls.push(call);
    const failure: unknown[] | undefined = this.failures.get(call.method);
    if (failure !== undefined && failure.length > 0) throw failure.shift();
  }
  private offsetOf(cursor: string): number {
    const offset: number = Number(cursor.slice(CURSOR_PREFIX.length));
    if (!cursor.startsWith(CURSOR_PREFIX) || !Number.isInteger(offset) || offset <= 0) {
      throw new ApiError(400, "Invalid query", ["cursor must be 1-512 characters"]);
    }
    return offset;
  }
}
