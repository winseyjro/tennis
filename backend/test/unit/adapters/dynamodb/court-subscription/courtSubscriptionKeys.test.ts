import {
  primaryKey,
  SUBSCRIPTIONS_BY_USER,
} from "../../../../../src/adapters/dynamodb/court-subscription/courtSubscriptionKeys";
import { CourtDayHour } from "../../../../../src/domain/preferences/CourtDayHour";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { EXAMPLE_ITEM, EXAMPLE_KEY, EXAMPLE_USER } from "./exampleItem";

describe("R9.4 / AP-12 SUBSCRIPTIONS_BY_USER names the GSI", () => {
  it("is SubscriptionsByUser, the index name in DATA_MODEL.md §3.2 and the table fixture", () => {
    expect(SUBSCRIPTIONS_BY_USER).toBe("SubscriptionsByUser");
  });
});

describe("R9.2 / AP-13 primaryKey builds the item key of a row", () => {
  it("is exactly courtDayHour and userId", () => {
    expect(primaryKey(CourtDayHour.parse(EXAMPLE_KEY), UserId.of(EXAMPLE_USER))).toStrictEqual(EXAMPLE_ITEM);
  });

  it("writes the key as CourtDayHour.toString spells it", () => {
    expect(primaryKey(CourtDayHour.parse("court-2-b#6#9"), UserId.of(EXAMPLE_USER)).courtDayHour).toBe(
      "court-2-b#6#9",
    );
  });
});
