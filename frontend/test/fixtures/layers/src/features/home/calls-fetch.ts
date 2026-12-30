// R5.10 violation: code outside lib/api/ and config/ calls fetch.
export const load = (url: string): Promise<Response> => fetch(url);
