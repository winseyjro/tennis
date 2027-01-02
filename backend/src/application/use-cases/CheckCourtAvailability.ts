import type { Court } from "../../domain/courts/Court";
import type { CourtCatalogue } from "../../domain/courts/CourtCatalogue";
import type { CourtId } from "../../domain/courts/CourtId";
import { datesToCheck } from "../../domain/courts/datesToCheck";
import { LondonDate } from "../../domain/shared/LondonDate";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import { SlotChangeDetector, type SlotDiff } from "../../domain/slots/SlotChangeDetector";
import type { BookingProvider } from "../ports/BookingProvider";
import type { BookingProviders } from "../ports/BookingProviders";
import type { Clock } from "../ports/Clock";
import type { SlotRepository } from "../ports/SlotRepository";

/** The work that succeeded, summed over the dates checked. */
export interface CourtCheckCounts {
  readonly slotsFetched: number; // open slots returned by every fetch that succeeded
  readonly slotsWritten: number; // AP-02 calls that resolved
  readonly slotsClosed: number; // AP-03 calls that resolved true
}

export interface CheckCourtAvailabilityResult extends CourtCheckCounts {
  readonly courtId: string;
  readonly dates: readonly string[]; // the London dates checked (6 or 7), YYYY-MM-DD, in date order
}

export interface FailedDate {
  readonly date: string; // YYYY-MM-DD
  readonly error: Error; // the first error raised for that date (D13)
}

/**
 * Thrown after every date has finished when at least one date failed (R6.4). It lives next to the use case because
 * it is the use case's partial-failure result, and domain/ doesn't change in S05 (D14).
 */
export class CourtCheckError extends Error {
  // The worker logs an error's name (R7.3); without this it would read "Error".
  override readonly name: string = "CourtCheckError";

  constructor(
    readonly courtId: string,
    readonly dates: readonly string[],
    readonly failedDates: readonly FailedDate[], // in date order
    readonly counts: CourtCheckCounts,
  ) {
    super(describeFailure(courtId, dates.length, failedDates));
  }
}

/** One date's outcome. checkDate resolves with this instead of rejecting, so one date can't cut the others short. */
interface DateOutcome extends CourtCheckCounts {
  readonly error?: Error;
}

/**
 * The worker's job for one court: fetch the London week, compare each date with what is stored (AP-01), write new
 * or changed slots (AP-02) and close vanished ones (AP-03).
 */
export class CheckCourtAvailability {
  constructor(
    private readonly catalogue: CourtCatalogue,
    private readonly providers: BookingProviders,
    private readonly slots: Pick<SlotRepository, "listForCourtDay" | "save" | "close">,
    private readonly clock: Clock,
    private readonly detector: SlotChangeDetector = new SlotChangeDetector(),
  ) { }

  /**
   * Throws ValidationError for an unknown court, before any call (R6.5). Throws CourtCheckError, once every date has
   * finished, if any date failed (R6.4).
   */
  async execute(courtId: CourtId): Promise<CheckCourtAvailabilityResult> {
    // Looked up first, so an unknown court fails before any call to Better or DynamoDB (R6.5).
    const court: Court = this.catalogue.get(courtId);
    const provider: BookingProvider = this.providers.forCourt(court);
    // One clock read for the week, so a check that runs across midnight still covers one consistent week (R3.1).
    // Each court covers its own booking window, so a venue's newest day is seen (S12 D5); a court's extra day joins it
    // from the 22:00 run (S19).
    const dates: readonly LondonDate[] = datesToCheck(court, this.clock.now());

    // map() calls checkDate for every date before anything is awaited, and each call starts its fetch before its
    // own first await, so all the fetches are in flight before any completes (R3.1). A check then takes about as long
    // as its slowest date. outcomes[i] belongs to dates[i] whatever order they finish in (R3.4).
    const outcomes: readonly DateOutcome[] = await Promise.all(
      dates.map((date: LondonDate) => this.checkDate(provider, court, date)),
    );

    const counts: CourtCheckCounts = {
      slotsFetched: sum(outcomes, (outcome: DateOutcome) => outcome.slotsFetched),
      slotsWritten: sum(outcomes, (outcome: DateOutcome) => outcome.slotsWritten),
      slotsClosed: sum(outcomes, (outcome: DateOutcome) => outcome.slotsClosed),
    };
    const dateStrings: string[] = dates.map((date: LondonDate) => date.toString());
    const failedDates: FailedDate[] = [];
    outcomes.forEach((outcome: DateOutcome, index: number): void => {
      if (outcome.error !== undefined) {
        failedDates.push({ date: dateStrings[index] as string, error: outcome.error });
      }
    });
    // Failing the whole record lets SQS retry it; that is safe because AP-02 rewrites the same state and AP-03's
    // guard turns a repeated close into a no-op (D2).
    if (failedDates.length > 0) {
      throw new CourtCheckError(court.id.value, dateStrings, failedDates, counts);
    }

    return { courtId: court.id.value, dates: dateStrings, ...counts };
  }

