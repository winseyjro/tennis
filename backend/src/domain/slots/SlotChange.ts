import type { CourtSlot } from "./CourtSlot";

/** One slot's state before and after a write. `before` is absent for a slot written for the first time. */
export class SlotChange {
  constructor(
    readonly before: CourtSlot | undefined,
    readonly after: CourtSlot,
  ) {}

  /** True for a new open slot (no before) or a slot going from closed to open. An open slot whose spaces or cost
   *  changed is not an opening, so it isn't announced again. */
  opensSlot(): boolean {
    return this.after.isOpen && (this.before === undefined || !this.before.isOpen);
  }
}
