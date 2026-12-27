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
}

/** A BookingProvider that serves canned slots per date and records every call. Dates with no response give []. */
export class FakeBookingProvider implements BookingProvider {
  readonly calls: FetchCall[] = [];
  private readonly journal: string[];
  // Keyed by YYYY-MM-DD, so tests set responses with plain strings.
  private readonly responses: Map<string, readonly CourtSlot[]> = new Map<string, readonly CourtSlot[]>();
  private readonly failures: Map<string, unknown> = new Map<string, unknown>();

  constructor(options: FakeBookingProviderOptions = {}) {
    this.journal = options.journal ?? [];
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
    if (this.failures.has(key)) {
      return Promise.reject(this.failures.get(key));
    }
    return Promise.resolve(this.responses.get(key) ?? []);
  }
}
