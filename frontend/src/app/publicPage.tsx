// The public pages (S10 R30): the tree the prerender step renders into each page's HTML and start.tsx hydrates, so
// the two can't drift apart. It holds the router and the session state only; the Auth_Service, the Http_Api and the
// query client arrive from the idle session check (R30.3, R30.4), and nothing above the router changes type when they
// do, so the page a Visitor is reading is never re-rendered from scratch.
import { StrictMode, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createMemoryRouter, matchRoutes, RouterProvider, type DataRouter } from "react-router";
import { AuthProvider } from "../lib/auth/AuthProvider";
import type { AuthService } from "../lib/auth/AuthService";
import { DataClientsContext, type DataClients } from "./dataClients";
import { AWAITING_SESSION_CHECK } from "./placeholderAuth";
import { headOf, type RouteHandle } from "./routeHandle";
import { routes } from "./routes";

export interface PublicPage {
  /** The canonical path (D36). */
  readonly path: string;
  /** The file under dist/ that serves it. */
  readonly file: string;
}

/** Every public page, prerendered to its own file; every other router path is an app route served app.html. */
export const PUBLIC_PAGES: readonly PublicPage[] = [
  { path: "/", file: "index.html" },
  { path: "/privacy", file: "privacy.html" },
];

/** What the session check hands over: the Auth_Service, and the data clients when it could build them. */
export interface PublicSession {
  readonly auth: AuthService;
  readonly data: DataClients | null;
  /** Clears the query cache when a signed-in session ends (R9.9, R9.11). */
  readonly onSignedOut?: () => void;
}

/** Starts the session check, which calls `show` with each session it settles on. */
export type CheckSession = (show: (session: PublicSession) => void) => void;

export interface PublicAppProps {
  readonly router: DataRouter;
  /** Absent when prerendering: the build has no session to check. */
  readonly checkSession?: CheckSession;
}

export function PublicApp({ router, checkSession }: PublicAppProps): ReactElement {
  const [session, setSession] = useState<PublicSession | null>(null);
  // StrictMode runs the effect twice on mount; the check starts once.
  const started = useRef<boolean>(false);

  useEffect(() => {
    if (started.current || checkSession === undefined) return;
    started.current = true;
    checkSession(setSession);
  }, [checkSession]);

  const data: DataClients | null = useMemo(() => session?.data ?? null, [session]);
  return (
    <AuthProvider auth={session?.auth ?? AWAITING_SESSION_CHECK} onSignedOut={session?.onSignedOut}>
      <DataClientsContext value={data}>
        <RouterProvider router={router} />
      </DataClientsContext>
    </AuthProvider>
  );
}

function publicPageAt(path: string): PublicPage {
  const page: PublicPage | undefined = PUBLIC_PAGES.find((candidate: PublicPage) => candidate.path === path);
  if (page === undefined) throw new Error(`${path} is not a public page`);
  return page;
}

/** The public page at `path` as the prerender step renders it, on a memory router at that path. */
export function publicPageElement(path: string): ReactElement {
  publicPageAt(path);
  return (
    <StrictMode>
      <PublicApp router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </StrictMode>
  );
}

/** The head data the public page at `path` carries in its route's handle, for the prerender step (R30.1). */
export function publicPageHead(path: string): RouteHandle {
  publicPageAt(path);
  return headOf((matchRoutes(routes, path) ?? []).map((match) => match.route.handle));
}
