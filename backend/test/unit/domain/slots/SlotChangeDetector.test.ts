import { ValidationError } from "../../../../src/domain/shared/errors";
import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotChangeDetector, type SlotDiff } from "../../../../src/domain/slots/SlotChangeDetector";
import { buildSlot } from "./buildSlot";

const detector: SlotChangeDetector = new SlotChangeDetector();

function written(stored: readonly CourtSlot[], fetched: readonly CourtSlot[]): readonly CourtSlot[] {
  const diff: SlotDiff = detector.diff(stored, fetched);
  return diff.toWrite;
}

describe("R6.4 / AP-02 SlotChangeDetector.diff writes only new or changed slots", () => {
  it("writes a fetched slot with no stored slot of the same SlotId", () => {
    const fresh: CourtSlot = buildSlot({ startTime: "13:00" });
    expect(written([buildSlot({ startTime: "10:00" })], [fresh])).toEqual([fresh]);
  });

  it("writes every fetched slot when nothing is stored (the first run)", () => {
    const fetched: readonly CourtSlot[] = [buildSlot({ startTime: "13:00" }), buildSlot({ startTime: "14:00" })];
    expect(written([], fetched)).toEqual(fetched);
  });

  // Skipping unchanged slots is what stops a stream record per slot per run (DATA_MODEL.md §4 AP-02).
  it("skips a fetched slot whose stored state is the same", () => {
    expect(written([buildSlot()], [buildSlot()])).toEqual([]);
  });

  it("skips a slot whose only difference is bookingUrl", () => {
    expect(written([buildSlot({ bookingUrl: "https://example.org/old" })], [buildSlot()])).toEqual([]);
  });

  it("writes a slot whose spaces changed", () => {
    const fetched: CourtSlot = buildSlot({ spaces: 4 });
    expect(written([buildSlot({ spaces: 2 })], [fetched])).toEqual([fetched]);
  });

  it("writes a slot whose cost changed", () => {
    const fetched: CourtSlot = buildSlot({ costPence: 1400 });
    expect(written([buildSlot({ costPence: 1285 })], [fetched])).toEqual([fetched]);
  });

  it("writes a slot that was stored closed and is fetched open (reopened)", () => {
    const fetched: CourtSlot = buildSlot({ isOpen: true, spaces: 1 });
    expect(written([buildSlot({ isOpen: false, spaces: 0 })], [fetched])).toEqual([fetched]);
  });

  // D3/D30: S02 has no toClose, so a stored slot that is no longer fetched is left alone.
  it("writes nothing for a stored slot that wasn't fetched", () => {
    expect(written([buildSlot({ startTime: "10:00" }), buildSlot({ startTime: "11:00" })], [])).toEqual([]);
  });

  it("returns the fetched instances, each once, in fetched order", () => {
    const fetched: readonly CourtSlot[] = [
      buildSlot({ startTime: "18:00" }), // new
      buildSlot({ startTime: "09:00" }), // unchanged
      buildSlot({ startTime: "13:00", spaces: 5 }), // changed
      buildSlot({ startTime: "07:00" }), // new
    ];
    const stored: readonly CourtSlot[] = [
      buildSlot({ startTime: "13:00", spaces: 1 }),
      buildSlot({ startTime: "09:00" }),
    ];
    const toWrite: readonly CourtSlot[] = written(stored, fetched);
    expect(toWrite).toHaveLength(3);
    expect(toWrite[0]).toBe(fetched[0]);
    expect(toWrite[1]).toBe(fetched[2]);
    expect(toWrite[2]).toBe(fetched[3]);
  });
});

describe("R6.6 SlotChangeDetector.diff rejects fetched slots that repeat a SlotId", () => {
  it("throws a ValidationError", () => {
    const fetched: readonly CourtSlot[] = [buildSlot({ startTime: "10:00" }), buildSlot({ startTime: "10:00", spaces: 3 })];
    expect(() => detector.diff([], fetched)).toThrow(ValidationError);
  });
});

// S03 criteria are prefixed "S03" because the S02 cases above use S02's requirement numbers.

function closed(stored: readonly CourtSlot[], fetched: readonly CourtSlot[]): readonly CourtSlot[] {
  const diff: SlotDiff = detector.diff(stored, fetched);
  return diff.toClose;
}

/** The error `fn` throws, so a test can check what it names as well as its type. */
function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected the call to throw");
}

