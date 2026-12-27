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
