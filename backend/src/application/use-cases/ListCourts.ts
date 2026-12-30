import type { Court } from "../../domain/courts/Court";
import type { PreferencePolicy } from "../../domain/preferences/Preferences";

/** The courts a user may choose and the caps a save is checked against, so the SPA copies neither (S10 R2.1). */
export interface CourtList {
  readonly courts: readonly Court[];
  readonly limits: {
    readonly maxCourts: number;
    readonly maxSubscriptionRows: number;
  };
}

/** The courts API's read. S10 wires it to GET /courts. */
export class ListCourts {
  // The same policy SavePreferences validates against, so the caps the SPA shows are the ones a save enforces.
  constructor(private readonly policy: PreferencePolicy) {}

  /** Synchronous: the catalogue and caps are in memory, so there is no I/O to wait for. */
  execute(): CourtList {
    return {
      courts: this.policy.catalogue.all(),
      limits: { maxCourts: this.policy.maxCourts, maxSubscriptionRows: this.policy.maxSubscriptionRows },
    };
  }
}
