import { ValidationError } from "../shared/errors";
import type { Court } from "./Court";
import type { CourtId } from "./CourtId";

/** The courts the system checks, looked up by ID. */
export class CourtCatalogue {
  private readonly courts: readonly Court[];
  // Keyed by the string value: CourtId instances aren't reference-equal across lookups.
  private readonly byId: ReadonlyMap<string, Court>;

  /** Throws ValidationError on duplicate IDs. */
  constructor(courts: readonly Court[]) {
    const byId: Map<string, Court> = new Map<string, Court>();
    for (const court of courts) {
      if (byId.has(court.id.value)) {
        throw new ValidationError(`Duplicate court ${court.id.value} in the catalogue`);
      }
      byId.set(court.id.value, court);
    }
    this.courts = [...courts];
    this.byId = byId;
  }

  all(): readonly Court[] {
    return this.courts;
  }

  /** Throws ValidationError for an ID not in the catalogue. */
  get(id: CourtId): Court {
    const court: Court | undefined = this.byId.get(id.value);
    if (court === undefined) {
      throw new ValidationError(`Unknown court ${id.value}`);
    }
    return court;
  }
}
