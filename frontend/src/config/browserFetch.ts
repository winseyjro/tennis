// The page's fetch, which main.tsx hands to start-up for /config.json and the Http_Api_Client. A wrapper rather than
// `window.fetch` itself: each caller invokes what it is given as a plain function, and the wrapper calls the global
// fetch the same way, so a browser never sees another `this` and throws "Illegal invocation". It lives in config/
// because only config/ and lib/api/ may touch fetch (R5.10).
export const browserFetch: typeof fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
  fetch(input, init);
