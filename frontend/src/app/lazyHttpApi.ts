// The Http_Api_Client for main.tsx, loaded on first use. HttpApi brings the Zod schemas of @tennis/api-contracts,
// which the public pages' first load leaves out (design "Performance budgets"), and start-up's createApi has to
// return an Api straight away. Loading starts as soon as the client is built, before the first request needs it.
import type { Api } from "../lib/api/Api";
import type { HttpApiOptions } from "../lib/api/HttpApi";

export function createLazyHttpApi(options: HttpApiOptions): Api {
  let loaded: Promise<Api> | undefined;
  // A failed chunk load isn't kept, so the next request (a query retry, say) tries again.
  const client = (): Promise<Api> =>
    (loaded ??= import("../lib/api/HttpApi").then(
      ({ HttpApi }) => new HttpApi(options),
      (error: unknown) => {
        loaded = undefined;
        throw error;
      },
    ));
  void client().catch(() => undefined);
  return {
    listCourts: async () => (await client()).listCourts(),
    getPreferences: async () => (await client()).getPreferences(),
    savePreferences: async (body) => (await client()).savePreferences(body),
    listNotifications: async (cursor) => (await client()).listNotifications(cursor),
  };
}
