// Start-up (S10 R7.1 to R7.5): load /config.json, build the page's auth and API clients from it, then render the app
// inside the providers. Until the config arrives it shows the app shell's skeleton; if the config can't be loaded or
// fails the schema, a full page with Retry, and no client is built, so no Cognito or Http_Api request can be made.
//
// The fetch and both factories are props, so start.tsx passes the browser's fetch, the lazily loaded
// Cognito_Auth_Service and the HttpApi, and the tests pass a recording fetch and the fakes. start.tsx loads this
// module lazily, for the App_Shell only: it brings Zod and TanStack Query, which a public page doesn't load before
// first paint (R30.3).
import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { loadRuntimeConfig, type RuntimeConfig } from "../config/runtimeConfig";
import type { Api } from "../lib/api/Api";
import { ApiProvider } from "../lib/api/ApiContext";
import type { HttpApiOptions } from "../lib/api/HttpApi";
import { AuthProvider } from "../lib/auth/AuthProvider";
import type { AuthService } from "../lib/auth/AuthService";
import { AppShell } from "../ui/AppShell";
import { Button } from "../ui/Button";
import { createClients, type Clients } from "./clients";
import { StartupSkeleton } from "./StartupSkeleton";

export interface BootProps {
  /** Used for /config.json and handed to the API client, so every request goes through it. Called unbound. */
  readonly fetch: typeof fetch;
  /** May resolve later: start.tsx loads the Auth_Library while /config.json is on its way. */
  readonly createAuth: (config: RuntimeConfig) => AuthService | Promise<AuthService>;
  readonly createApi: (options: HttpApiOptions) => Api;
  readonly children?: ReactNode;
}

type Phase =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly afterRetry: boolean }
  | { readonly kind: "ready"; readonly clients: Clients };

export const UNAVAILABLE_HEADING: string = "CourtPing is unavailable right now";

export function Boot({ fetch: fetchImpl, createAuth, createApi, children }: BootProps): ReactElement {
  const [attempt, setAttempt] = useState<number>(0);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  // The attempt whose request has been sent. StrictMode runs this effect twice on mount, and there is no cleanup to
  // cancel the first run, so the second run sees the ref and sends nothing: one request per attempt.
  const started = useRef<number>(-1);

  useEffect(() => {
    if (started.current === attempt) return;
    started.current = attempt;
    loadRuntimeConfig(fetchImpl)
      // Inside the chain, so a factory that rejects the config also shows the unavailable page.
      .then(async (config: RuntimeConfig) => createClients(config, fetchImpl, await createAuth(config), createApi))
      .then(
        (clients: Clients) => setPhase({ kind: "ready", clients }),
        () => setPhase({ kind: "failed", afterRetry: attempt > 0 }),
      );
  }, [attempt, fetchImpl, createAuth, createApi]);

  if (phase.kind === "ready") {
    const { auth, api, queryClient, clearQueries } = phase.clients;
    return (
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={api}>
          <AuthProvider auth={auth} onSignedOut={clearQueries}>
            {children}
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    );
  }

  if (phase.kind === "failed") {
    const retry = (): void => {
      setPhase({ kind: "loading" });
      setAttempt((previous: number) => previous + 1);
    };
    return <Unavailable afterRetry={phase.afterRetry} onRetry={retry} />;
  }

  return <StartupSkeleton />;
}

/**
 * Retry shows the skeleton again rather than a pending button: React Aria announces a pending button through a live
 * region that points at the button, and that reference would dangle once the app replaces the page. When a retry
 * fails, focus goes back to Retry, which the skeleton had taken off the page.
 */
function Unavailable({ afterRetry, onRetry }: { readonly afterRetry: boolean; readonly onRetry: () => void }) {
  return (
    <AppShell>
      <div className="mx-auto flex max-w-md flex-col items-start gap-4 py-12">
        <h1 className="text-2xl font-semibold text-ink">{UNAVAILABLE_HEADING}</h1>
        <p className="text-ink-muted">
          Check your connection and try again. If it keeps happening, email{" "}
          <a className="font-semibold text-grass underline" href="mailto:help@courtping.net">
            help@courtping.net
          </a>
          .
        </p>
        <Button onPress={onRetry} autoFocus={afterRetry}>
          Retry
        </Button>
      </div>
    </AppShell>
  );
}
