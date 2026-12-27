// The SlotRepository contract (design D18): one set of cases that every implementation must pass, so the in-memory
// fake used by the use-case tests behaves like the DynamoDB adapter. Not a test file itself: each implementation has
// a *.test.ts that calls slotRepositoryContract with a factory (inMemorySlotRepository.test.ts here, and the
// DynamoDB Local test in backend/test/integration from task 5.3). The example cases are followed by Property 7, a
// model-based fast-check property whose run count each implementation chooses (D20).
//
// Feature: 02-walking-skeleton, Property 7: The slot repository behaves like a map keyed by SlotId
// **Validates: Requirements 7.3, 7.4, 7.7**
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";
import type { SlotRepository } from "../../src/application/ports/SlotRepository";
import { CourtId } from "../../src/domain/courts/CourtId";
import { LondonDate } from "../../src/domain/shared/LondonDate";
import { CourtSlot } from "../../src/domain/slots/CourtSlot";
import { SlotId } from "../../src/domain/slots/SlotId";
import { buildSlot, DEFAULT_URL, type SlotOverrides } from "../unit/domain/slots/buildSlot";

/** Builds the repository under test. Called before each case; may return the same backing store every time. */
export type SlotRepositoryFactory = () => SlotRepository | Promise<SlotRepository>;

/** The fields a caller can observe through the port, as plain values so a failing case prints a readable diff. */
interface SlotView {
  readonly id: string;
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
  readonly bookingUrl: string;
}

function view(slot: CourtSlot): SlotView {
  return {
    id: slot.id.toString(),
    isOpen: slot.isOpen,
    spaces: slot.spaces,
    costPence: slot.costPence,
    bookingUrl: slot.bookingUrl,
  };
}

// AP-01 returns a court-day in any order, so compare sorted.
function views(slots: readonly CourtSlot[]): SlotView[] {
  return slots.map(view).sort((a: SlotView, b: SlotView) => a.id.localeCompare(b.id));
}

// An implementation may keep one store across cases (the DynamoDB test uses one table per file, D17), so each case
// works on court IDs no other case or earlier run uses. The run suffix guards against a table reused across runs.
const RUN: string = Date.now().toString(36);
let courtCounter: number = 0;
function freshCourt(): string {
  courtCounter += 1;
  return `contract-${RUN}-${courtCounter}`;
}

const AT: Date = new Date("2026-12-27T10:00:00Z");
const LATER: Date = new Date("2026-12-27T10:15:00Z");

export interface SlotRepositoryContractOptions {
  /** fast-check runs for the model-based property (D20): 100 by default, fewer (at least 25) on DynamoDB Local. */
  readonly propertyRuns?: number;
}

export function slotRepositoryContract(
  implementation: string,
  create: SlotRepositoryFactory,
  options: SlotRepositoryContractOptions = {},
): void {
  describe(`${implementation} satisfies the SlotRepository contract`, () => {
    let repository: SlotRepository;
    let courtId: string;

    beforeEach(async () => {
      repository = await create();
      courtId = freshCourt();
    });

    function slot(overrides: SlotOverrides = {}): CourtSlot {
      return buildSlot({ courtId, date: "2026-12-27", ...overrides });
    }

    function listDay(court: string = courtId, date: string = "2026-12-27"): Promise<readonly CourtSlot[]> {
      return repository.listForCourtDay(CourtId.of(court), LondonDate.parse(date));
    }

    describe("R7.3 / AP-01 listForCourtDay", () => {
      it("returns nothing for a court-day with no saved slot", async () => {
        expect(await listDay()).toEqual([]);
      });

      it("returns no slot of another date or another court", async () => {
        const otherCourt: string = freshCourt();
        await repository.save(slot({ date: "2026-12-28" }), AT);
        await repository.save(buildSlot({ courtId: otherCourt, date: "2026-12-27" }), AT);
        await repository.save(slot({ startTime: "13:00" }), AT);

        expect(views(await listDay())).toEqual([view(slot({ startTime: "13:00" }))]);
      });
    });

    describe("R7.1, R7.3 / AP-02 then AP-01", () => {
      it("returns a saved slot as a CourtSlot with the same ID and state", async () => {
        const saved: CourtSlot = slot({ startTime: "13:00", isOpen: true, spaces: 3, costPence: 1285 });
        await repository.save(saved, AT);

        const listed: readonly CourtSlot[] = await listDay();

        expect(listed).toHaveLength(1);
        expect(listed[0]).toBeInstanceOf(CourtSlot);
        expect(listed[0]?.id.equals(saved.id)).toBe(true);
        expect(views(listed)).toEqual([view(saved)]);
      });

      it("returns every saved slot of the court-day", async () => {
        const saved: readonly CourtSlot[] = [
          slot({ startTime: "18:00" }),
          slot({ startTime: "07:00", isOpen: false, spaces: 0 }),
          slot({ startTime: "13:00", spaces: 5, costPence: 0 }),
        ];
        for (const s of saved) {
          await repository.save(s, AT);
        }

        expect(views(await listDay())).toEqual(views(saved));
      });
    });

    describe("R7.4 / AP-02 save replaces a stored slot", () => {
      it("returns only the last saved state for a SlotId saved twice", async () => {
        await repository.save(slot({ spaces: 2 }), AT);
        const last: CourtSlot = slot({ isOpen: false, spaces: 0, costPence: 1400 });
        await repository.save(last, LATER);

        expect(views(await listDay())).toEqual([view(last)]);
      });
    });

    slotRepositoryMapProperty(create, options.propertyRuns ?? 100);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Property 7: the slot repository behaves like a map keyed by SlotId.

/** A slot's observable state, without its ID, so the generator can draw it independently of where it is saved. */
interface SlotState {
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
  readonly bookingUrl: string;
}

// Indices into the run's 2 courts × 2 dates and a small start-time pool, so saves often hit the same SlotId (R7.4)
// and the same court-day, while the other three court-days stay as neighbours that AP-01 must not return (R7.3).
type Index = 0 | 1;
const INDICES: readonly Index[] = [0, 1];
interface SaveOp {
  readonly kind: "save";
  readonly court: Index;
  readonly date: Index;
  readonly startTime: string;
  readonly state: SlotState;
  readonly at: Date;
}
interface ListOp {
  readonly kind: "list";
  readonly court: Index;
  readonly date: Index;
}
type Op = SaveOp | ListOp;

const indexArb: fc.Arbitrary<Index> = fc.constantFrom<Index>(0, 1);

const START_TIMES: readonly string[] = ["00:00", "07:00", "10:00", "13:30", "18:00", "23:59"];

const stateArb: fc.Arbitrary<SlotState> = fc.record({
  isOpen: fc.boolean(),
  spaces: fc.integer({ min: 0, max: 50 }),
  costPence: fc.integer({ min: 0, max: 100_000 }),
  // Only https URLs are valid CourtSlots; two values are enough to show the URL is stored per save, not derived.
  bookingUrl: fc.constantFrom(DEFAULT_URL, "https://example.org/book"),
});

const opArb: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("save" as const),
      court: indexArb,
      date: indexArb,
      startTime: fc.constantFrom(...START_TIMES),
      state: stateArb,
      at: fc.date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2100-12-31T23:59:59Z"), noInvalidDate: true }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("list" as const),
      court: indexArb,
      date: indexArb,
    }),
  },
);

