// Request shapes of DynamoPreferencesRepository (AP-05, AP-09, AP-10) with the Recording_Client. The integration test
// checks what DynamoDB Local does with these requests; this file pins the requests themselves (design D5).
import { DynamoTable } from "../../../../../src/adapters/dynamodb/DynamoTable";
import { DynamoPreferencesRepository } from "../../../../../src/adapters/dynamodb/user-preferences/DynamoPreferencesRepository";
import { Preferences } from "../../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../../src/domain/shared/errors";
import { UserId } from "../../../../../src/domain/shared/UserId";
import { recordingClient, type RecordingClient, type SentCommand } from "../recordingClient";
import { EXAMPLE_ITEM, EXAMPLE_USER_ID, examplePreferences, viewOf } from "./exampleItem";

const TABLE: string = "user-preferences-test";
const AT: Date = new Date("2026-12-27T10:15:00.000Z");

function repositoryOn(recording: RecordingClient): DynamoPreferencesRepository {
  return new DynamoPreferencesRepository(new DynamoTable(recording.client, TABLE));
}

/** The one command sent; fails the test unless exactly one was. */
function only(sent: readonly SentCommand[]): SentCommand {
  expect(sent).toHaveLength(1);
  return sent[0] as SentCommand;
}

/** Splits on commas outside parentheses, so `if_not_exists(#a, :b)` stays one clause. */
function topLevelClauses(text: string): string[] {
  const clauses: string[] = [];
  let depth: number = 0;
  let current: string = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      clauses.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim() !== "") clauses.push(current.trim());
  return clauses;
}

interface ParsedUpdate {
  /** Attribute name (resolved through ExpressionAttributeNames) → right-hand side as written. */
  readonly set: Map<string, string>;
  /** Attribute names (resolved) in the REMOVE clause. */
  readonly remove: string[];
  readonly names: Record<string, string>;
  readonly values: Record<string, unknown>;
}

/**
 * Reads a `SET … [REMOVE …]` expression back. Every left-hand side must be a `#name` placeholder: a bare attribute
 * would break on reserved words such as `name` (design D5).
 */
