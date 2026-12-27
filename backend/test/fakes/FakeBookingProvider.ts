import type { BookingProvider } from "../../src/application/ports/BookingProvider";
import type { Court } from "../../src/domain/courts/Court";
import type { LondonDate } from "../../src/domain/shared/LondonDate";
import type { CourtSlot } from "../../src/domain/slots/CourtSlot";

export interface FetchCall {
  readonly court: Court;
  readonly date: LondonDate;
}

export interface FakeBookingProviderOptions {
  /** Shared with other fakes, so a test can check the order of calls across them. */
  readonly journal?: string[];
  /** When true, every fetch stays pending until release(date) or releaseAll(). Calls are still recorded at call time. */
  readonly hold?: boolean;
}

interface PendingFetch {
  readonly resolve: (slots: readonly CourtSlot[]) => void;
  readonly reject: (error: unknown) => void;
}

/** A BookingProvider that serves canned slots per date and records every call. Dates with no response give []. */
export class FakeBookingProvider implements BookingProvider {
  readonly calls: FetchCall[] = [];
  private readonly journal: string[];
  private readonly hold: boolean;
  // Keyed by YYYY-MM-DD, so tests set responses with plain strings.
  private readonly responses: Map<string, readonly CourtSlot[]> = new Map<string, readonly CourtSlot[]>();
  private readonly failures: Map<string, unknown> = new Map<string, unknown>();
  // A list per date, so two held fetches of the same date (two courts) are both kept rather than one overwritten.
  private readonly pending: Map<string, PendingFetch[]> = new Map<string, PendingFetch[]>();

  constructor(options: FakeBookingProviderOptions = {}) {
    this.journal = options.journal ?? [];
    this.hold = options.hold ?? false;
  }

  respond(date: string, slots: readonly CourtSlot[]): void {
    this.responses.set(date, slots);
  }

  /** Makes the fetch for `date` reject with exactly `error`, so tests can check it is rethrown unchanged. */
  failOn(date: string, error: unknown): void {
    this.failures.set(date, error);
  }

  fetchAvailability(court: Court, date: LondonDate): Promise<readonly CourtSlot[]> {
    const key: string = date.toString();
    // Recorded synchronously at call time, so the journal order is the order the use case called in.
    this.calls.push({ court, date });
    this.journal.push(`fetch ${court.id.value} ${key}`);
    if (this.hold) {
      return new Promise<readonly CourtSlot[]>(
        (resolve: (slots: readonly CourtSlot[]) => void, reject: (error: unknown) => void) => {
          const waiting: PendingFetch[] = this.pending.get(key) ?? [];
          waiting.push({ resolve, reject });
          this.pending.set(key, waiting);
        },
      );
    }
    if (this.failures.has(key)) {
      return Promise.reject(this.failures.get(key));
    }
    return Promise.resolve(this.responses.get(key) ?? []);
  }

  /**
   * Settles the held fetches for `date` with its respond value, its failOn error or [], read at release time.
   * Throws when nothing is pending for `date`, so a test that releases the wrong date fails instead of hanging.
   */
  release(date: string): void {
    const waiting: PendingFetch[] | undefined = this.pending.get(date);
    if (waiting === undefined) {
      throw new Error(`FakeBookingProvider: no pending fetch for ${date}`);
    }
    this.pending.delete(date);
    for (const fetch of waiting) {
      this.settle(date, fetch);
    }
  }

  /** Settles every held fetch, in the order their dates were first fetched. */
  releaseAll(): void {
    for (const date of [...this.pending.keys()]) {
      this.release(date);
    }
  }

  private settle(date: string, fetch: PendingFetch): void {
    if (this.failures.has(date)) {
      fetch.reject(this.failures.get(date));
      return;
    }
    fetch.resolve(this.responses.get(date) ?? []);
  }
}
