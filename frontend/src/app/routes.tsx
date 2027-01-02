// The app's route tree (S10 R13.1 to R13.9), used by the browser router, by the prerender step (publicPage.tsx) and by
// the build that writes the Route_Manifest from it (R30.7). No path contains a "." (R13.2, D25): S09's routing
// function treats a last segment with a dot as a file.
//
// Layout routes carry the guards, outermost first, so a Visitor is redirected before anything reads the Http_Api:
// - RootLayout: React Aria's router link-up and focus on route change.
// - PublicLayout: the Landing_Page, the auth screens (RequireSignedOut) and Not Found.
// - RequireSignedIn > SignedInFrame: the signed-in shell, then the first-run guards on preferences.
//
// Each screen's `handle` holds its head data, which withScreenHead applies once the screen shows. The auth screens,
// setup, alerts, history and account are lazy chunks (R13.9). The signed-in branch's frame, guards and Home are one
// lazy chunk too (signedInBranch.ts), loaded in parallel with the screen's own: they need TanStack Query, and the
// public pages' first load is React and the router only (design "Performance budgets"). The Landing_Page is not lazy,
// because it's prerendered and hydrated straight away (R30.2).
import type { ComponentType } from "react";
import type { RouteObject } from "react-router";
import { LANDING } from "../content/landing";
import { SITE_URL } from "../features/landing/structuredData";
import { ShellSkeleton } from "./ContentSkeleton";
import { RequireSignedIn, RequireSignedOut } from "./guards";
import { LandingRoute } from "./LandingRoute";
import { NotFound } from "./NotFound";
import { PublicLayout } from "./PublicLayout";
import { RootLayout } from "./RootLayout";
import { RouteError } from "./RouteError";
import { screenHandle, screenTitle, type RouteHandle } from "./routeHandle";
import { withScreenHead } from "./ScreenHead";

/** The one public page's head data, which the prerender step also writes into index.html (R30.1). */
const LANDING_HANDLE: RouteHandle = { title: LANDING.title, description: LANDING.description, canonical: SITE_URL };

/** The notice's head data, which the prerender step writes into privacy.html (S18 R5.1). */
const PRIVACY_HANDLE: RouteHandle = {
  title: screenTitle("Privacy notice"),
  description:
    "What CourtPing keeps about you, why, who else holds it, how long it is kept, and how to ask for it to be deleted.",
  canonical: `${SITE_URL}privacy`,
};

const signedInBranch = () => import("./signedInBranch");

/** A lazy layout route's loader: a component of the signed-in branch's chunk. */
function branchLayout(pick: (branch: Awaited<ReturnType<typeof signedInBranch>>) => ComponentType) {
  return async (): Promise<{ Component: ComponentType }> => ({ Component: pick(await signedInBranch()) });
}

/** A lazy route's loader: the screen's chunk, with the screen wrapped so it sets its title. */
function lazyScreen(load: () => Promise<ComponentType>): () => Promise<{ Component: ComponentType }> {
  return async () => ({ Component: withScreenHead(await load()) });
}

const authRoutes: RouteObject[] = [
  {
    path: "sign-in",
    handle: screenHandle("Sign in"),
    lazy: lazyScreen(async () => (await import("../features/auth/SignInScreen")).SignInScreen),
  },
  {
    path: "sign-up",
    handle: screenHandle("Create account"),
    lazy: lazyScreen(async () => (await import("../features/auth/SignUpScreen")).SignUpScreen),
  },
  {
    path: "confirm",
    handle: screenHandle("Confirm your email"),
    lazy: lazyScreen(async () => (await import("../features/auth/ConfirmScreen")).ConfirmScreen),
  },
  {
    path: "forgot-password",
    handle: screenHandle("Forgot password"),
    lazy: lazyScreen(async () => (await import("../features/auth/ForgotPasswordScreen")).ForgotPasswordScreen),
  },
  {
    path: "reset-password",
    handle: screenHandle("Reset password"),
    lazy: lazyScreen(async () => (await import("../features/auth/ResetPasswordScreen")).ResetPasswordScreen),
  },
];

const signedInRoutes: RouteObject[] = [
  {
    lazy: branchLayout((branch) => branch.RequireSavedPreferences),
    children: [
      {
        path: "home",
        handle: screenHandle("Home"),
        lazy: lazyScreen(async () => (await signedInBranch()).HomeRoute),
      },
      {
        path: "alerts",
        handle: screenHandle("Alerts"),
        lazy: lazyScreen(async () => (await import("../features/alerts/AlertsScreen")).AlertsScreen),
      },
      {
        path: "history",
        handle: screenHandle("History"),
        lazy: lazyScreen(async () => (await import("../features/history/HistoryScreen")).HistoryScreen),
      },
    ],
  },
  {
    lazy: branchLayout((branch) => branch.RequireNoPreferences),
    children: [
      {
        path: "setup",
        handle: screenHandle("Set up alerts"),
        // setupRoute.tsx hands the setup screen the alerts editor's parts (R14.2, R5.8).
        lazy: lazyScreen(async () => (await import("./setupRoute")).SetupRoute),
      },
    ],
  },
  {
    // No preferences guard: a first-run user can still reach their account, to sign out or get help.
    path: "account",
    handle: screenHandle("Account"),
    lazy: lazyScreen(async () => (await import("../features/account/AccountScreen")).AccountScreen),
  },
];

export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <RouteError />,
    // Shown on a page load whose screen is a lazy chunk, until the chunk arrives.
    hydrateFallbackElement: <ShellSkeleton />,
    children: [
      {
        element: <PublicLayout />,
        children: [
          { index: true, handle: LANDING_HANDLE, Component: withScreenHead(LandingRoute) },
          // A lazy chunk (S18 D3, R6.2): the public pages' first load is React and the router only, and the notice's
          // text is needed only by someone who opens it. Outside RequireSignedOut, so signed-in users can read it too.
          {
            path: "privacy",
            handle: PRIVACY_HANDLE,
            lazy: lazyScreen(async () => (await import("../features/privacy/PrivacyPage")).PrivacyPage),
          },
          { element: <RequireSignedOut />, children: authRoutes },
          { path: "*", handle: screenHandle("Page not found"), Component: withScreenHead(NotFound) },
        ],
      },
      {
        element: <RequireSignedIn />,
        children: [{ lazy: branchLayout((branch) => branch.SignedInFrame), children: signedInRoutes }],
      },
    ],
  },
];