// Day offset from 2000-01-01 up to the end of 2099, so base date + 1 stays inside the 2000–2100 range (D20).
const baseDayArb: fc.Arbitrary<number> = fc.integer({ min: 0, max: 36_524 });

function slotRepositoryMapProperty(create: SlotRepositoryFactory, numRuns: number): void {
  describe("R7.3, R7.4, R7.7 Property 7: behaves like a map keyed by SlotId", () => {
    it(
      "lists, for every court-day, the last saved state of each of its SlotIds and nothing else",
      async () => {
        await fc.assert(
          fc.asyncProperty(baseDayArb, fc.array(opArb, { minLength: 1, maxLength: 20 }), async (baseDay, ops) => {
            const repository: SlotRepository = await create();
            // Fresh court IDs per run (and per shrink replay), so a shared DynamoDB table holds nothing from earlier
            // runs. The second court extends the first's ID, so its courtDate key sorts right after the first's: a
            // prefix or range read instead of the exact partition would pick it up.
            const base: string = freshCourt();
            const courts: readonly [CourtId, CourtId] = [CourtId.of(base), CourtId.of(`${base}-x`)];
            const first: LondonDate = LondonDate.parse("2000-01-01").plusDays(baseDay);
            const dates: readonly [LondonDate, LondonDate] = [first, first.plusDays(1)];

            // The oracle: a Map keyed by SlotId.toString(), where a later save replaces an earlier one. It filters by
            // the SlotId's own court and date, not by the repository's key format.
            const model: Map<string, CourtSlot> = new Map<string, CourtSlot>();
            function expected(court: Index, date: Index): SlotView[] {
              return views(
                [...model.values()].filter(
                  (s: CourtSlot) => s.id.courtId.equals(courts[court]) && s.id.date.equals(dates[date]),
                ),
              );
            }
            async function actual(court: Index, date: Index): Promise<SlotView[]> {
              return views(await repository.listForCourtDay(courts[court], dates[date]));
            }

            for (const op of ops) {
              if (op.kind === "save") {
                const saved: CourtSlot = CourtSlot.create({
                  id: SlotId.of(courts[op.court], dates[op.date], op.startTime),
                  ...op.state,
                });
                await repository.save(saved, op.at);
                model.set(saved.id.toString(), saved);
              } else {
                expect(await actual(op.court, op.date)).toEqual(expected(op.court, op.date));
              }
            }
            // After the whole sequence, every court-day in the run, including ones never saved to.
            for (const court of INDICES) {
              for (const date of INDICES) {
                expect(await actual(court, date)).toEqual(expected(court, date));
              }
            }
          }),
          { numRuns },
        );
      },
      // DynamoDB Local serves each run's ~25 requests in milliseconds, but a cold container can be slower.
      120_000,
    );
  });
}
