// The SlotRepository contract (design D18): one set of cases that every implementation must pass, so the in-memory
// fake used by the use-case tests behaves like the DynamoDB adapter. Not a test file itself: each implementation has
// a *.test.ts that calls slotRepositoryContract with a factory (inMemorySlotRepository.test.ts here, and the
// DynamoDB Local test in backend/test/integration from task 5.3). The example cases are followed by Property 7, a
// model-based fast-check property whose run count each implementation chooses (D20).
//
// S03 adds the AP-03 (close) and AP-06 (listOpenForCourtDay) cases, gated by a `patterns` option that defaults to all
// four access patterns (S03 R12.7). DynamoSlotRepository runs with ["AP-01", "AP-02"] until S04 writes the other two
// (S03 D13, R12.6); S04 drops the option.
//
// Feature: 02-walking-skeleton, Property 7: The slot repository behaves like a map keyed by SlotId
// **Validates: Requirements 7.3, 7.4, 7.7**
//
// S03 extends the same model-based property with close (AP-03) and listOpenForCourtDay (AP-06) operations, drawn only
// when the run's `patterns` include them, so the AP-01/AP-02-only DynamoDB Local run keeps S02's exact operation mix.
// Feature: 03-domain-model, Property 10: The slot repository is a map with close and open-only reads
// **Validates: Requirements 12.2, 12.3, 12.4, 12.5, 12.6**
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";
import type { SlotRepository } from "../../src/application/ports/SlotRepository";
import { CourtId } from "../../src/domain/courts/CourtId";
import { LondonDate } from "../../src/domain/shared/LondonDate";
import { CourtSlot } from "../../src/domain/slots/CourtSlot";
import { SlotId } from "../../src/domain/slots/SlotId";
import { buildSlot, DEFAULT_URL, type SlotOverrides } from "../unit/domain/slots/buildSlot";

/** The DATA_MODEL.md §2 access patterns the SlotRepository port covers (S03 R12.1). */
export type SlotAccessPattern = "AP-01" | "AP-02" | "AP-03" | "AP-06";

/** Every pattern, in the order the cases run. The default when no `patterns` option is given (S03 R12.7). */
export const ALL_SLOT_ACCESS_PATTERNS: readonly SlotAccessPattern[] = ["AP-01", "AP-02", "AP-03", "AP-06"];

/**
 * The part of the port S02 built. DynamoSlotRepository implements only this until S04 adds AP-03 and AP-06 (S03 D13),
 * so a run limited to AP-01/AP-02 accepts it; every case, including the AP-03 and AP-06 ones, seeds with `save` and
 * reads back with `listForCourtDay`, so no run can leave these two out.
 */
export type BaseSlotRepository = Pick<SlotRepository, "listForCourtDay" | "save">;

/** Builds the repository under test. Called before each case; may return the same backing store every time. */
export type SlotRepositoryFactory<R extends BaseSlotRepository = SlotRepository> = () => R | Promise<R>;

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
  /**
   * The access patterns whose cases run; all four when omitted (S03 R12.7). The DynamoDB Local run passes
   * ["AP-01", "AP-02"] until S04 implements AP-03 and AP-06 (S03 D13, R12.6). AP-01 and AP-02 are required.
   */
  readonly patterns?: readonly SlotAccessPattern[];
}

/** A run limited to the S02 patterns, which is the only kind that may pass a BaseSlotRepository (S03 D13). */
export interface BaseSlotRepositoryContractOptions extends SlotRepositoryContractOptions {
  readonly patterns: readonly ("AP-01" | "AP-02")[];
}

/**
 * The patterns a run covers: the option as given, or all four. Throws when AP-01 or AP-02 is missing, because every
 * case depends on them (see BaseSlotRepository), so leaving one out would only skip cases silently.
 */
