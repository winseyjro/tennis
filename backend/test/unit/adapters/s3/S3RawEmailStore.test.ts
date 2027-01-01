import { GetObjectCommand, S3Client, type GetObjectCommandInput } from "@aws-sdk/client-s3";
import { RawEmailReadError, S3RawEmailStore } from "../../../../src/adapters/s3/S3RawEmailStore";
const BUCKET: string = "test-inbound-bucket";
const MESSAGE_ID: string = "abc123def456";
const SENDER: string = "alice@example.com";
/** Answers one GetObject call, or rejects by returning an Error. */
type Reply = () => { readonly Body?: { transformToByteArray(): Promise<Uint8Array> } } | Error;
interface RecordingS3 {
  readonly client: S3Client;
  /** The input of each GetObject call, in order. */
  readonly inputs: GetObjectCommandInput[];
  /** The class name of every command sent, so a stray command shows up. */
  readonly commands: string[];
}
/**
 * A real S3Client whose `send` is replaced by a recorder, as in SesEmailSender.test.ts, so the adapter's
 * `Pick<S3Client, "send">` needs no cast and nothing is sent. The body mimics the SDK's stream helper.
 */
function recordingS3(reply: Reply): RecordingS3 {
  const client: S3Client = new S3Client({
    region: "eu-west-2",
    endpoint: "http://127.0.0.1:9",
    credentials: { accessKeyId: "fake", secretAccessKey: "fake" },
  });
  const inputs: GetObjectCommandInput[] = [];
  const commands: string[] = [];
  const send = async (command: object): Promise<Record<string, unknown>> => {
    commands.push(command.constructor.name);
    if (!(command instanceof GetObjectCommand)) throw new Error(`Unexpected ${command.constructor.name}`);
    inputs.push(structuredClone(command.input));
    const result: ReturnType<Reply> = reply();
    if (result instanceof Error) throw result;
    return { $metadata: {}, ...result };
  };
  Object.assign(client, { send });
  return { client, inputs, commands };
}
function bodyOf(bytes: Uint8Array): ReturnType<Reply> {
  return { Body: { transformToByteArray: async () => bytes } };
}
describe("S16 R4.3 S3RawEmailStore reads inbound/<messageId> from the bucket", () => {
  it("sends one GetObjectCommand for the bucket and the inbound/ key", async () => {
    const { client, inputs, commands } = recordingS3(() => bodyOf(new Uint8Array([1])));
    await new S3RawEmailStore(client, BUCKET).get(MESSAGE_ID);
    expect(commands).toEqual(["GetObjectCommand"]);
    expect(inputs).toStrictEqual([{ Bucket: BUCKET, Key: `inbound/${MESSAGE_ID}` }]);
  });
  it("returns the body's bytes unchanged, including non-UTF-8 and empty content", async () => {
    const bytes: Uint8Array = new Uint8Array([0x46, 0x72, 0x6f, 0x6d, 0x3a, 0x0d, 0x0a, 0x00, 0xff, 0xfe, 0x80]);
    const store = (b: Uint8Array) => new S3RawEmailStore(recordingS3(() => bodyOf(b)).client, BUCKET);
    expect(Array.from(await store(bytes).get(MESSAGE_ID))).toEqual(Array.from(bytes));
    expect((await store(new Uint8Array()).get(MESSAGE_ID)).length).toBe(0);
  });
});
describe("S16 R4.5 S3RawEmailStore rethrows read failures with no cause and no address", () => {
  async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
    return promise.then(
      () => {
        throw new Error("Expected the read to reject");
      },
      (error: unknown) => error,
    );
  }
  it("turns an SDK error that names an address into a RawEmailReadError with <address> and no cause", async () => {
    const denied: Error = new Error(`Access denied for ${SENDER}`);
    denied.name = "AccessDenied";
    const { client } = recordingS3(() => denied);
    const error: unknown = await rejectionOf(new S3RawEmailStore(client, BUCKET).get(MESSAGE_ID));
    expect(error).toBeInstanceOf(RawEmailReadError);
    expect((error as Error).name).toBe("RawEmailReadError");
    expect((error as Error).message).toBe("AccessDenied: Access denied for <address>");
    expect((error as Error).cause).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(error, "cause")).toBe(false);
  });
  it("throws when the response has no body", async () => {
    const { client } = recordingS3(() => ({}));
    const error: unknown = await rejectionOf(new S3RawEmailStore(client, BUCKET).get(MESSAGE_ID));
    expect(error).toBeInstanceOf(RawEmailReadError);
    expect((error as Error).cause).toBeUndefined();
  });
  it("throws when the body can't be read, without the reader's message or cause", async () => {
    const { client } = recordingS3(() => ({
      Body: {
        transformToByteArray: async () => {
          throw new Error(`stream broke for ${SENDER}`);
        },
      },
    }));
    const error: unknown = await rejectionOf(new S3RawEmailStore(client, BUCKET).get(MESSAGE_ID));
    expect(error).toBeInstanceOf(RawEmailReadError);
    expect((error as Error).message).not.toContain(SENDER);
    expect((error as Error).cause).toBeUndefined();
  });
});
