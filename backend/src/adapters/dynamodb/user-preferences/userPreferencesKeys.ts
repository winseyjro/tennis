import type { UserId } from "../../../domain/shared/UserId";

/** The item key (AP-05, AP-09, AP-10): the user ID as the partition key, with no sort key. */
export function primaryKey(userId: UserId): { userId: string } {
  return { userId: userId.value };
}