export function slotContractPatterns(options: SlotRepositoryContractOptions = {}): readonly SlotAccessPattern[] {
  const patterns: readonly SlotAccessPattern[] = options.patterns ?? ALL_SLOT_ACCESS_PATTERNS;
  for (const required of ["AP-01", "AP-02"] as const) {
    if (!patterns.includes(required)) {
      throw new Error(`The slot contract needs ${required}: every case saves (AP-02) and lists (AP-01) slots`);
    }
  }
  return patterns;
}

/** Every access pattern, for implementations of the whole port (InMemorySlotRepository, and DynamoDB from S04). */
export function slotRepositoryContract(
  implementation: string,
  create: SlotRepositoryFactory<SlotRepository>,
  options?: SlotRepositoryContractOptions,
): void;
/** AP-01 and AP-02 only, for DynamoSlotRepository until S04 (S03 D13, R12.6). */
export function slotRepositoryContract(
  implementation: string,
  create: SlotRepositoryFactory<BaseSlotRepository>,
  options: BaseSlotRepositoryContractOptions,
): void;
export function slotRepositoryContract(
  implementation: string,
  create: SlotRepositoryFactory<BaseSlotRepository>,
  options: SlotRepositoryContractOptions = {},
): void {
  const patterns: readonly SlotAccessPattern[] = slotContractPatterns(options);
  // Registers a block only for the patterns this run covers, so a skipped pattern shows no case rather than a
  // pending one, and the S02 cases keep their exact names.
  function describeFor(pattern: SlotAccessPattern, name: string, body: () => void): void {
    if (patterns.includes(pattern)) {
      describe(name, body);
    }
  }

  describe(`${implementation} satisfies the SlotRepository contract`, () => {
    let repository: BaseSlotRepository;
    let courtId: string;

    beforeEach(async () => {
      repository = await create();
      courtId = freshCourt();
    });

    // The AP-03 and AP-06 cases only register when the run covers them, and the overloads above allow that only for
    // a factory of the whole port, so the narrowing here can't reach a BaseSlotRepository.
    function full(): SlotRepository {
      return repository as SlotRepository;
    }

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

    // S03 cases. Each pattern's block registers only when the run covers it (R12.6, R12.7).

    function listOpenDay(court: string = courtId, date: string = "2026-12-27"): Promise<readonly CourtSlot[]> {
      return full().listOpenForCourtDay(CourtId.of(court), LondonDate.parse(date));
    }

    function close(startTime: string, at: Date = LATER): Promise<boolean> {
      return full().close(SlotId.of(CourtId.of(courtId), LondonDate.parse("2026-12-27"), startTime), at);
    }

    describeFor("AP-06", "S03 R12.2 / AP-06 listOpenForCourtDay", () => {
      it("returns nothing for a court-day with no saved slot", async () => {
        expect(await listOpenDay()).toEqual([]);
      });

      it("returns the open slots of the court-day as CourtSlots and no closed slot", async () => {
        const open: readonly CourtSlot[] = [
          slot({ startTime: "18:00", spaces: 1 }),
          slot({ startTime: "07:00", spaces: 4, costPence: 0 }),
        ];
        await repository.save(slot({ startTime: "10:00", isOpen: false, spaces: 0 }), AT);
        for (const s of open) {
          await repository.save(s, AT);
        }
        await repository.save(slot({ startTime: "13:00", isOpen: false, spaces: 2 }), AT);

        const listed: readonly CourtSlot[] = await listOpenDay();

        for (const s of listed) {
          expect(s).toBeInstanceOf(CourtSlot);
        }
        expect(views(listed)).toEqual(views(open));
      });

      it("returns no open slot of another date or another court", async () => {
        // The neighbouring court extends this court's ID, so its courtDate key sorts right after this one's: a
        // prefix or range read instead of the exact partition would pick it up (as in Property 7).
        await repository.save(slot({ date: "2026-12-28" }), AT);
        await repository.save(buildSlot({ courtId: `${courtId}-x`, date: "2026-12-27" }), AT);
        await repository.save(slot({ startTime: "13:00" }), AT);

        expect(views(await listOpenDay())).toEqual([view(slot({ startTime: "13:00" }))]);
      });

      it("follows the last save: a slot saved closed drops out and one saved open again comes back", async () => {
        await repository.save(slot({ startTime: "10:00" }), AT);
        await repository.save(slot({ startTime: "13:00", isOpen: false, spaces: 0 }), AT);
        await repository.save(slot({ startTime: "10:00", isOpen: false, spaces: 0 }), LATER);
        const reopened: CourtSlot = slot({ startTime: "13:00", spaces: 3 });
        await repository.save(reopened, LATER);

        expect(views(await listOpenDay())).toEqual([view(reopened)]);
      });
    });

    describeFor("AP-03", "S03 R12.3 / AP-03 close a stored open slot", () => {
      it("returns true and stores the slot closed with its spaces, cost and URL unchanged", async () => {
        const open: CourtSlot = slot({
          startTime: "13:00",
          spaces: 3,
          costPence: 1285,
          bookingUrl: "https://example.org/b",
        });
        await repository.save(open, AT);

        expect(await close("13:00")).toBe(true);

        // Plain literal: the stored state close() must leave, independent of CourtSlot.close().
        expect(views(await listDay())).toEqual([
          {
            id: `${courtId}#2026-12-27#13:00`,
            isOpen: false,
            spaces: 3,
            costPence: 1285,
            bookingUrl: "https://example.org/b",
          },
        ]);
      });

      it("changes only that slot, not another start time, date or court", async () => {
        const neighbours: readonly CourtSlot[] = [
          slot({ startTime: "10:00" }),
          slot({ startTime: "13:00", date: "2026-12-28" }),
          buildSlot({ courtId: `${courtId}-x`, date: "2026-12-27", startTime: "13:00" }),
        ];
        for (const s of neighbours) {
          await repository.save(s, AT);
        }
        await repository.save(slot({ startTime: "13:00" }), AT);

        expect(await close("13:00")).toBe(true);

        expect(views(await listDay())).toEqual(
          views([slot({ startTime: "10:00" }), slot({ startTime: "13:00" }).close()]),
        );
        expect(views(await listDay(courtId, "2026-12-28"))).toEqual(views([neighbours[1] as CourtSlot]));
        expect(views(await listDay(`${courtId}-x`))).toEqual(views([neighbours[2] as CourtSlot]));
      });
    });

    describeFor("AP-03", "S03 R12.4 / AP-03 close changes nothing for a missing or closed slot", () => {
      it("returns false for a slot that was never stored and stores nothing", async () => {
        // DATA_MODEL.md AP-03's attribute_exists condition: an update must not create an item TTL has just deleted.
        await repository.save(slot({ startTime: "10:00" }), AT);

        expect(await close("13:00")).toBe(false);

        expect(views(await listDay())).toEqual([view(slot({ startTime: "10:00" }))]);
      });

      it("returns false for a court-day with no stored slot at all and stores nothing", async () => {
        expect(await close("13:00")).toBe(false);
        expect(await listDay()).toEqual([]);
      });

      it("returns false for a slot stored closed and leaves its state as saved", async () => {
        const closed: CourtSlot = slot({ startTime: "13:00", isOpen: false, spaces: 0, costPence: 1400 });
        await repository.save(closed, AT);

        expect(await close("13:00")).toBe(false);

        expect(views(await listDay())).toEqual([view(closed)]);
      });

      it("returns false for a second close of the same slot", async () => {
        await repository.save(slot({ startTime: "13:00" }), AT);

        expect(await close("13:00", AT)).toBe(true);
        expect(await close("13:00", LATER)).toBe(false);

        expect(views(await listDay())).toEqual(views([slot({ startTime: "13:00" }).close()]));
      });

      it("returns true again once the slot is saved open after being closed", async () => {
        await repository.save(slot({ startTime: "13:00" }), AT);
        await close("13:00", AT);
        await repository.save(slot({ startTime: "13:00", spaces: 1 }), LATER);

        expect(await close("13:00", LATER)).toBe(true);

        expect(views(await listDay())).toEqual(views([slot({ startTime: "13:00", spaces: 1 }).close()]));
      });
    });

    slotRepositoryMapProperty(create, options.propertyRuns ?? 100, patterns);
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
/** S03 AP-03: close one SlotId of the pool, which may be stored open, stored closed or not stored at all. */
interface CloseOp {
  readonly kind: "close";
  readonly court: Index;
  readonly date: Index;
  readonly startTime: string;
  readonly at: Date;
}
/** S03 AP-06: read the open slots of one court-day. */
interface ListOpenOp {
  readonly kind: "list-open";
  readonly court: Index;
  readonly date: Index;
}
type Op = SaveOp | ListOp | CloseOp | ListOpenOp;

const indexArb: fc.Arbitrary<Index> = fc.constantFrom<Index>(0, 1);

const START_TIMES: readonly string[] = ["00:00", "07:00", "10:00", "13:30", "18:00", "23:59"];

const stateArb: fc.Arbitrary<SlotState> = fc.record({
  isOpen: fc.boolean(),
  spaces: fc.integer({ min: 0, max: 50 }),
  costPence: fc.integer({ min: 0, max: 100_000 }),
  // Only https URLs are valid CourtSlots; two values are enough to show the URL is stored per save, not derived.
  bookingUrl: fc.constantFrom(DEFAULT_URL, "https://example.org/book"),
});

const atArb: fc.Arbitrary<Date> = fc.date({
  min: new Date("2000-01-01T00:00:00Z"),
  max: new Date("2100-12-31T23:59:59Z"),
  noInvalidDate: true,
});

const saveOpArb: fc.Arbitrary<SaveOp> = fc.record({
  kind: fc.constant("save" as const),
  court: indexArb,
  date: indexArb,
  startTime: fc.constantFrom(...START_TIMES),
  state: stateArb,
  at: atArb,
});

const listOpArb: fc.Arbitrary<ListOp> = fc.record({
  kind: fc.constant("list" as const),
  court: indexArb,
  date: indexArb,
});

// S02's operation mix, unchanged, for runs limited to AP-01/AP-02 (the DynamoDB Local run until S04).
const opArb: fc.Arbitrary<Op> = fc.oneof({ weight: 3, arbitrary: saveOpArb }, { weight: 1, arbitrary: listOpArb });

// Same start-time pool as saves, so a close hits a stored open slot, a stored closed one, or nothing (R12.3, R12.4).
const closeOpArb: fc.Arbitrary<CloseOp> = fc.record({
  kind: fc.constant("close" as const),
  court: indexArb,
  date: indexArb,
  startTime: fc.constantFrom(...START_TIMES),
  at: atArb,
});

const listOpenOpArb: fc.Arbitrary<ListOpenOp> = fc.record({
  kind: fc.constant("list-open" as const),
  court: indexArb,
  date: indexArb,
});

/**
 * The operation mix for a run's patterns: S02's exact arbitrary when neither AP-03 nor AP-06 is covered, otherwise
 * S02's operations plus close (weight 2, so repeated and missing closes come up) and listOpenForCourtDay.
 */
function opArbFor(patterns: readonly SlotAccessPattern[]): fc.Arbitrary<Op> {
  const extra: { weight: number; arbitrary: fc.Arbitrary<Op> }[] = [];
  if (patterns.includes("AP-03")) {
    extra.push({ weight: 2, arbitrary: closeOpArb });
  }
  if (patterns.includes("AP-06")) {
    extra.push({ weight: 1, arbitrary: listOpenOpArb });
  }
  if (extra.length === 0) {
    return opArb;
  }
  return fc.oneof({ weight: 3, arbitrary: saveOpArb }, { weight: 1, arbitrary: listOpArb }, ...extra);
}

// Day offset from 2000-01-01 up to the end of 2099, so base date + 1 stays inside the 2000–2100 range (D20).
const baseDayArb: fc.Arbitrary<number> = fc.integer({ min: 0, max: 36_524 });

// Typed for the S02 part of the port, so it runs on every implementation. The close and listOpenForCourtDay
// operations (Property 10) are drawn only when `patterns` include AP-03 or AP-06, which the contract's overloads
// allow only for a factory of the whole port. The describe and it names are S02's, kept unchanged (S03 R24.1).
function slotRepositoryMapProperty(
  create: SlotRepositoryFactory<BaseSlotRepository>,
  numRuns: number,
  patterns: readonly SlotAccessPattern[],
): void {
  const runOpArb: fc.Arbitrary<Op> = opArbFor(patterns);
  const checksOpenReads: boolean = patterns.includes("AP-06");
  describe("R7.3, R7.4, R7.7 Property 7: behaves like a map keyed by SlotId", () => {
    it(
      "lists, for every court-day, the last saved state of each of its SlotIds and nothing else",
      async () => {
        await fc.assert(
          fc.asyncProperty(baseDayArb, fc.array(runOpArb, { minLength: 1, maxLength: 20 }), async (baseDay, ops) => {
            const repository: BaseSlotRepository = await create();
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
            // Only reached for close and list-open operations, which opArbFor draws only for whole-port runs.
            function full(): SlotRepository {
              return repository as SlotRepository;
            }
            // R12.2: the model's open slots of the court-day, filtered on the stored state, not on the repository.
            function expectedOpen(court: Index, date: Index): SlotView[] {
              return expected(court, date).filter((s: SlotView) => s.isOpen);
            }
            async function actualOpen(court: Index, date: Index): Promise<SlotView[]> {
              return views(await full().listOpenForCourtDay(courts[court], dates[date]));
            }

            for (const op of ops) {
              if (op.kind === "save") {
                const saved: CourtSlot = CourtSlot.create({
                  id: SlotId.of(courts[op.court], dates[op.date], op.startTime),
                  ...op.state,
                });
                await repository.save(saved, op.at);
                model.set(saved.id.toString(), saved);
              } else if (op.kind === "list") {
                expect(await actual(op.court, op.date)).toEqual(expected(op.court, op.date));
              } else if (op.kind === "close") {
                const id: SlotId = SlotId.of(courts[op.court], dates[op.date], op.startTime);
                const stored: CourtSlot | undefined = model.get(id.toString());
                const wasOpen: boolean = stored?.isOpen === true;
                // R12.3 / R12.4: true exactly when the stored slot is open; false for a missing or closed one.
                expect(await full().close(id, op.at)).toBe(wasOpen);
                if (stored !== undefined && wasOpen) {
                  // Built from the stored fields rather than with CourtSlot.close(), so the oracle doesn't rely on
                  // the method the fake uses: closed, with spaces, cost and URL unchanged (R12.3).
                  model.set(
                    id.toString(),
                    CourtSlot.create({
                      id,
                      isOpen: false,
                      spaces: stored.spaces,
                      costPence: stored.costPence,
                      bookingUrl: stored.bookingUrl,
                    }),
                  );
                }
                // The court-day straight after the close: the one slot changed, or nothing changed (R12.4).
                expect(await actual(op.court, op.date)).toEqual(expected(op.court, op.date));
              } else {
                expect(await actualOpen(op.court, op.date)).toEqual(expectedOpen(op.court, op.date));
              }
            }
            // After the whole sequence, every court-day in the run, including ones never saved to.
            for (const court of INDICES) {
              for (const date of INDICES) {
                expect(await actual(court, date)).toEqual(expected(court, date));
                if (checksOpenReads) {
                  expect(await actualOpen(court, date)).toEqual(expectedOpen(court, date));
                }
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
