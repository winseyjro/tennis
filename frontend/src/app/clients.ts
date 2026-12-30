// The page's clients, built once from the Runtime_Config (S10 R7.4): the Auth_Service, the Http_Api_Client and the
// query client. Boot builds them for the App_Shell; a hydrated public page builds them in its idle session check
// (R30.4). This module brings Zod and TanStack Query, so it's only ever imported lazily from start.tsx.
import type { QueryClient } from "@tanstack/react-query";
import { loadRuntimeConfig, type RuntimeConfig } from "../config/runtimeConfig";
import type { Api } from "../lib/api/Api";
import type { HttpApiOptions } from "../lib/api/HttpApi";
import { createQueryClient } from "../lib/api/queryClient";
import type { AuthService } from "../lib/auth/AuthService";

export interface Clients {
  readonly auth: AuthService;
  readonly api: Api;
  readonly queryClient: QueryClient;
  /** Stable for the page's lifetime, so AuthProvider isn't handed a new callback on every render. */
  readonly clearQueries: () => void;
}

export type CreateApi = (options: HttpApiOptions) => Api;

export function createClients(config: RuntimeConfig, fetchImpl: typeof fetch, auth: AuthService, createApi: CreateApi): Clients {
  const api: Api = createApi({
    apiUrl: config.apiUrl,
    fetch: fetchImpl,
    tokens: auth,
    // A local sign-out makes the library report "signedOut", which AuthProvider takes as an ended session, so
    // protected routes go to /sign-in with "Your session has ended" (R11.6, R9.11). Local only, so the user's other
    // devices stay signed in. If even that fails there is nothing better to do: the next request answers 401 again.
    onSessionEnded: () => {
      auth.signOut({ global: false }).catch(() => undefined);
    },
  });
  const queryClient: QueryClient = createQueryClient();
  // lib/auth/ can't import TanStack Query (R6.1, R6.3), so AuthProvider clears the cache through this (R9.9, R9.11).
  return { auth, api, queryClient, clearQueries: () => queryClient.clear() };
}

export interface ClientSources {
  readonly fetch: typeof fetch;
  /** Resolves to the factory for the page's one Auth_Service; it loads the Auth_Library. */
  readonly loadAuth: () => Promise<(config: RuntimeConfig) => AuthService>;
  readonly createApi: CreateApi;
}

/** The idle session check's clients: /config.json and the Auth_Service load in parallel. */
export async function loadClients(sources: ClientSources): Promise<Clients> {
  const [config, createAuth] = await Promise.all([loadRuntimeConfig(sources.fetch), sources.loadAuth()]);
  return createClients(config, sources.fetch, createAuth(config), sources.createApi);
}
