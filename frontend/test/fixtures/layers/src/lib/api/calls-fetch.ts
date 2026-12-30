// R5.10: lib/api/ may call fetch.
export const load = (url: string): Promise<Response> => fetch(url);
