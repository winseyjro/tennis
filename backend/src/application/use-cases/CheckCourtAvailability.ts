import type { Court } from "../../domain/courts/Court";
import type { CourtCatalogue } from "../../domain/courts/CourtCatalogue";
import type { CourtId } from "../../domain/courts/CourtId";
import { LondonDate } from "../../domain/shared/LondonDate";
import type { CourtSlot } from "../../domain/slots/CourtSlot";
import { SlotChangeDetector, type SlotDiff } from "../../domain/slots/SlotChangeDetector";
import type { BookingProvider } from "../ports/BookingProvider";
import type { BookingProviders } from "../ports/BookingProviders";
import type { Clock } from "../ports/Clock";
import type { SlotRepository } from "../ports/SlotRepository";

/** How many London dates one check covers: today and the next 6 (DATA_MODEL.md §4). */
const DAYS_CHECKED: number = 7;

export interface CheckCourtAvailabilityResult {
  readonly courtId: string;
  readonly dates: readonly string[]; // the 7 London dates checked, in order
  readonly slotsFetched: number; // open slots returned by the provider, all dates
  readonly slotsWritten: number; // AP-02 writes, all dates
}

/** The worker's job for one court: fetch the London week, compare with what is stored (AP-01), write changes (AP-02). */
export class CheckCourtAvailability {
  constructor(
    private readonly catalogue: CourtCatalogue,
    private readonly providers: BookingProviders,
    // Only AP-01 and AP-02, so DynamoSlotRepository can supply it until S04 (S03 D13). S05 adds "close" and applies
    // the detector's toClose (AP-03); until then the worker writes only new or changed slots, as in S02.
    private readonly slots: Pick<SlotRepository, "listForCourtDay" | "save">,
    private readonly clock: Clock,
    private readonly detector: SlotChangeDetector = new SlotChangeDetector(),
  ) {}

  /** Throws ValidationError for an unknown court, and lets provider and repository errors propagate (D4). */
  async execute(courtId: CourtId): Promise<CheckCourtAvailabilityResult> {
    // Looked up first, so an unknown court fails before any call to Better or DynamoDB (R6.8).
    const court: Court = this.catalogue.get(courtId);
    const provider: BookingProvider = this.providers.forCourt(court);
    const dates: readonly LondonDate[] = LondonDate.today(this.clock.now()).next(DAYS_CHECKED);

    let slotsFetched: number = 0;
    let slotsWritten: number = 0;
    // One date after another (S05 parallelises). Any error stops the check and propagates, so SQS retries the whole
    // message; writes are idempotent, so dates already written are harmless to repeat (D4).
    for (const date of dates) {
      const fetched: readonly CourtSlot[] = await provider.fetchAvailability(court, date);
      // Read after the fetch, so the comparison is against the freshest stored state for this court-day (R6.3).
      const stored: readonly CourtSlot[] = await this.slots.listForCourtDay(court.id, date);
      const diff: SlotDiff = this.detector.diff(stored, fetched);
      const at: Date = this.clock.now();
      // The writes for one date are independent items, so they go in parallel (design, scheduled-run sequence).
      await Promise.all(diff.toWrite.map((slot: CourtSlot) => this.slots.save(slot, at)));
      slotsFetched += fetched.length;
      slotsWritten += diff.toWrite.length;
    }

    return {
      courtId: court.id.value,
      dates: dates.map((date: LondonDate) => date.toString()),
      slotsFetched,
      slotsWritten,
    };
  }
}
