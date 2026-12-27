// The DATA_MODEL.md §3.2 example item, shared by the CourtSubscription schema, mapper, repository and integration
// tests. Its user is the §3.1 example user.

export const EXAMPLE_KEY: string = "highbury-tennis#0#10";
export const EXAMPLE_USER: string = "8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23";

export const EXAMPLE_ITEM: Readonly<Record<string, unknown>> = {
  courtDayHour: EXAMPLE_KEY,
  userId: EXAMPLE_USER,
};

/** The example item with one attribute removed. */
export function exampleWithout(attribute: string): Record<string, unknown> {
  const item: Record<string, unknown> = { ...EXAMPLE_ITEM };
  delete item[attribute];
  return item;
}
