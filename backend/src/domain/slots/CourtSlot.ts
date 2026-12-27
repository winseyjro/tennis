import { ValidationError } from "../shared/errors";
import type { SlotId } from "./SlotId";

export interface CourtSlotProps {
  readonly id: SlotId;
  readonly isOpen: boolean;
  /** Integer ≥ 0. */
  readonly spaces: number;
  /** Integer ≥ 0. Integer pence keeps state comparison exact (D12). */
  readonly costPence: number;
  /** https URL. */
  readonly bookingUrl: string;
}

/** One court at one London date and start time, as last seen from its booking provider. */
export class CourtSlot {
  readonly id: SlotId;
  readonly isOpen: boolean;
  readonly spaces: number;
  readonly costPence: number;
  readonly bookingUrl: string;

  private constructor(props: CourtSlotProps) {
    this.id = props.id;
    this.isOpen = props.isOpen;
    this.spaces = props.spaces;
    this.costPence = props.costPence;
    this.bookingUrl = props.bookingUrl;
  }

  /** Validates the props; throws ValidationError. The start time is already validated by SlotId.of. */
  static create(props: CourtSlotProps): CourtSlot {
    const problems: string[] = [];
    if (!isNonNegativeInteger(props.spaces)) {
      problems.push(`spaces must be an integer >= 0, got ${props.spaces}`);
    }
    if (!isNonNegativeInteger(props.costPence)) {
      problems.push(`costPence must be an integer >= 0, got ${props.costPence}`);
    }
    if (!isHttpsUrl(props.bookingUrl)) {
      problems.push(`bookingUrl must be an https URL, got ${JSON.stringify(props.bookingUrl)}`);
    }
    if (problems.length > 0) {
      throw new ValidationError(`Invalid court slot ${props.id.toString()}: ${problems.join("; ")}`, problems);
    }
    return new CourtSlot(props);
  }

  /** Same isOpen, spaces and costPence. bookingUrl is derived from court and date, so it isn't compared. */
  hasSameStateAs(other: CourtSlot): boolean {
    return this.isOpen === other.isOpen && this.spaces === other.spaces && this.costPence === other.costPence;
  }

  /**
   * The same slot with isOpen false. Spaces, cost and URL are kept, because AP-03 changes only `available`, so the
   * domain value and the stored item stay the same state (D14). Always a new instance; the original is unchanged.
   */
  close(): CourtSlot {
    // The other fields were validated when this slot was created, so the constructor is enough.
    return new CourtSlot({
      id: this.id,
      isOpen: false,
      spaces: this.spaces,
      costPence: this.costPence,
      bookingUrl: this.bookingUrl,
    });
  }
}

function isNonNegativeInteger(value: number): boolean {
  // Number.isInteger is false for NaN and ±Infinity.
  return Number.isInteger(value) && value >= 0;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}
