// Runs in each frontend test file after jsdom is set up and before the test framework (S10 R4.5).
// Browsers and Node both have TextEncoder and TextDecoder, but Jest's jsdom environment exposes neither, and
// react-router reads TextEncoder when it loads. Node's own classes fill the gap.
//
// The same goes for Request (S10 task 8.4): react-router's data router builds one for every navigation, and jsdom has
// no fetch API classes. Node's Request is a global of Node's own context, which the jsdom test context doesn't see,
// so it is read from there with vm.runInThisContext. Node's Request accepts only an AbortSignal of its own context,
// while react-router passes the signal of jsdom's AbortController, so the subclass below hands Node's Request a Node
// signal that aborts when jsdom's does. jsdom's AbortController itself stays, because jsdom's addEventListener
// accepts only its own signals.
//
// Nothing else is patched: the API client tests pass their own fetch and responses (R11.8).
// CommonJS rather than TypeScript: frontend/tsconfig.json has no Node types (the app must not use Node APIs), and
// the root .gitignore ignores *.js.
const { TextDecoder, TextEncoder } = require("node:util");
const { runInThisContext } = require("node:vm");

if (typeof globalThis.TextEncoder === "undefined") {
  Object.assign(globalThis, { TextEncoder, TextDecoder });
}

if (typeof globalThis.Request === "undefined") {
  const NodeRequest = runInThisContext("Request");
  const NodeAbortController = runInThisContext("AbortController");
  const NodeAbortSignal = runInThisContext("AbortSignal");

  /** A Node signal that follows `signal`, which may come from jsdom's AbortController. */
  const nodeSignal = (signal) => {
    if (signal === undefined || signal === null || signal instanceof NodeAbortSignal) return signal;
    const follower = new NodeAbortController();
    if (signal.aborted) follower.abort(signal.reason);
    else signal.addEventListener("abort", () => follower.abort(signal.reason), { once: true });
    return follower.signal;
  };

  globalThis.Request = class Request extends NodeRequest {
    constructor(input, init) {
      super(input, init === undefined ? init : { ...init, signal: nodeSignal(init.signal) });
    }
  };
}
