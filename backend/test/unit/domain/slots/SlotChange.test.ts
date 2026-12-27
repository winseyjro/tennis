import { CourtSlot } from "../../../../src/domain/slots/CourtSlot";
import { SlotChange } from "../../../../src/domain/slots/SlotChange";
import { buildSlot } from "./buildSlot";

type Before = "absent" | "open" | "closed";
type After = "open" | "closed";

function slotIn(state: "open" | "closed"): CourtSlot {
  return state === "open" ? buildSlot({ isOpen: true, spaces: 2 }) : buildSlot({ isOpen: false, spaces: 0 });
}

describe("R9.7 SlotChange.opensSlot is true exactly when after is open and before is absent or closed", () => {
  // Every (before, after) combination. open → open is false: a change of spaces on an already open slot is not an
  // opening, so the stream handler must not log it (R9.3).
  const cases: readonly (readonly [Before, After, boolean])[] = [
    ["absent", "open", true],
    ["absent", "closed", false],
    ["closed", "open", true],
    ["closed", "closed", false],
    ["open", "open", false],
    ["open", "closed", false],
  ];

  it.each(cases)("before %s, after %s → %p", (before: Before, after: After, expected: boolean) => {
    const change: SlotChange = new SlotChange(before === "absent" ? undefined : slotIn(before), slotIn(after));
    expect(change.opensSlot()).toBe(expected);
  });

  it("keeps before and after", () => {
    const before: CourtSlot = slotIn("closed");
    const after: CourtSlot = slotIn("open");
    const change: SlotChange = new SlotChange(before, after);
    expect(change.before).toBe(before);
    expect(change.after).toBe(after);
  });
});
