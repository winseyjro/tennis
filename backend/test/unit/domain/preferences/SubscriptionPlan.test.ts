import { CourtDayHour } from "../../../../src/domain/preferences/CourtDayHour";
import { type SubscriptionChanges, SubscriptionPlan } from "../../../../src/domain/preferences/SubscriptionPlan";

// Keys are built from their strings so each case reads like the CourtSubscription rows it stands for. Every call
// builds new instances, so the cases also check that keys are compared by value and not by identity.
function keys(...values: readonly string[]): CourtDayHour[] {
  return values.map((value: string) => CourtDayHour.parse(value));
}

function asStrings(list: readonly CourtDayHour[]): string[] {
  return list.map((key: CourtDayHour) => key.toString());
}

function reconcile(desired: readonly CourtDayHour[], actual: readonly CourtDayHour[]): SubscriptionChanges {
  return new SubscriptionPlan().reconcile(desired, actual);
}

describe("R9.1 reconcile adds desired − actual and removes actual − desired, sorted by toString", () => {
  it("adds every desired key when there are no rows yet", () => {
    const changes: SubscriptionChanges = reconcile(
      keys("highbury-tennis#0#10", "highbury-tennis#0#11"),
      [],
    );
    expect(asStrings(changes.add)).toEqual(["highbury-tennis#0#10", "highbury-tennis#0#11"]);
    expect(changes.remove).toEqual([]);
  });

  it("removes every row when nothing is desired (paused or deleted preferences)", () => {
    const changes: SubscriptionChanges = reconcile(
      [],
      keys("tennis-court-outdoor#6#9", "highbury-tennis#0#10"),
    );
    expect(changes.add).toEqual([]);
    expect(asStrings(changes.remove)).toEqual(["highbury-tennis#0#10", "tennis-court-outdoor#6#9"]);
  });

  it("adds only the new keys and removes only the dropped ones, leaving shared keys alone", () => {
    const changes: SubscriptionChanges = reconcile(
      keys("highbury-tennis#0#10", "highbury-tennis#0#11", "tennis-court-outdoor#3#18"),
      keys("highbury-tennis#0#10", "highbury-tennis#6#9", "tennis-court-outdoor#3#18"),
    );
    expect(asStrings(changes.add)).toEqual(["highbury-tennis#0#11"]);
    expect(asStrings(changes.remove)).toEqual(["highbury-tennis#6#9"]);
  });

  // toString order is string order, so "#0#10" sorts before "#0#9" and "highbury" before "tennis". The expected
  // lists are written out in that order rather than derived from a sort, so a numeric sort would fail here.
  it("returns both lists sorted by toString whatever the input order", () => {
    const changes: SubscriptionChanges = reconcile(
      keys("tennis-court-outdoor#1#7", "highbury-tennis#0#9", "highbury-tennis#5#0", "highbury-tennis#0#10"),
      keys("tennis-court-outdoor#6#23", "highbury-tennis#2#9", "highbury-tennis#2#12"),
    );
    expect(asStrings(changes.add)).toEqual([
      "highbury-tennis#0#10",
      "highbury-tennis#0#9",
      "highbury-tennis#5#0",
      "tennis-court-outdoor#1#7",
    ]);
    expect(asStrings(changes.remove)).toEqual([
      "highbury-tennis#2#12",
      "highbury-tennis#2#9",
      "tennis-court-outdoor#6#23",
    ]);
  });

  it("returns CourtDayHour values, so SyncSubscriptions can pass them straight to apply", () => {
    const changes: SubscriptionChanges = reconcile(keys("highbury-tennis#0#10"), keys("highbury-tennis#6#9"));
    expect(changes.add[0]).toBeInstanceOf(CourtDayHour);
    expect(changes.remove[0]).toBeInstanceOf(CourtDayHour);
  });
});

describe("R9.2 repeated keys in either input give the same result as without repeats", () => {
  it("adds a key repeated in desired once", () => {
    const changes: SubscriptionChanges = reconcile(
      keys("highbury-tennis#0#10", "highbury-tennis#0#10", "highbury-tennis#0#11", "highbury-tennis#0#10"),
      [],
    );
    expect(asStrings(changes.add)).toEqual(["highbury-tennis#0#10", "highbury-tennis#0#11"]);
    expect(changes.remove).toEqual([]);
  });

  it("removes a key repeated in actual once", () => {
    const changes: SubscriptionChanges = reconcile(
      [],
      keys("highbury-tennis#6#9", "highbury-tennis#6#9", "tennis-court-outdoor#0#7"),
    );
    expect(changes.add).toEqual([]);
    expect(asStrings(changes.remove)).toEqual(["highbury-tennis#6#9", "tennis-court-outdoor#0#7"]);
  });

  it("gives the same lists for inputs with and without repeats on both sides", () => {
    const withRepeats: SubscriptionChanges = reconcile(
      keys("highbury-tennis#0#10", "highbury-tennis#0#11", "highbury-tennis#0#10", "highbury-tennis#0#11"),
      keys("highbury-tennis#0#11", "highbury-tennis#6#9", "highbury-tennis#6#9", "highbury-tennis#0#11"),
    );
    const withoutRepeats: SubscriptionChanges = reconcile(
      keys("highbury-tennis#0#10", "highbury-tennis#0#11"),
      keys("highbury-tennis#0#11", "highbury-tennis#6#9"),
    );
    expect(asStrings(withRepeats.add)).toEqual(["highbury-tennis#0#10"]);
    expect(asStrings(withRepeats.remove)).toEqual(["highbury-tennis#6#9"]);
    expect(asStrings(withRepeats.add)).toEqual(asStrings(withoutRepeats.add));
    expect(asStrings(withRepeats.remove)).toEqual(asStrings(withoutRepeats.remove));
  });
});

describe("R9.3 the same keys on both sides give nothing to add or remove", () => {
  it("returns empty lists for equal sets in the same order", () => {
    const changes: SubscriptionChanges = reconcile(
      keys("highbury-tennis#0#10", "tennis-court-outdoor#6#9"),
      keys("highbury-tennis#0#10", "tennis-court-outdoor#6#9"),
    );
    expect(changes.add).toEqual([]);
    expect(changes.remove).toEqual([]);
  });

  it("returns empty lists for equal sets in another order and with repeats", () => {
    const changes: SubscriptionChanges = reconcile(
      keys("tennis-court-outdoor#6#9", "highbury-tennis#0#10", "highbury-tennis#0#10"),
      keys("highbury-tennis#0#10", "tennis-court-outdoor#6#9", "tennis-court-outdoor#6#9"),
    );
    expect(changes.add).toEqual([]);
    expect(changes.remove).toEqual([]);
  });

  it("returns empty lists when both inputs are empty", () => {
    const changes: SubscriptionChanges = reconcile([], []);
    expect(changes.add).toEqual([]);
    expect(changes.remove).toEqual([]);
  });
});