function parseUpdate(input: Record<string, unknown>): ParsedUpdate {
  const expression: string = input["UpdateExpression"] as string;
  const names: Record<string, string> = (input["ExpressionAttributeNames"] ?? {}) as Record<string, string>;
  const values: Record<string, unknown> = (input["ExpressionAttributeValues"] ?? {}) as Record<string, unknown>;
  const match: RegExpMatchArray | null = /^SET (.+?)(?: REMOVE (.+))?$/.exec(expression.trim());
  expect(match).not.toBeNull();
  const [, setPart, removePart] = match as RegExpMatchArray;

  function resolve(placeholder: string): string {
    expect(placeholder).toMatch(/^#\w+$/);
    expect(names[placeholder]).toBeDefined();
    return names[placeholder] as string;
  }

  const set: Map<string, string> = new Map<string, string>();
  for (const clause of topLevelClauses(setPart as string)) {
    const assignment: RegExpMatchArray | null = /^(\S+)\s*=\s*(.+)$/.exec(clause);
    expect(assignment).not.toBeNull();
    const [, left, right] = assignment as RegExpMatchArray;
    set.set(resolve(left as string), (right as string).trim());
  }
  const remove: string[] =
    removePart === undefined ? [] : topLevelClauses(removePart).map((placeholder: string) => resolve(placeholder));
  return { set, remove, names, values };
}

/** The value a plain `#a = :a` clause assigns; fails unless the right-hand side is one value placeholder. */
function assigned(update: ParsedUpdate, attribute: string): unknown {
  const right: string | undefined = update.set.get(attribute);
  expect(right).toMatch(/^:\w+$/);
  expect(Object.keys(update.values)).toContain(right);
  return update.values[right as string];
}

describe("R8.1, R8.2 / AP-05, AP-09 get", () => {
  it("sends one GetItem keyed by userId, not strongly consistent", async () => {
    const recording: RecordingClient = recordingClient([{}]);

    await repositoryOn(recording).get(UserId.of(EXAMPLE_USER_ID));

    const command: SentCommand = only(recording.sent);
    expect(command.kind).toBe("Get");
    expect(command.input["TableName"]).toBe(TABLE);
    expect(command.input["Key"]).toStrictEqual({ userId: EXAMPLE_USER_ID });
    expect(command.input["ConsistentRead"]).not.toBe(true);
  });

  it("returns null when there is no item", async () => {
    await expect(repositoryOn(recordingClient([{}])).get(UserId.of(EXAMPLE_USER_ID))).resolves.toBeNull();
  });

  it("returns the mapped Preferences when there is an item", async () => {
    const got: Preferences | null = await repositoryOn(recordingClient([{ Item: { ...EXAMPLE_ITEM } }])).get(
      UserId.of(EXAMPLE_USER_ID),
    );

    expect(got).toBeInstanceOf(Preferences);
    expect(viewOf(got as Preferences)).toEqual(viewOf(examplePreferences()));
  });

  it("rejects with a ValidationError naming userId when the stored item is invalid (rule 3)", async () => {
    const read: Promise<Preferences | null> = repositoryOn(
      recordingClient([{ Item: { ...EXAMPLE_ITEM, active: "yes" } }]),
    ).get(UserId.of(EXAMPLE_USER_ID));

    await expect(read).rejects.toBeInstanceOf(ValidationError);
    await expect(read).rejects.toThrow(`userId="${EXAMPLE_USER_ID}"`);
  });

  it("lets a client error propagate unchanged", async () => {
    const failure: Error = new Error("throttled");

    await expect(repositoryOn(recordingClient([failure])).get(UserId.of(EXAMPLE_USER_ID))).rejects.toBe(failure);
  });
});

describe("R8.3 / AP-10 save sends one unconditional UpdateItem (design D5)", () => {
  async function saveAndParse(preferences: Preferences): Promise<{ command: SentCommand; update: ParsedUpdate }> {
    const recording: RecordingClient = recordingClient([{}]);
    await repositoryOn(recording).save(preferences, AT);
    const command: SentCommand = only(recording.sent);
    return { command, update: parseUpdate(command.input) };
  }

  it("sends one UpdateItem keyed by userId, with no condition", async () => {
    const { command } = await saveAndParse(examplePreferences());

    expect(command.kind).toBe("Update");
    expect(command.input["TableName"]).toBe(TABLE);
    expect(command.input["Key"]).toStrictEqual({ userId: EXAMPLE_USER_ID });
    expect(command.input["ConditionExpression"]).toBeUndefined();
  });

  it("sets every attribute through a #name placeholder with the values toItem gives", async () => {
    const { update } = await saveAndParse(examplePreferences());

    expect([...update.set.keys()].sort()).toEqual(
      ["active", "courts", "createdAt", "dayTimeWindows", "email", "name", "updatedAt"].sort(),
    );
    expect(assigned(update, "email")).toBe("alice@example.com");
    expect(assigned(update, "name")).toBe("Alice");
    expect(assigned(update, "courts")).toEqual(["highbury-tennis", "tufnell-park-tennis"]);
    expect(assigned(update, "dayTimeWindows")).toEqual([
      { day: 0, hourStart: 10, hourEnd: 14 },
      { day: 6, hourStart: 10, hourEnd: 14 },
    ]);
    expect(assigned(update, "active")).toBe(true);
    expect(assigned(update, "updatedAt")).toBe("2026-12-27T10:15:00.000Z");
    expect(update.remove).toEqual([]);
  });

  it("never writes the key attribute userId", async () => {
    const { update } = await saveAndParse(examplePreferences());

    expect(update.set.has("userId")).toBe(false);
    expect(Object.values(update.names)).not.toContain("userId");
  });

  it("sets createdAt with if_not_exists(#createdAt, …) of the save time, so the first save's value is kept", async () => {
    const { update } = await saveAndParse(examplePreferences());

    const right: string | undefined = update.set.get("createdAt");
    const call: RegExpMatchArray | null = /^if_not_exists\(\s*(#\w+)\s*,\s*(:\w+)\s*\)$/.exec(right ?? "");
    expect(call).not.toBeNull();
    const [, attribute, value] = call as RegExpMatchArray;
    expect(update.names[attribute as string]).toBe("createdAt");
    expect(update.values[value as string]).toBe("2026-12-27T10:15:00.000Z");
  });

  it("removes name, and doesn't set it, when the preferences have none", async () => {
    const { update } = await saveAndParse(examplePreferences({ name: undefined }));

    expect(update.remove).toEqual(["name"]);
    expect(update.set.has("name")).toBe(false);
    expect(Object.values(update.values)).not.toContain(undefined);
  });

  it.each([
    ["with a name", examplePreferences()],
    ["without a name", examplePreferences({ name: undefined })],
  ])("uses every placeholder it declares %s (DynamoDB rejects unused ones)", async (_: string, p: Preferences) => {
    const { command, update } = await saveAndParse(p);
    const expression: string = command.input["UpdateExpression"] as string;

    for (const placeholder of [...Object.keys(update.names), ...Object.keys(update.values)]) {
      expect(expression.split(/[\s,()=]+/)).toContain(placeholder);
    }
  });

  it("writes a paused user's active false", async () => {
    const { update } = await saveAndParse(examplePreferences({ active: false }));

    expect(assigned(update, "active")).toBe(false);
  });

  it("lets a client error propagate unchanged", async () => {
    const failure: Error = new Error("throttled");

    await expect(repositoryOn(recordingClient([failure])).save(examplePreferences(), AT)).rejects.toBe(failure);
  });
});
