import type { z } from "zod";

import { ValidationError } from "../../domain/shared/errors";

/**
 * How every table reports a stored item that fails its schema or its domain factory (rule 3, design D16): one
 * ValidationError whose message names the table, the item's key and every failing field.
 */

/** One Zod issue as `<path>: <message>`; an unknown attribute is reported by name, since its path is empty. */
export function describeIssue(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") {
    return `unknown attribute(s) ${issue.keys.join(", ")}`;
  }
  const path: string = issue.path.length > 0 ? issue.path.map(String).join(".") : "item";
  return `${path}: ${issue.message}`;
}

/** The item's key as far as it can be read (`name=<JSON>` per key attribute), so a bad item can be found. */
export function describeItemKey(item: unknown, keyNames: readonly string[]): string {
  if (typeof item !== "object" || item === null) return "(not an object)";
  const record: Record<string, unknown> = item as Record<string, unknown>;
  return keyNames.map((name: string) => `${name}=${JSON.stringify(record[name])}`).join(" ");
}

/** The error for an item of `table` with these failure details. */
export function invalidItem(
  table: string,
  item: unknown,
  keyNames: readonly string[],
  details: readonly string[],
): ValidationError {
  return new ValidationError(`Invalid ${table} item ${describeItemKey(item, keyNames)}: ${details.join("; ")}`, details);
}

/** `item` parsed with `schema`, or a ValidationError from invalidItem listing every issue. */
export function parseItem<T>(schema: z.ZodType<T>, item: unknown, table: string, keyNames: readonly string[]): T {
  const result: z.ZodSafeParseResult<T> = schema.safeParse(item);
  if (!result.success) {
    throw invalidItem(table, item, keyNames, result.error.issues.map(describeIssue));
  }
  return result.data;
}
