// A recording `fetch` for the Http_Api_Client tests (S10 R11.8), the same pattern as the backend's BetterApiClient
// tests: it records every request and answers from a script, so no request-mocking library is needed.
// jsdom has no Response class, so each reply is a small object with the members a fetch caller reads: `status`,
// `ok`, `headers`, `text()` and `json()`.
export interface RecordedRequest {
  readonly url: string;
  readonly init: RequestInit;
}
/** One scripted answer: a status with a JSON body or raw text, or a rejection (a network failure). */
export type Reply =
  | { readonly status: number; readonly json: unknown }
  | { readonly status: number; readonly text: string }
  | { readonly reject: unknown };
export interface RecordingFetch {
  readonly fetch: typeof fetch;
  readonly requests: readonly RecordedRequest[];
  /** The request's headers, normalised whether the client passed an object, pairs or a Headers instance. */
  headersOf(index: number): Headers;
}
class ScriptedResponse {
  readonly headers: Headers = new Headers({ "content-type": "application/json" });
  constructor(
    readonly status: number,
    private readonly body: string,
  ) {}
  get ok(): boolean {
    return this.status >= 200 && this.status <= 299;
  }
  async text(): Promise<string> {
    return this.body;
  }
  async json(): Promise<unknown> {
    return JSON.parse(this.body);
  }
}
/** Answers each request with the next reply; a request beyond the script rejects, and shows in `requests`. */
export function recordingFetch(...replies: readonly Reply[]): RecordingFetch {
  const requests: RecordedRequest[] = [];
  const script: Reply[] = [...replies];
  // A function expression, not an arrow, so `this` can be checked: a browser's fetch throws "Illegal invocation"
  // when called as a method of another object (for example `this.options.fetch(...)`), so the client must call it
  // unbound or bound to the window.
  const fetchImpl = async function (this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    }
    requests.push({ url: String(input), init: init ?? {} });
    const reply: Reply | undefined = script.shift();
    if (reply === undefined) throw new Error(`Unexpected request ${requests.length}: ${String(input)}`);
    if ("reject" in reply) throw reply.reject;
    const body: string = "json" in reply ? JSON.stringify(reply.json) : reply.text;
    return new ScriptedResponse(reply.status, body) as unknown as Response;
  };
  return {
    fetch: fetchImpl as typeof fetch,
    requests,
    headersOf(index: number): Headers {
      return new Headers(requests[index]?.init.headers);
    },
  };
}
