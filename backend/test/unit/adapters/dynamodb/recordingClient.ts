// The Recording_Client (SOFTWARE_ARCHITECTURE.md §9 "Adapter error paths"), shared by the DynamoTable and repository
// unit tests. Not a test file itself.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

export interface SentCommand {
  readonly kind: string; // "Query", "Put", "Get", "Update", "BatchWrite", or the class name of anything else
  readonly input: Record<string, unknown>;
}

/** A reply: an object to resolve with, an Error to reject with, or a function of the input that returns either. */
export type Reply =
  | Record<string, unknown>
  | Error
  | ((input: Record<string, unknown>) => Record<string, unknown> | Error);

export interface RecordingClient {
  readonly client: DynamoDBDocumentClient;
  readonly sent: SentCommand[];
}

function kindOf(command: object): string {
  if (command instanceof QueryCommand) return "Query";
  if (command instanceof PutCommand) return "Put";
  if (command instanceof GetCommand) return "Get";
  if (command instanceof UpdateCommand) return "Update";
  if (command instanceof BatchWriteCommand) return "BatchWrite";
  return command.constructor.name;
}

/**
 * A real DynamoDBDocumentClient whose `send` is replaced by a recorder that answers with `replies` in order (an
 * Error reply rejects). It is a real instance because the SDK's paginateQuery checks `instanceof
 * DynamoDBDocumentClient`; only `send` is swapped, so no request is built or sent (S02 D16: no aws-sdk-client-mock).
 * The endpoint and credentials are fake in case anything bypassed the recorder (S02 R15.1).
 */
export function recordingClient(replies: readonly Reply[]): RecordingClient {
  const client: DynamoDBDocumentClient = DynamoDBDocumentClient.from(
    new DynamoDBClient({
      region: "eu-west-2",
      endpoint: "http://127.0.0.1:9",
      credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
    }),
  );
  const sent: SentCommand[] = [];
  const pending: Reply[] = [...replies];
  const send = async (command: { readonly input: Record<string, unknown> }): Promise<Record<string, unknown>> => {
    const kind: string = kindOf(command);
    // A copy, because paginateQuery reuses and mutates one input object across pages.
    const input: Record<string, unknown> = structuredClone(command.input);
    sent.push({ kind, input });
    const next: Reply | undefined = pending.shift();
    if (next === undefined) throw new Error(`No reply left for ${kind}`);
    const reply: Record<string, unknown> | Error = typeof next === "function" ? next(input) : next;
    if (reply instanceof Error) throw reply;
    return { $metadata: {}, ...reply };
  };
  Object.assign(client, { send });
  return { client, sent };
}
