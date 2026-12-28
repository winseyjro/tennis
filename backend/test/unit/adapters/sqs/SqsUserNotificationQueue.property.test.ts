// Feature: 06-matching-and-notification, Property 2: The user-notification adapter sends each user once, in batches of ten, and reports every rejection
// **Validates: Requirements 5.1, 5.2, 5.3**
//
// For any list of distinct valid user IDs (0 to 35) and any scripted set of entries that SQS reports in `Failed`, the
// adapter makes ceil(n / 10) SendMessageBatch calls with at most 10 entries each, in list order, to the given queue
// URL; every body, parsed with UserNotificationMessage and UserId.of, gives back the user ID it was built from, and the
// bodies cover the list exactly once; and the call resolves when nothing failed, and otherwise rejects, after every
// batch was sent, with one UserNotificationQueueError whose failures name exactly the failed entries' user IDs, codes
// and messages.
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";
import {
  SendMessageBatchCommand,
  SQSClient,
  type BatchResultErrorEntry,
  type SendMessageBatchCommandInput,
  type SendMessageBatchRequestEntry,
  type SendMessageBatchResultEntry,
} from "@aws-sdk/client-sqs";
import {
  SqsUserNotificationQueue,
  UserNotificationQueueError,
  type FailedUserNotification,
} from "../../../../src/adapters/sqs/SqsUserNotificationQueue";
import { UserNotificationMessage } from "../../../../src/application/ports/UserNotificationQueue";
import { UserId } from "../../../../src/domain/shared/UserId";
import { uuidArb } from "../../domain/arbitraries";

const QUEUE_URL: string = "https://sqs.eu-west-2.amazonaws.com/123456789012/user-notification-queue-property-test";
const BATCH: number = 10;
const MAX_USERS: number = 35;

interface ScriptedFailure {
  readonly code: string;
  readonly message: string;
}

interface Scenario {
  readonly users: readonly string[];
  /** One slot per possible user position; a non-null slot makes SQS report that user's entry in `Failed`. */
  readonly failures: readonly (ScriptedFailure | null)[];
  /** When nothing in a batch failed, whether the reply omits `Failed` (SQS may) rather than sending `[]`. */
  readonly omitEmptyFailed: boolean;
}

const failureArb: fc.Arbitrary<ScriptedFailure> = fc.record({
  code: fc.string({ minLength: 1, maxLength: 20 }),
  message: fc.string({ minLength: 1, maxLength: 60 }),
});

// A failure slot is null four times in five, and a third of runs fail nothing at all, so both the resolving and the
// rejecting branch are common.
const failuresArb: fc.Arbitrary<(ScriptedFailure | null)[]> = fc.oneof(
  { arbitrary: fc.constant(Array.from({ length: MAX_USERS }, (): null => null)), weight: 1 },
  {
    arbitrary: fc.array(
      fc.oneof({ arbitrary: fc.constant(null), weight: 4 }, { arbitrary: failureArb, weight: 1 }),
      { minLength: MAX_USERS, maxLength: MAX_USERS },
    ),
    weight: 2,
  },
);

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  users: fc.uniqueArray(uuidArb, { minLength: 0, maxLength: MAX_USERS }),
  failures: failuresArb,
  omitEmptyFailed: fc.boolean(),
});

// The user ID a body carries, read the way the notifier reads it, so a body the notifier couldn't read fails here.
function userIdOf(entry: SendMessageBatchRequestEntry): string {
  return UserId.of(UserNotificationMessage.parse(JSON.parse(entry.MessageBody ?? "")).userId).value;
}

interface SendMessageBatchOutputShape {
  readonly Successful: SendMessageBatchResultEntry[];
  readonly Failed?: BatchResultErrorEntry[];
}

/**
 * A real SQSClient whose `send` is replaced by a recorder (D16: no aws-sdk-client-mock), as in
 * SqsUserNotificationQueue.test.ts. The endpoint and credentials are fake in case anything bypassed the recorder.
 * The reply finds failing entries by the user ID in their body, not by position, so the adapter's mapping from a
 * failed entry back to its user is what the property checks.
 */
