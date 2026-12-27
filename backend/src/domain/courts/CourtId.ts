import { ValidationError } from "../shared/errors";

// No "#": court IDs are joined with "#" in stored keys (courtDate, SlotId), so allowing it would make keys ambiguous.
const COURT_ID: RegExp = /^[a-z0-9-]{1,64}$/;

/** A court identifier's format. Whether the court exists is CourtCatalogue.get's job, not this one's. */
export class CourtId {
  private constructor(readonly value: string) {}

  /** Lowercase letters, digits and hyphens, 1–64 characters. Throws ValidationError otherwise. */
  static of(value: string): CourtId {
    if (!COURT_ID.test(value)) {
      throw new ValidationError(
        `Invalid court ID ${JSON.stringify(value)}: expected 1-64 lowercase letters, digits or hyphens`,
      );
    }
    return new CourtId(value);
  }

  equals(other: CourtId): boolean {
    return this.value === other.value;
  }

  toString(): string {
    return this.value;
  }
}