  /** Never rejects: a failure becomes the outcome's error, with the counts of the work that succeeded (D13). */
  private async checkDate(provider: BookingProvider, court: Court, date: LondonDate): Promise<DateOutcome> {
    let fetched: readonly CourtSlot[];
    try {
      // BetterProvider turns Better's 422 date error into [], so an unreleased date arrives here as an empty one,
      // and its stored open slots are closed like those of any date Better lists nothing for (R3.5, D20).
      fetched = await provider.fetchAvailability(court, date);
    } catch (error: unknown) {
      return { slotsFetched: 0, slotsWritten: 0, slotsClosed: 0, error: asError(error) };
    }

    let diff: SlotDiff;
    try {
      // Read after this date's fetch, so the comparison is against the freshest stored state (R3.2).
      const stored: readonly CourtSlot[] = await this.slots.listForCourtDay(court.id, date);
      diff = this.detector.diff(stored, fetched);
    } catch (error: unknown) {
      // No write for a date whose stored state or diff is unknown (R6.2); the fetch itself still succeeded.
      return { slotsFetched: fetched.length, slotsWritten: 0, slotsClosed: 0, error: asError(error) };
    }

    const at: Date = this.clock.now();
    // allSettled, so one failed write doesn't stop the date's other writes (R6.3). They are independent items.
    const saves: Promise<PromiseSettledResult<void>[]> = Promise.allSettled(
      diff.toWrite.map((slot: CourtSlot) => this.slots.save(slot, at)),
    );
    const closes: Promise<PromiseSettledResult<boolean>[]> = Promise.allSettled(
      diff.toClose.map((slot: CourtSlot) => this.slots.close(slot.id, at)),
    );
    const [saved, closed] = await Promise.all([saves, closes]);

    // Saves before closes, so "first error" follows call order (D13).
    const rejected: PromiseRejectedResult | undefined = [...saved, ...closed].find(isRejected);
    return {
      slotsFetched: fetched.length,
      slotsWritten: saved.filter((result: PromiseSettledResult<void>) => result.status === "fulfilled").length,
      // A close that resolves false lost a race with another writer: not an error, and nothing was closed (R5.3).
      slotsClosed: closed.filter(
        (result: PromiseSettledResult<boolean>) => result.status === "fulfilled" && result.value,
      ).length,
      ...(rejected === undefined ? {} : { error: asError(rejected.reason) }),
    };
  }
}

function isRejected(result: PromiseSettledResult<unknown>): result is PromiseRejectedResult {
  return result.status === "rejected";
}

function sum(outcomes: readonly DateOutcome[], count: (outcome: DateOutcome) => number): number {
  return outcomes.reduce((total: number, outcome: DateOutcome) => total + count(outcome), 0);
}

function describeFailure(courtId: string, dateCount: number, failedDates: readonly FailedDate[]): string {
  const details: string = failedDates
    .map((failed: FailedDate) => `${failed.date} ${failed.error.name}: ${failed.error.message}`)
    .join("; ");
  return `Court check for ${courtId} failed on ${failedDates.length} of ${dateCount} dates: ${details}`;
}

// Anything can be thrown in JavaScript; FailedDate.error needs a name and message, as the worker's log line does.
function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
