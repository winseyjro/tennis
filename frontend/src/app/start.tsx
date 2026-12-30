// Start-up's logic, which main.tsx calls with the browser's pieces (S10 R7, R30.2 to R30.4).
//
// - A root holding prerendered markup (a public page) is hydrated with hydrateRoot. The page renders without
//   /config.json or the Auth_Library; after hydration, in an idle callback, the session check loads both and the data
//   clients, so a Signed_In_User gets "Open CourtPing" and / goes on to /home.
// - An empty root (app.html, the App_Shell) gets createRoot and Boot, which loads /config.json straight away, as
//   before. The Auth_Library loads alongside it rather than after it.
//
// Everything that brings Zod, TanStack Query or the Auth_Library is imported lazily, so a public page's first load is
// React, the router and the page (design "Performance budgets").
import { lazy, StrictMode, Suspense } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { createBrowserRouter } from "react-router";
import type { RuntimeConfig } from "../config/runtimeConfig";
import type { AuthService } from "../lib/auth/AuthService";
import { App } from "./App";
import type { ClientSources, Clients } from "./clients";
import { unreachableAuth } from "./placeholderAuth";
import { PublicApp, type CheckSession, type PublicSession } from "./publicPage";
import { routes } from "./routes";
import { StartupSkeleton } from "./StartupSkeleton";

export interface StartOptions extends ClientSources {
  /** Schedules work after first paint; main.tsx passes whenIdle.ts. */
  readonly whenIdle: (callback: () => void) => void;
}

type AuthFactory = (config: RuntimeConfig) => AuthService;

const LazyBoot = lazy(async () => ({ default: (await import("./Boot")).Boot }));

function sessionOf(clients: Clients): PublicSession {
  return {
    auth: clients.auth,
    data: { api: clients.api, queryClient: clients.queryClient },
    onSignedOut: clients.clearQueries,
  };
}

/**
 * The idle session check: /config.json, the Auth_Service and the data clients, then AuthProvider reads the stored
 * session. If they can't be loaded, the page shows signed out, and an attempt to sign in (or any other auth action)
 * starts the check again.
 */
function checkSessionWhenIdle(options: StartOptions): CheckSession {
  return (show: (session: PublicSession) => void) => {
    let inFlight: boolean = false;
    const check = (): void => {
      if (inFlight) return;
      inFlight = true;
      import("./clients")
        .then(({ loadClients }) => loadClients(options))
        .then(
          (clients: Clients) => show(sessionOf(clients)),
          () => show({ auth: unreachableAuth(check), data: null }),
        )
        .finally(() => {
          inFlight = false;
        });
    };
    options.whenIdle(check);
  };
}

/** loadAuth, started now and shared by every Boot attempt; a failed load is tried again by the next attempt. */
function preloadAuth(loadAuth: StartOptions["loadAuth"]): (config: RuntimeConfig) => Promise<AuthService> {
  let loading: Promise<AuthFactory> | undefined;
  const factory = (): Promise<AuthFactory> =>
    (loading ??= loadAuth().catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));
  void factory().catch(() => undefined);
  return async (config: RuntimeConfig) => (await factory())(config);
}

export function start(container: HTMLElement, options: StartOptions): Root {
  if (container.firstElementChild !== null) {
    return hydrateRoot(
      container,
      <StrictMode>
        <PublicApp router={createBrowserRouter(routes)} checkSession={checkSessionWhenIdle(options)} />
      </StrictMode>,
    );
  }
  const createAuth = preloadAuth(options.loadAuth);
  const root: Root = createRoot(container);
  root.render(
    <StrictMode>
      <Suspense fallback={<StartupSkeleton />}>
        <LazyBoot fetch={options.fetch} createAuth={createAuth} createApi={options.createApi}>
          <App />
        </LazyBoot>
      </Suspense>
    </StrictMode>,
  );
  return root;
}
