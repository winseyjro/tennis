import { primaryKey } from "../../../../../src/adapters/dynamodb/user-preferences/userPreferencesKeys";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { EXAMPLE_USER_ID } from "./exampleItem";

describe("R8.2, R8.3 / AP-05, AP-10 primaryKey", () => {
  it("is the user ID as the partition key, with no sort key", () => {
    expect(primaryKey(UserId.of(EXAMPLE_USER_ID))).toStrictEqual({ userId: EXAMPLE_USER_ID });
  });
});