describe("S03 R10.1 SlotChangeDetector.diff keeps the S02 toWrite rule", () => {
  // The S02 scenarios above in which every stored slot is fetched again, so none has vanished: toWrite must be what
  // S02 gave and toClose must be empty. The vanished-slot S02 cases are covered under R10.2.
  interface Scenario {
    readonly name: string;
    readonly stored: readonly CourtSlot[];
    readonly fetched: readonly CourtSlot[];
    /** Indices into `fetched` that S02 writes. */
    readonly writes: readonly number[];
  }
  const scenarios: readonly Scenario[] = [
    { name: "first run, nothing stored", stored: [], fetched: [buildSlot({ startTime: "13:00" }), buildSlot()], writes: [0, 1] },
    { name: "unchanged", stored: [buildSlot()], fetched: [buildSlot()], writes: [] },
    {
      name: "bookingUrl only differs",
      stored: [buildSlot({ bookingUrl: "https://example.org/old" })],
      fetched: [buildSlot()],
      writes: [],
    },
    { name: "spaces changed", stored: [buildSlot({ spaces: 2 })], fetched: [buildSlot({ spaces: 4 })], writes: [0] },
    { name: "cost changed", stored: [buildSlot({ costPence: 1285 })], fetched: [buildSlot({ costPence: 1400 })], writes: [0] },
    {
      name: "reopened",
      stored: [buildSlot({ isOpen: false, spaces: 0 })],
      fetched: [buildSlot({ isOpen: true, spaces: 1 })],
      writes: [0],
    },
    {
      name: "mixed, in fetched order",
      stored: [buildSlot({ startTime: "13:00", spaces: 1 }), buildSlot({ startTime: "09:00" })],
      fetched: [
        buildSlot({ startTime: "18:00" }),
        buildSlot({ startTime: "09:00" }),
        buildSlot({ startTime: "13:00", spaces: 5 }),
        buildSlot({ startTime: "07:00" }),
      ],
      writes: [0, 2, 3],
    },
  ];

  it.each(scenarios)("$name: toWrite is the S02 result and toClose is empty", ({ stored, fetched, writes }: Scenario) => {
    const diff: SlotDiff = detector.diff(stored, fetched);
    expect(diff.toWrite.map((slot: CourtSlot) => fetched.indexOf(slot))).toEqual(writes);
    expect(diff.toClose).toEqual([]);
  });
});

describe("S03 R10.2 / AP-03 SlotChangeDetector.diff closes stored open slots the provider no longer lists", () => {
  it("puts a stored open slot that wasn't fetched in toClose", () => {
    const vanished: CourtSlot = buildSlot({ startTime: "10:00" });
    const toClose: readonly CourtSlot[] = closed([vanished], [buildSlot({ startTime: "13:00" })]);
    expect(toClose).toHaveLength(1);
    // The stored slot itself: S05 closes it with AP-03 (CourtSlot.close keeps its other fields, D14).
    expect(toClose[0]).toBe(vanished);
  });

  // The S02 case "writes nothing for a stored slot that wasn't fetched": toWrite is still empty, and now both slots close.
  it("closes every stored open slot when nothing is fetched, and writes nothing", () => {
    const stored: readonly CourtSlot[] = [buildSlot({ startTime: "10:00" }), buildSlot({ startTime: "11:00" })];
    const diff: SlotDiff = detector.diff(stored, []);
    expect(diff.toWrite).toEqual([]);
    expect(diff.toClose).toHaveLength(2);
    expect(diff.toClose[0]).toBe(stored[0]);
    expect(diff.toClose[1]).toBe(stored[1]);
  });

  it("returns several vanished slots in stored order, not start-time order, and leaves fetched ones out", () => {
    const stored: readonly CourtSlot[] = [
      buildSlot({ startTime: "18:00" }), // vanished
      buildSlot({ startTime: "13:00" }), // fetched again
      buildSlot({ startTime: "09:00" }), // vanished
      buildSlot({ startTime: "11:00", spaces: 1 }), // fetched with another state
    ];
    const fetched: readonly CourtSlot[] = [buildSlot({ startTime: "11:00", spaces: 3 }), buildSlot({ startTime: "13:00" })];
    const toClose: readonly CourtSlot[] = closed(stored, fetched);
    expect(toClose).toHaveLength(2);
    expect(toClose[0]).toBe(stored[0]);
    expect(toClose[1]).toBe(stored[2]);
  });
});

describe("S03 R10.3 SlotChangeDetector.diff leaves already-closed vanished slots out of toClose", () => {
  // Closing them again would be an AP-03 no-op write, which rule 4 forbids.
  it("doesn't close a stored closed slot that wasn't fetched", () => {
    expect(closed([buildSlot({ isOpen: false, spaces: 0 })], [])).toEqual([]);
  });

  it("closes only the open ones among vanished slots", () => {
    const open: CourtSlot = buildSlot({ startTime: "12:00" });
    const stored: readonly CourtSlot[] = [buildSlot({ startTime: "10:00", isOpen: false, spaces: 0 }), open];
    const toClose: readonly CourtSlot[] = closed(stored, []);
    expect(toClose).toHaveLength(1);
    expect(toClose[0]).toBe(open);
  });
});

describe("S03 R10.4 SlotChangeDetector.diff writes a reopened slot and doesn't close it", () => {
  it("returns a stored-closed, fetched-open slot in toWrite only", () => {
    const fetched: CourtSlot = buildSlot({ isOpen: true, spaces: 1 });
    const diff: SlotDiff = detector.diff([buildSlot({ isOpen: false, spaces: 0 })], [fetched]);
    expect(diff.toWrite).toEqual([fetched]);
    expect(diff.toWrite[0]).toBe(fetched);
    expect(diff.toClose).toEqual([]);
  });
});

describe("S03 R10.5 SlotChangeDetector.diff rejects stored slots that repeat a SlotId", () => {
  const repeated: readonly CourtSlot[] = [buildSlot({ startTime: "10:00" }), buildSlot({ startTime: "10:00", spaces: 3 })];

  it("throws a ValidationError naming the SlotId, even when nothing is fetched", () => {
    const error: unknown = thrown(() => detector.diff(repeated, []));
    expect(error).toBeInstanceOf(ValidationError);
    const validation: ValidationError = error as ValidationError;
    expect([validation.message, ...validation.details].join(" ")).toContain("highbury-tennis#2026-12-27#10:00");
  });

  it("throws when the repeated slot is also fetched", () => {
    expect(() => detector.diff(repeated, [buildSlot({ startTime: "10:00" })])).toThrow(ValidationError);
  });
});