function recordingSqs(scenario: Scenario): { client: SQSClient; batches: SendMessageBatchCommandInput[]; commands: string[] } {
  const client: SQSClient = new SQSClient({
    region: "eu-west-2",
    endpoint: "http://127.0.0.1:9",
    credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
  });
  const failureFor: Map<string, ScriptedFailure> = new Map<string, ScriptedFailure>();
  scenario.users.forEach((userId: string, i: number): void => {
    const failure: ScriptedFailure | null = scenario.failures[i] ?? null;
    if (failure !== null) failureFor.set(userId, failure);
  });
  const batches: SendMessageBatchCommandInput[] = [];
  const commands: string[] = [];
  const send = async (command: object): Promise<Record<string, unknown>> => {
    commands.push(command.constructor.name);
    if (!(command instanceof SendMessageBatchCommand)) throw new Error(`Unexpected ${command.constructor.name}`);
    const input: SendMessageBatchCommandInput = structuredClone(command.input);
    batches.push(input);
    const output: SendMessageBatchOutputShape = { Successful: [], Failed: [] };
    for (const entry of input.Entries ?? []) {
      const failure: ScriptedFailure | undefined = failureFor.get(userIdOf(entry));
      if (failure === undefined) {
        output.Successful.push({ Id: entry.Id, MessageId: `message-${entry.Id ?? ""}`, MD5OfMessageBody: "not-checked" });
      } else {
        output.Failed?.push({ Id: entry.Id, Code: failure.code, Message: failure.message, SenderFault: true });
      }
    }
    const omit: boolean = scenario.omitEmptyFailed && output.Failed?.length === 0;
    return { $metadata: {}, Successful: output.Successful, ...(omit ? {} : { Failed: output.Failed }) };
  };
  Object.assign(client, { send });
  return { client, batches, commands };
}

describe("R5.1, R5.2, R5.3 Property 2: the user-notification adapter sends each user once, in batches of ten, and reports every rejection", () => {
  it("sends ceil(n / 10) batches in list order with round-tripping bodies, and rejects with exactly the failed entries", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario: Scenario) => {
        const { client, batches, commands } = recordingSqs(scenario);
        const ids: UserId[] = scenario.users.map((value: string): UserId => UserId.of(value));

        let error: unknown;
        let rejected: boolean = false;
        try {
          await new SqsUserNotificationQueue(client, QUEUE_URL).enqueue(ids);
        } catch (caught: unknown) {
          rejected = true;
          error = caught;
        }

        // The oracle: the batches the list splits into, and the failures SQS was scripted to report, in list order.
        const expectedBatches: string[][] = [];
        for (let start: number = 0; start < scenario.users.length; start += BATCH) {
          expectedBatches.push(scenario.users.slice(start, start + BATCH));
        }
        const expectedFailures: FailedUserNotification[] = [];
        scenario.users.forEach((userId: string, i: number): void => {
          const failure: ScriptedFailure | null = scenario.failures[i] ?? null;
          if (failure !== null) expectedFailures.push({ userId, code: failure.code, message: failure.message });
        });

        // Every batch is sent, whether or not an earlier one had failures, so this also covers "after every batch".
        expect(commands).toEqual(expectedBatches.map((): string => "SendMessageBatchCommand"));
        expect(batches.length).toBe(Math.ceil(scenario.users.length / BATCH));
        for (const batch of batches) {
          expect(batch.QueueUrl).toBe(QUEUE_URL);
          expect((batch.Entries ?? []).length).toBeLessThanOrEqual(BATCH);
        }
        // Round trip and coverage: each body decodes to the user it was built from, each user exactly once, in order.
        expect(batches.map((batch: SendMessageBatchCommandInput): string[] => (batch.Entries ?? []).map(userIdOf))).toEqual(
          expectedBatches,
        );

        if (expectedFailures.length === 0) {
          expect(rejected).toBe(false);
        } else {
          expect(rejected).toBe(true);
          expect(error).toBeInstanceOf(UserNotificationQueueError);
          expect((error as UserNotificationQueueError).failures).toEqual(expectedFailures);
        }
      }),
      { numRuns: 100 },
    );
  });
});
