import type { UpdateCommandInput } from "@aws-sdk/lib-dynamodb";

import type { PreferencesRepository } from "../../../application/ports/PreferencesRepository";
import type { Preferences } from "../../../domain/preferences/Preferences";
import type { UserId } from "../../../domain/shared/UserId";
import type { DynamoTable } from "../DynamoTable";
import { USER_PREFERENCES_UPDATE_ATTRIBUTES, type UserPreferencesItem } from "./UserPreferencesItem";
import { primaryKey } from "./userPreferencesKeys";
import { toDomain, toItem } from "./userPreferencesMapper";

/**
 * The PreferencesRepository port on the UserPreferences table (DATA_MODEL.md §3.1, §4). One method per access
 * pattern (rule 1); attribute names live in the item schema and mapper, the key format in userPreferencesKeys.
 */
export class DynamoPreferencesRepository implements PreferencesRepository {
  constructor(private readonly table: DynamoTable) {}

  /**
   * AP-05, AP-09: one eventually consistent GetItem. A user reading straight after their own save may briefly see
   * the old item, which DATA_MODEL.md §6 accepts. The item is parsed (rule 3).
   */
  async get(userId: UserId): Promise<Preferences | null> {
    const item: Record<string, unknown> | undefined = await this.table.get(primaryKey(userId));
    return item === undefined ? null : toDomain(item);
  }

  /**
   * AP-10: an unconditional UpdateItem rather than a PutItem, so createdAt survives later saves through
   * if_not_exists (design D5). An absent name is REMOVEd, which makes a save replace every field as the port says.
   */
  async save(preferences: Preferences, at: Date): Promise<void> {
    await this.table.update({ Key: primaryKey(preferences.userId), ...updateFor(toItem(preferences, at)) });
  }
}

type UpdateParts = Required<
  Pick<UpdateCommandInput, "UpdateExpression" | "ExpressionAttributeNames" | "ExpressionAttributeValues">
>;

/**
 * The AP-10 update for `item`. Every attribute goes through ExpressionAttributeNames, so reserved words such as
 * `name` need no list in code. createdAt reuses `:updatedAt`, which toItem sets to the same time, because DynamoDB
 * rejects a declared value placeholder the expression doesn't use.
 */
function updateFor(item: UserPreferencesItem): UpdateParts {
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const sets: string[] = [];
  const removes: string[] = [];
  for (const attribute of USER_PREFERENCES_UPDATE_ATTRIBUTES) {
    const name: string = `#${attribute}`;
    names[name] = attribute;
    if (attribute === "createdAt") {
      sets.push(`${name} = if_not_exists(${name}, :updatedAt)`);
    } else if (item[attribute] === undefined) {
      // Only the optional name can be absent.
      removes.push(name);
    } else {
      sets.push(`${name} = :${attribute}`);
      values[`:${attribute}`] = item[attribute];
    }
  }
  const remove: string = removes.length > 0 ? ` REMOVE ${removes.join(", ")}` : "";
  return {
    UpdateExpression: `SET ${sets.join(", ")}${remove}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  };
}
