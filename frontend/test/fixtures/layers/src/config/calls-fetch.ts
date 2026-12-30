// R5.10: config/ may call fetch (it loads /config.json).
export const load = (url: string): Promise<Response> => fetch(url);
