/** One page request for a paged read (AP-11). */
export interface PageRequest {
  /** Integer 1–100. The repository rejects anything else, so a bad query-string value can't become a huge read. */
  readonly limit: number;
  /**
   * Opaque: a `nextCursor` from an earlier page of the same read for the same user. Callers pass it back unchanged
   * and never build or parse one; the repository checks it against the caller (SOFTWARE_ARCHITECTURE.md §6.2 rule 6).
   */
  readonly cursor?: string;
}

/** One page of a paged read. Domain values only: no DynamoDB keys leak to callers (§6.2 rule 2). */
export interface Page<T> {
  readonly items: readonly T[];
  /**
   * null on the last page. A page may be full and still carry a cursor when nothing follows, so the next page can be
   * empty: DynamoDB returns a LastEvaluatedKey whenever it stops at the limit.
   */
  readonly nextCursor: string | null;
}
