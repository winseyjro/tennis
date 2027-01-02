# Frontend architecture (CourtPing)

> **Status:** built in S10 (`10-frontend-app`) and deployed to dev at `https://dev.courtping.net` (task 20.2, the D43
> fix redeployed at 20.4). Prod comes with S11.
> **Last updated:** December 2026
> Goes with [`SOFTWARE_ARCHITECTURE.md`](./SOFTWARE_ARCHITECTURE.md) (backend layers, the `GET /courts` route),
> [`INFRASTRUCTURE.md`](./INFRASTRUCTURE.md) (§6.6 `WebHosting`) and the S10 spec:
> [requirements](../../.kiro/specs/10-frontend-app/requirements.md),
> [design](../../.kiro/specs/10-frontend-app/design.md) and [tasks](../../.kiro/specs/10-frontend-app/tasks.md). Requirement IDs are written `R<n>.<m>`, decisions `D<n>`;
> both refer to that spec.

This document describes CourtPing's web app as built: how `frontend/` is organised and why, how it starts, signs
people in and talks to the API, how it's styled, secured, measured and found by search engines, and how it's tested.
Product decisions (screens, copy, colours) are in the design; this document says where they live in code.

---

## 1. Summary

- **What it is.** A React single-page app (the Spa) that lets people sign up, choose courts and times, pause alerts
  and see the alerts they were sent. It talks only to Cognito (sign-in) and the S07 HTTP API (`/me/preferences`,
  `/me/notifications`, and `GET /courts`, added by S10). It's served by S09's CloudFront distribution from
  `frontend/dist`.
- **One public page.** `/` is prerendered at build time to `index.html`, so crawlers and link previews get real
  content. Every app route (`/home`, `/sign-in`, …) is served `app.html`, an empty shell marked `noindex`. Any other
  path gets a real 404 from the routing function.
- **Ports at the edges.** Auth sits behind an `AuthService` port with one Cognito adapter; the API behind an `Api`
  port with one `HttpApi` adapter. Screens and tests use the ports, so the tests run against fakes and the library
  choice is one file.
- **Rules are checks, not conventions.** Layer rules run in dependency-cruiser and ESLint; the auth supply chain,
  the CSP placeholder, the bundle budgets and the built HTML are all checked by `npm run verify`.
- **Strict CSP.** `script-src 'self'` with no `'unsafe-eval'`, and `style-src 'self'` plus two fixed hashes for
  React Aria's injected `<style>` blocks, with no `'unsafe-inline'` (D43).

---

## 2. Stack

| Concern | Choice | Version (exact pin) | Why |
|---|---|---|---|
| Build | Vite, `@vitejs/plugin-react` | 8.4.6, 6.4.0 | The plan named Vite; dev CORS allows its port 5173 (S07 D21). |
| UI | React, React DOM | 19.3.1 | The plan named React. `prerender` from `react-dom/static` renders `/` at build time. |
| Components | React Aria Components (React Aria 3.54 underneath) | 1.23.0 | Accessible, good touch handling, and only two fixed `<style>` blocks, which the CSP allows by hash (D5b, D43). |
| Styling | Tailwind CSS, `@tailwindcss/vite` | 4.3.5 | Tokens in CSS, static output, no CSS-in-JS at run time. |
| Routing | React Router (data router) | 8.5.5 | Lazy routes, `useBlocker` for unsaved changes. |
| Server state | TanStack Query | 5.109.0 | Caching, retries, optimistic pause, infinite query for `nextCursor`. |
| Auth | `amazon-cognito-identity-js` | 10.1.0 | AWS-maintained, no Amplify, no AWS SDK, SRP, rotation-safe refresh, cross-tab sync (D4, D29). |
| Validation | Zod (also through `@tennis/api-contracts`) | 4.6.7 | The same schemas as the backend; run `jitless` (D43). |
| Font, icons | `@fontsource-variable/inter`, `lucide-react` | 6.0.1, 1.96.0 | Self-hosted Inter (Latin subset only); icons imported one by one. |
| Unit and component tests | Jest 30 (root), `jest-environment-jsdom`, Testing Library, user-event, jest-dom, axe-core, fast-check | 30.5.2, 16.3.3, 14.6.15, 8.0.0, 4.14.1, 5.0.1 | One test runner across the repository (D6). |
| Browser tests | `@playwright/test` | 1.66.1 | Real WebKit and Chromium for the dev smoke and search suites; never in `verify`. |

No global state library and no date library: dates use `Intl.DateTimeFormat` with `timeZone: "Europe/London"`
(`src/lib/format/london.ts`). Every dependency is pinned exactly, and `scripts/test/workspace.test.ts` checks that
`frontend/package.json` declares exactly these runtime dependencies (R4.1, R6.4). The root adds only
`eslint-plugin-react-hooks` 7.1.1 for the frontend. `eslint-plugin-jsx-a11y` isn't used: it doesn't support ESLint 10
yet (RI4), so axe covers the same ground at run time.

---

## 3. Layout and layer rules

```
frontend/
├── package.json          # exact pins; scripts dev, build, preview, config:dev, test:e2e:dev; config.devSite
├── tsconfig.json         # extends tsconfig.base.json; Bundler, DOM libs, react-jsx; includes scripts/ and e2e/
├── vite.config.ts        # React and Tailwind, plus three build-only plugins (§10, §11)
├── playwright.config.ts  # iPhone 15, Pixel 8, Desktop Chrome
├── index.html            # Vite's template: viewport, theme-color, icons, manifest (CSP <meta> added at build)
├── public/assets/        # versioned hand-made files: favicon, icons, manifest, og-image (*.v1.*)
├── scripts/
│   ├── prerender.ts      # after vite build: index.html, app.html, route-manifest.json (§12)
│   ├── brandImages.ts    # draws the PNG icons and the og-image (Node zlib only); output is checked in
│   └── checks/           # bundle.ts, sizeBudget.ts, authPackages.ts (§10, §11)
├── src/
│   ├── main.tsx          # the one entry: wires the browser's fetch, lazy clients and whenIdle into start()
│   ├── app/              # start-up, router, layouts, guards, head data, composition of features
│   ├── config/           # runtimeConfig.ts (/config.json), browserFetch.ts, zodConfig.ts
│   ├── content/          # landing.ts: the landing page's copy, with a source and checked date per fact
│   ├── lib/
│   │   ├── auth/         # AuthService port, CognitoAuthService, AuthProvider/useAuth, lazy loader
│   │   ├── api/          # Api port, HttpApi, errors, retryPolicy, queryClient, ApiContext, queries
│   │   └── format/       # London date and time formatting
│   ├── features/         # auth, home, alerts (model/ + components/), setup, history, account, landing
│   ├── ui/               # design-system components on React Aria
│   └── styles/           # tokens.css, base.css
├── test/                 # Jest: unit, component, property; build/ (reads dist); fakes/; fixtures/; support/
└── e2e/                  # Playwright smoke and search suites
```

The folders follow the backend's idea of layers, adapted to a browser app. The rules (design "Layer rules"):

| Rule | What it forbids | Enforced by |
|---|---|---|
| R5.6 `frontend-ui-is-standalone` | `ui/` importing anything else under `src/` | dependency-cruiser |
| R5.7 `frontend-model-is-pure` | `features/*/model/` importing React, `lib/`, or any package but `@tennis/api-contracts` | dependency-cruiser |
| R5.8 `frontend-no-cross-feature` | one feature importing another feature's folder, even a type | dependency-cruiser |
| R5.9 `frontend-no-server-code` | `src/` importing `backend/`, `infrastructure/` or a Node core module | dependency-cruiser |
| R5.10 | `fetch` (including `window.`/`globalThis.`/`self.fetch`) outside `lib/api/` and `config/` | ESLint (`no-restricted-globals`, `no-restricted-properties`) |
| R6.1 `frontend-auth-library-only-in-lib-auth`, `frontend-lib-auth-packages` | the Auth_Library imported outside `lib/auth/`; `lib/auth/` importing any package but React and the Auth_Library | dependency-cruiser |
| R4.7 | `dangerouslySetInnerHTML` anywhere in `frontend/` | ESLint (`no-restricted-syntax`) |

The rules are `frontendRules` in `.dependency-cruiser.cjs`, run by verify's `layer-rules` step over `frontend/src`.
`backend/test/unit/architecture/frontend-layer-rules.test.ts` runs them against deliberate violations in
`frontend/test/fixtures/layers/` (ESLint-ignored), so a rule that stops matching fails a test.

Because features can't import each other, `app/` composes them. `app/setupRoute.tsx` hands `SetupScreen` the alerts
editor's components and model functions as props, and `app/homeRoute.tsx` gives Home its Court_Hours from the alerts
model. A few small helpers are repeated across features (the booking-link check in Home and History, `messageOf` in
auth and Account) rather than shared, for the same reason. Tests may import `backend/src/domain` (Property 3, the
landing drift test); `src/` never does.

---

## 4. Start-up

`main.tsx` calls `start(container, { fetch, loadAuth, createApi, whenIdle })` (`app/start.tsx`). Both HTML files load
the same entry module; `start` picks the path from whether `#root` already holds markup (R30.2).

**A prerendered public page (`index.html`).**
1. `hydrateRoot` hydrates `PublicApp` (`app/publicPage.tsx`) on a browser router. It's the same tree the prerender
   step rendered, so there's no mismatch.
2. Until the session check, `AuthProvider` gets a stand-in Auth_Service (`app/placeholderAuth.ts`) whose
   `currentUser` never settles, so the status stays `checking`, as it was when the markup was rendered. Nothing
   fetches `/config.json`, loads the Auth_Library or calls Cognito or the API before first paint (R30.3).
3. `whenIdle` (`requestIdleCallback` with a 2 s timeout, or a 50 ms timer where it's missing, as in Safari) runs the
   session check: it lazy-loads `app/clients.ts`, which fetches `/config.json` and loads the Auth_Service in
   parallel, then builds the clients. With a stored session the header shows "Open CourtPing" and `/` moves to
   `/home` (R30.4, R13.5).
4. If the clients can't be built, the page shows signed out through `unreachableAuth`, whose actions reject with the
   `network` error and start the check again.

TanStack Query can't sit above the router on a hydrated page: rendering its provider before idle would put it in the
first load, and adding it afterwards would remount the page being read. So the idle check passes the data clients
down through `DataClientsContext` (`app/dataClients.ts`), and the signed-in branch's `SignedInFrame` provides
`QueryClientProvider` and `ApiProvider` from it. Under Boot and in the tests the providers are already above the
router and the context is null.

**The App_Shell (`app.html`, empty `#root`).** `createRoot` renders a `Suspense` with `StartupSkeleton` around a lazy
`Boot`, and `loadAuth` starts at once, in parallel with Boot's chunk. `Boot` (`app/Boot.tsx`):
1. fetches `/config.json` with `cache: "no-store"` and parses it with the strict `RuntimeConfig` schema
   (`config/runtimeConfig.ts`: four non-empty strings; `apiUrl` only `https:`, or `http:` on `localhost`) (R7.1, R7.3);
2. builds the one Auth_Service (one `CognitoAuth` instance, `tokenRefreshThreshold` 300 s, R7.4), the Http_Api_Client
   and the query client, once, outside render (`createClients` in `app/clients.ts`);
3. renders the app inside the providers. While loading it shows the shell's skeleton (R7.5). If the config can't be
   fetched or parsed, or a factory throws, it shows "CourtPing is unavailable right now" with Retry and builds no
   client, so no Cognito or API request is made (R7.2).

**Lazy chunks.** The entry holds React, the router, React Aria and the public pages. Everything else loads on
demand: each auth screen, setup, alerts, history and account (R13.9); the signed-in branch's frame, preference guards
and Home as one chunk (`app/signedInBranch.ts`, loaded in parallel with a screen's own chunk); the Auth_Library
(`lib/auth/loadAuthService.ts`); `HttpApi` with the Zod schemas (`app/lazyHttpApi.ts`, which returns an `Api` at once
and loads the adapter on first use); TanStack Query; and Home's `ConfirmDialog` (React Aria's modal code), mounted
only when `?pause=1` is seen.

**Local development.** `npm run config:dev -w frontend` downloads dev's public `/config.json` into
`frontend/public/config.json` (gitignored, no AWS credentials, D18), and `npm run dev -w frontend` serves the app on
port 5173. The Spa never reads `import.meta.env` (R4.4); everything stage-specific comes from `config.json`.

---

## 5. Auth

- **Port** (`lib/auth/AuthService.ts`): `signUp`, `confirmSignUp` (with auto sign-in), `resendCode`, `signIn`,
  `confirmSignIn`, `resetPassword`, `confirmResetPassword`, `updatePassword`, `signOut({ global })`,
  `getIdToken({ forceRefresh })`, `currentUser()` and `onChange`. It imports nothing, so no Auth_Library type reaches
  the UI (R9.12).
- **Adapter** (`lib/auth/CognitoAuthService.ts`) wraps 12 methods of the library's `CognitoAuth` (typed as a `Pick`,
  so the tests inject a stub). `cognitoAuthConfig.ts` builds it from the Runtime_Config; `loadAuthService.ts` loads
  both with a dynamic `import()`. Tokens stay in the library's default `localStorage` (D11, R9.7).
- **Sign-in steps.** `DONE` → `done`; `CONFIRM_SIGN_UP` → `confirmSignUp` (the screen resends a code and goes to
  `/confirm`); `RESET_PASSWORD` → `resetPassword` (starts a reset, goes to `/reset-password`);
  `CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED` → `newPasswordRequired` (admin-created users). Every other step,
  including `CONFIRM_SIGN_IN_WITH_TOTP_CODE`, maps to `unsupported`: the screen shows "This sign-in method isn't
  supported. Contact help@courtping.net." and the adapter makes no further library call for that attempt. The
  library stores no tokens until a challenge is answered, and a `signOut` would also sign out other tabs (D21; design
  "Auth", "Abandoning an unsupported step"). `confirmSignIn` reaches the library only to answer a pending
  new-password step.
- **Errors.** Every port method rejects only with an `AuthError` carrying a fixed `code` and message
  (`AUTH_ERROR_MESSAGES`), mapped from the library's error `name`; Cognito's own message never surfaces, and
  `AuthError` has no `cause` it could leak through. The mapping table is in the design's "Auth" section.
- **Token refresh.** The library refreshes with `GetTokensFromRefreshToken` when the ID token is within 300 s of
  expiry, one refresh at a time per tab, keeping the rotated refresh token (D5). The smoke suite's R28.5 test proved
  rotation on dev in all three browser projects (task 20.4), which settles INFRASTRUCTURE.md §12 item 11.
- **Session state** (`lib/auth/AuthProvider.tsx`, `useAuth()`): `status` (`checking`, `signedIn`, `signedOut`),
  `user` (`{ email }` from the ID token), `sessionEnded`, `service` and `signOut`. The library's `signedIn`,
  `signedOut` and `tokenRefresh_failure` events reach it through `onChange`.
- **Session ended.** A `signedOut` event this tab didn't start (another tab's sign-out, or `HttpApi`'s
  `onSessionEnded`, which signs out locally) ends the session with `sessionEnded` set, so protected routes go to
  `/sign-in` with "Your session has ended. Please sign in again." (R9.11). After `signedIn` or `refreshFailed` the
  provider re-checks `currentUser()` and ends the session only if the user is gone.
- **Clearing the cache.** `lib/auth/` may import no package but React, so `AuthProvider` can't reach TanStack Query.
  It takes an `onSignedOut` callback instead, and start-up passes `() => queryClient.clear()` (R9.9, R9.11).
- **Own sign-out.** `RequireSignedIn` provides `useSignOutHere()`, which marks the sign-out as this tab's own, so the
  guard sends the user to `/` rather than to `/sign-in?next=` (R9.9, R9.10).

---

## 6. API client and data fetching

- **Port** `lib/api/Api.ts`: `listCourts`, `getPreferences` (`null` on 404, the first-run signal, R11.5),
  `savePreferences`, `listNotifications(cursor?)`.
- **Adapter** `lib/api/HttpApi.ts`: `new HttpApi({ apiUrl, fetch, tokens, onSessionEnded })`. It builds URLs from
  `apiUrl` and the contracts' `ROUTES`, sends `Authorization: Bearer <ID token>`, checks a `PUT` body against
  `PreferencesBody` before sending, and parses every 2xx body with its contract schema (R11.1 to R11.3, R11.7).
- **Errors** (`lib/api/errors.ts`): `ApiError` (status, plus `message` and `details` when the body passes
  `ErrorResponse`, which API Gateway's own 401 and 429 bodies do); `ContractError` (a 2xx body or outgoing body that
  fails its schema); `NetworkError` (`fetch` rejected or the body couldn't be read).
- **401.** One forced token refresh and one repeat. A second 401, or no token at all, calls `onSessionEnded` once,
  which signs out locally (R11.6).
- **Retry policy** (`lib/api/retryPolicy.ts`), used for every query and mutation through `createQueryClient()`:
  retry only `NetworkError` and `ApiError` 429 or 5xx, at most twice, after about 1 s and then 3 s, each varied by
  up to 25 % (R12.4 to R12.6, Property 5). `PUT /me/preferences` replaces the whole item, so repeating it is safe.

| Hook (`lib/api/queries.ts`) | Key | Stale time | Notes |
|---|---|---|---|
| `useCourts` | `["courts"]` | 1 hour | `GET /courts` also answers `Cache-Control: private, max-age=3600`. |
| `usePreferences` | `["preferences"]` | 60 s | `null` means first run; the guards send the user to `/setup`. |
| `useNotifications` | `["notifications"]` | 30 s | Infinite query on `nextCursor`; the only query that refetches on window focus (R12.2). |

Saves are `useMutation`s in the screens. The editor and setup write the response into `["preferences"]` with
`setQueryData`; Home's pause is optimistic and puts the old value back, with an error toast, if the save fails after
its retries. A cold signed-in load makes at most three API requests (R12.7), inside the stage's burst of 10.
`useApi()` reads the client from `ApiContext`; the tests pass the Fake_Api there.

---

## 7. Routing, guards and navigation

`app/routes.tsx` holds the one route tree, used by the browser router, the prerender step and the Route_Manifest
writer. No path contains a `.` (R13.2, D25). The layout routes carry the guards, outermost first, so a Visitor is
redirected before anything reads the API:

```
RootLayout                     React Aria ↔ router link-up, focus on <h1> after navigation, toast regions
├── PublicLayout               banner, <main>, public footer
│   ├── /                      Landing_Page (not lazy: it's hydrated straight away)
│   ├── RequireSignedOut       auth routes; a Signed_In_User goes to next or /home
│   │   └── /sign-in /sign-up /confirm /forgot-password /reset-password
│   └── *                      Not Found
└── RequireSignedIn            a Visitor goes to /sign-in?next=<path and query>
    └── SignedInFrame          (lazy) data clients when handed down, then SignedInLayout
        ├── RequireSavedPreferences   /home /alerts /history; no saved preferences → /setup
        ├── RequireNoPreferences      /setup; saved preferences → /alerts
        └── /account                  no preferences guard, so a first-run user can still sign out or get help
```

- **Redirect targets.** `app/redirect.ts` accepts a `next` only when it starts with exactly one `/`, isn't followed
  by `/` or `\`, and holds no control character; anything else becomes `/home` (R13.4, Property 6). Control
  characters are excluded because the URL parser strips tab, LF and CR, so `/<tab>/evil.com` would leave the site.
- **Head and focus.** Each route's `handle` is a `RouteHandle` (`app/routeHandle.ts`): a title (`<screen> ·
  CourtPing`, R13.8) and, for a public page only, a description and canonical URL. `withScreenHead` applies it through
  `useDocumentHead`, and `RootLayout` moves focus to the new screen's `<h1>`.
- **Absolute links.** React Router's `useHref` would turn `https://…` or `mailto:` into a path under the current
  route, so `RootLayout` passes React Aria a `useAppHref` that leaves absolute URLs alone. Booking and `mailto:` links
  are plain `<a>` elements anyway.
- **Navigation** (`app/SignedInLayout.tsx`, `ui/TabBar`, `ui/SideNav`): under 768 px a bottom tab bar, from 768 px a
  top bar, from 1024 px a left sidebar, each with Home, Alerts, History and Account (R13.7). The public banner shows
  the brand and "Sign in" (plus "Create free account" from 640 px), or "Open CourtPing" with a session. It leaves out
  the design's section links, because a hash link would go through the router and move focus to the `<h1>`.

---

## 8. Screens

| Route | File | What it does |
|---|---|---|
| `/` | `features/landing/LandingPage.tsx` | Hero, how it works, courts we watch, a sample alert in HTML, FAQ, footer; copy from `content/landing.ts`; no API call (R20). Since S15 the copy names no booking provider (the affiliation FAQ item is now "I can't see my court?": "More courts are coming soon. Register your interest by emailing help@courtping.net."), "Courts we watch" lists only the courts the backend catalogue serves, and the footer adds a "Buy me a coffee" text link under the support address (shared by the auth screens and Not Found). |
| `/sign-up` | `features/auth/SignUpScreen.tsx` | Email, password with the live rule checklist, optional first name; auto sign-in requested (R8). |
| `/confirm` | `features/auth/ConfirmScreen.tsx` | One numeric one-time-code input, "Send a new code"; auto sign-in to `/setup`, or `/sign-in` with a notice. |
| `/sign-in` | `features/auth/SignInScreen.tsx` | SRP sign-in, each sign-in step, and the new-password step in place (R9). |
| `/forgot-password`, `/reset-password` | `features/auth/…` | Same message whether or not the account exists; reset ends on `/sign-in` (R10). |
| `/setup` | `features/setup/SetupScreen.tsx` (via `app/setupRoute.tsx`) | Courts, times, review; "Turn on alerts" saves with `active` true and lands on Home (R14). |
| `/home` | `features/home/HomeScreen.tsx` (via `app/homeRoute.tsx`) | Status card and pause switch, week heatmap, latest alert, 30-day count, share card (a "Share CourtPing" row and, since S15, a "Buy me a coffee" row), `?pause=1` (R17). |
| `/alerts` | `features/alerts/AlertsScreen.tsx` | The Court_Finder (§8.1), court cards, same-times or per-day times, presets, Court_Hours meter, Save bar, discard guard (R16). The Save bar's "Unsaved changes" text is a "Discard changes" button (S17): it appears only with unsaved changes, resets to the last saved preferences with no confirm, and moves focus to the `<h1>`. Setup is unchanged. |
| `/history` | `features/history/HistoryScreen.tsx` | Notifications grouped by London day, booking links for slots still to come, bounce banner, "Load more" (R18). |
| `/account` | `features/account/AccountScreen.tsx` | Token email, change password, sign out, sign out everywhere, the support address (R19). |
| `/privacy` | `features/privacy/PrivacyPage.tsx` | Public, prerendered privacy notice; text from `content/privacy.ts`; lazy chunk (S18). |
| `*` | `app/NotFound.tsx` | Client-side Not Found; on a page load the routing function's 404 answers first (§12). |

**Fixed chrome (S17).** The banner (`AppShell`, `PublicLayout`) is `sticky top-0 z-40`. The tablet top bar and the laptop
side nav are sticky below it (the `top-chrome` utility in `base.css`), and `html` has `scroll-padding-top` so anchors
clear the banner. The document still scrolls, so the tab bar and Save bar are unchanged.
**Landing court list and hero (S17).** "Courts we watch" is a compact borderless list of court names (list items, not
headings): 2 columns from `sm`, 3 from `lg`. Below `sm` it shows the first 3 courts and a native `<details>` "Show all
N courts"; every court stays in the DOM, so the prerendered HTML names all ten. The hero's chalk court lines follow the
screen: landscape below `sm` (tramlines horizontal, net vertical) and portrait from `sm` up, with Tailwind utilities only.
The alerts editor's rules are pure functions in `features/alerts/model/` (state, `normalise`, `times`,
`courtHours`, `validate`, `toBody`, `fromResponse`, presets), checked against the backend's `Preferences.create` by
Property 3, so a save the editor allows is one the API accepts.

### 8.1 Court_Finder (S17)
`features/alerts/components/CourtFinder.tsx` (rows in `CourtFinderRow.tsx`) is the court picker on `/alerts` and in
Setup. It is one search box with the chosen courts as removable chips above it, and the list below.
- **Search.** The placeholder is "Postcode, park or court name". A postcode (`model/outcode.ts` reads its outward code)
  sorts courts nearest first with distances in miles (`model/geo.ts`; "< 0.1 mi" under a tenth). Any other text
  filters by name and area (`model/courtSearch.ts`: every word must match, accents and punctuation ignored). `GET
  /courts` also returns each court's `lat`, `lng`, `area` and `courtCount`; with no query the list is in catalogue
  order. The catalogue has 10 courts.
- **Outcode_Table.** `model/outcodes.ts` maps each UK outward code to a point. It loads as its own lazy chunk
  (`model/loadOutcodes.ts`, a dynamic `import()`) when the finder first mounts, so it is in neither the Landing_Page's
  nor the Home route's initial JS, and the size budgets (§11) are unchanged. `scripts/build-outcodes.ts` (repo root)
  generates it from postcodes.io; nothing calls that API at run time.
- **Rows.** Each row is a toggle of at least 44 px. Below `sm` the list shows 3 rows and a "Show N more" button (N is the
  true remainder, with no inner scroll, so it doesn't trap swipes). From `sm` up it is a scroll window about 3 rows
  tall (`ui/useIsSmUp.ts` picks the layout). A chosen row stays in the list ticked and also shows as a chip. At the cap
  of 10, unticked rows are disabled with a line saying so. The result count is announced politely.
- **"Use my location" is temporarily disabled.** The button is shown disabled; its code is still in `CourtFinder.tsx`
  (lines marked LOCATION), and re-enabling it is a hand-off.
- **Privacy (R11).** The typed postcode and any device coordinates stay in component state. They are never written to
  `localStorage`, `sessionStorage`, a cookie or the URL. The finder makes no network request of its own, apart from
  loading the Outcode_Table chunk from the app's own origin. The CSP is unchanged, and no third-party script, font,
  image or API call was added.
- **Data credit (OGL v3.0).** The Outcode_Table's points come from the ONS Open Postcode Directory, fetched through
  [postcodes.io](https://postcodes.io). Contains OS data © Crown copyright and database right, Royal Mail data © Royal
  Mail copyright and database right, and National Statistics data © Crown copyright and database right. Used under the
  [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).

---

## 9. Design system and accessibility

- **Tokens** (`src/styles/tokens.css`): the colour tokens of the design's "Colour tokens" table in a Tailwind
  `@theme` block, with dark values under `prefers-color-scheme: dark` and no toggle, since a toggle needs a pre-paint
  inline script the CSP forbids (D15). `ball` is a fill only; text on it uses `on-ball`.
- **Base styles** (`src/styles/base.css`): one `@font-face` for Inter Variable's Latin file with `font-display: swap`
  and a metric-matched Arial fallback; the 2 px `grass` focus ring; 16 px inputs so iOS doesn't zoom; the
  reduced-motion rule; `pb-safe`/`pt-safe` utilities for `env(safe-area-inset-*)`; `dvh` heights. The input and
  reduced-motion rules are unlayered, so no utility can override them.
- **`ui/` components**, each on React Aria Components where one exists: `Button`, `LinkButton`, `TextField`,
  `PasswordField`, `CodeField`, `Switch`, `CheckboxCard`, `DayToggleGroup`, `TimeSelect`, `SegmentedControl`,
  `Meter`, `WeekHeatmap`, `Card`, `Badge`, `Alert`, `EmptyState`, `Skeleton`, `Toast`, `ConfirmDialog`, `AppShell`,
  `TabBar`, `SideNav`, `SkipLink`. They import nothing else from `src/` (R5.6).
- **Rules** (R21 to R23, design "Accessibility"): WCAG 2.2 AA; a skip link first; every field labelled, with its
  error linked by `aria-describedby` and an error summary that takes focus on a failed submit; polite live regions
  for saves and merges, assertive for errors; status never by colour alone; 44 × 44 px for primary touch controls and
  24 × 24 px elsewhere; no layout below 320 px or above 1440 px scrolls sideways.
- **One React Aria trap.** A pending `Button` puts a message in React Aria's live announcer labelled by the button's
  ID for 7 s; if the button leaves the page (the screen navigates), the label dangles and axe fails `role-img-alt`.
  So buttons that lead to navigation (auth screens, setup's "Turn on alerts", Home, Account) don't use `isPending`;
  they show a spinner and ignore a second press in code.

**How it's tested.** Every component test ends with `expectNoAxeViolations` (`test/support/`), which runs axe-core
with the WCAG 2.0 to 2.2 A and AA tags plus best practices and fails on any violation (R23.2). `test/ui/uiAssertions.ts`
checks target sizes, the kept focus ring, live-region politeness and that no `<style>` element was added. Property 7
recomputes every listed contrast pair from `tokens.css`, light and dark. The smoke suite runs axe in real browsers on
ten screens and checks 320 px and 1440 px widths. The manual VoiceOver and TalkBack pass is still open (§14).

---

## 10. Security

- **CSP.** S09 owns the policy (`contentSecurityPolicy` in `infrastructure/lib/constructs/webContent.ts`, D24). The
  Spa's build-only Vite plugin `courtping:csp-meta` puts `<meta http-equiv="Content-Security-Policy"
  content="{{CONTENT_SECURITY_POLICY}}">` straight after `<meta charset>`; `prerender.ts` copies it into `app.html`;
  at synthesis `renderIndexHtml` fills each HTML file with the stage's policy (R24.1, R26.3). The dev server serves
  no CSP, because Vite injects inline scripts and styles there (R24.2). The policy is `default-src 'self';
  script-src 'self'; style-src 'self' <two hashes>; img-src 'self' data:; font-src 'self'; connect-src 'self'
  <API origin> https://cognito-idp.<region>.amazonaws.com; base-uri 'self'; form-action 'self'; object-src 'none';
  upgrade-insecure-requests`. `frame-ancestors` can't go in a meta tag; S09's `X-Frame-Options` covers framing.
- **React Aria's two `<style>` blocks (D43).** usePress injects a fixed `touch-action` rule on the first pressable,
  and usePreventScroll an `overscroll-behavior` rule while a modal is open on iOS. Both texts are fixed, so
  `style-src` allows exactly their SHA-256 hashes; with no `'unsafe-hashes'` they allow no `style` attribute, and
  there's no `style-src-elem` or `style-src-attr`. A nonce can't work on a static site with one policy.
  `infrastructure/test/cspStyleHashes.test.ts` recomputes both hashes from the installed react-aria and fails if
  either text changes or another react-aria module creates a `<style>` (R24.7). The jsdom tests can't see these
  blocks (usePress skips under `NODE_ENV=test`, and the other is iOS only); the first smoke run found them.
- **Zod jitless (D43).** Zod 4 probes `Function("")` when it builds an object schema, which `script-src 'self'`
  blocks. `src/config/zodConfig.ts` sets `z.config({ jitless: true })`, and `config/runtimeConfig.ts` and
  `lib/api/HttpApi.ts`, the only modules that import Zod or the contracts as values, import it first.
  `test/config/zodConfig.test.ts` counts `Function` calls while every schema parses and scans the import order (R24.8).
- **No inline code.** The built HTML holds no inline `<script>` except the two `application/ld+json` blocks, no
  `<style>`, no `style` attribute and no `on…` attribute (R24.3, checked in `test/build/indexHtml.test.ts`). JSON-LD
  is rendered as a text child with `<` escaped as `\u003c` (`features/landing/structuredData.ts`).
  `dangerouslySetInnerHTML` is banned by ESLint.
- **Console.** `console.log` and `console.debug` are removed from the production bundle by marking them pure for
  Rolldown's tree-shaking (`build.rolldownOptions.treeshake.manualPureFunctions`); Vite 8's Oxc minifier ignores
  `esbuild.drop`, and Oxc's `dropConsole` would also remove `warn` and `error`. Nothing logs a token, email or body.
- **Links.** `next` and deep links accept only same-origin paths (§7). Booking links are built from the court's
  `bookingUrlTemplate` and rendered only when the result starts with `https://bookings.better.org.uk/` or, since S12,
  `https://www.lta.org.uk/play/book-a-tennis-court/courts/`, with `target="_blank"` and `rel="noopener noreferrer"`
  (R18.3, R18.4). The link reads "Book on {providerName}" (S12 D14).
  The S15 "Buy me a coffee" links (Home's share card, the public footer) point at the fixed `https://buymeacoffee.com/courtping`
  with `target="_blank"` and `rel="noopener noreferrer"`; no Buy Me a Coffee script, widget or image is loaded.
- **Auth supply chain (D29).** Three checks keep sign-in code on AWS-maintained packages:
  1. `scripts/test/workspace.test.ts` (R6.2) reads `npm ls --all --omit=dev amazon-cognito-identity-js` and fails on
     any package outside `amazon-cognito-identity-js`, `@aws-crypto/*`, `@aws-sdk/*`, `aws-jwt-verify`,
     `@smithy/*`, `tslib`, `buffer`, `base64-js` and `ieee754`.
  2. The build-only plugin `courtping:build-checks` runs `assertAuthPackages` (`scripts/checks/authPackages.ts`) in
     `generateBundle`: every `node_modules` package bundled into a module reachable from `src/lib/auth/` must be
     `amazon-cognito-identity-js`, `@aws-crypto/*`, `@aws-sdk/*`, `@smithy/*` or `tslib`. React imported directly by
     a `lib/auth/` module is the one exception (R6.3). Today it finds `@aws-crypto/sha256-js`, `@aws-crypto/util`,
     `@smithy/util-utf8`, `amazon-cognito-identity-js` and `tslib`.
  3. `npm run build -w frontend` starts with `npm audit signatures`.
- **Other.** `config.json` holds public IDs only. No service worker (R20.5), no analytics or third-party script
  (D16). Tokens in `localStorage` are an accepted risk (D11), reduced by the CSP and the checks above.

---

## 11. Performance budgets

`courtping:build-checks` measures the bundle in `writeBundle` (`scripts/checks/sizeBudget.ts`) and fails the build
when a budget is exceeded. Sizes are gzip at zlib's default level, 1 kB = 1,000 bytes.

| Budget | What's counted | Limit | Measured (2026-12-30) |
|---|---|---|---|
| Landing_Page JS (R25.1) | The entry chunk and its static imports (its modulepreloads); dynamic imports left out | 130 kB | 123.61 kB |
| Home-route JS (R25.1) | The landing set plus the chunks a cold `/home` loads (`HOME_ROUTE_MODULES` in `vite.config.ts`: Boot, clients, the signed-in branch, the Auth_Library, `HttpApi`) and their static imports | 210 kB | 200.40 kB |
| CSS (R25.2) | Every emitted `.css` file | 30 kB | 6.68 kB |
| Fonts on first view (R25.3) | Font files referenced | 1 | 1 (`inter-latin-wght-normal-*.woff2`) |

- **The one revision.** The JS budgets were 200 kB (Home) and 90 kB (landing) until task 16.4, when they became 210
  and 130 kB by your decision: React 19 with react-dom and scheduler (about 67 kB) and react-router's data router
  (about 31 kB) cost about 99 kB before any app code. The landing page's JS is deferred and its HTML gives first
  paint, so the larger landing figure doesn't delay it. The design allows no further revision; the reductions tried
  are listed under the design's "Performance budgets".
- **What loads on `/`.** Before first paint: the HTML (the whole page) and the render-blocking CSS. The entry module
  loads deferred. In the idle callback: `/config.json` and about 60 kB of JS (clients, TanStack Query, Zod schemas,
  the Auth_Library, `HttpApi`).
- **Output shape (R25.4, D23).** `dist/` holds only `index.html`, `app.html`, `route-manifest.json` and `assets/`.
  Every JS, CSS and font file has a content hash in its name; every file from `public/assets/` has `.v<n>.` in its
  name, because S09 caches `assets/` as immutable for a year. Changing an image or the manifest means bumping its
  version. Vite's own public-folder copy is off (`courtping:public-assets` emits `public/assets/` instead), so the
  dev-only `public/config.json` never ships.
- **Lighthouse** targets (R28.7: `/` Performance ≥ 95 and 100 elsewhere; `/sign-in` and `/home` ≥ 90) haven't been
  measured yet (§14).

---

## 12. Search

Design "Search and discovery" (D33 to D42) has the reasoning; this section is what was built.

**One public page (D33).** `/` is the only indexable page. Its copy is in `src/content/landing.ts`, with a source and
a checked date for every fact and no prices. `test/content/landing.drift.test.ts` fails if its court list differs from
the backend catalogue (`backend/src/domain/courts/courts.ts`), which is ten courts since S17: all Better (the three
Islington courts and seven more). The five ClubSpark courts are commented out in the catalogue until ClubSpark allows
CourtPing's requests, so the page doesn't list them. `/privacy` is a second prerendered public page (S18, text in `src/content/privacy.ts`, lazy chunk). Per-court pages are a hand-off.

**Prerendering (D35, R30.1).** `npm run build -w frontend` runs `vite build`, then `NODE_ENV=production tsx
scripts/prerender.ts`, which reads Vite's `dist/index.html` as the template and:
1. writes `app.html`: the same entry script and stylesheets, title `CourtPing`, `<meta name="robots"
   content="noindex">` and an empty `#root`;
2. for each entry of `PUBLIC_PAGES` (`app/publicPage.tsx`; today only `{ path: "/", file: "index.html" }`) renders
   `publicPageElement(path)` with `prerender` from `react-dom/static` into `#root`, and writes the head from the
   route's handle;
3. writes `route-manifest.json` from `routes`.

It fails the build if Vite's output lacks exactly one `<title>`, an empty `#root`, or the CSP placeholder, or if
`og-image.v1.png` is missing.

**Head data.** `index.html` carries the title (41 characters), meta description (147 characters), canonical link
`https://courtping.net/`, `og:title`, `og:description`, `og:type` `website`, `og:url` `https://courtping.net/`,
`og:image` `https://courtping.net/assets/og-image.v1.png` (1200 × 630) with its type, size and alt, and
`twitter:card` `summary_large_image`. Canonical and Open Graph URLs always use the prod origin (D32, D36), so dev
pages point at prod. On client navigation `useDocumentHead` updates the title, description and canonical in place,
and removes the last two on app routes, with no head-management library (R30.5).

**JSON-LD.** Two `<script type="application/ld+json">` blocks rendered by the page itself: `WebSite` (name, url) and
`SoftwareApplication` (`SportsApplication`, `operatingSystem` `Web`, an `Offer` at price 0 GBP). No `FAQPage`
(Google no longer shows it for most sites) and no rating (CourtPing has none and mustn't invent one).

**The Route_Manifest** (`dist/route-manifest.json`, R30.7). Read at synthesis, never deployed:

```json
{ "publicPages": [{ "path": "/", "file": "index.html" }],
  "appRoutes": ["/account", "/alerts", "/confirm", "/forgot-password", "/history", "/home",
                "/reset-password", "/setup", "/sign-in", "/sign-up"] }
```

Every concrete router path that isn't a public page is an app route; the catch-all is left out, and every path must
be canonical (lower case, no trailing slash, no dot). Adding a public page means adding it to `PUBLIC_PAGES`; the
prerender step, the manifest and the routing function follow.

**The routing function (D37, R31.1 to R31.3).** `AppStack` reads the manifest with `builtRouteManifest` (which fails
with "Run npm run build -w frontend first" if it's missing), and `WebHosting` passes it to `routingFunctionCode`
(`webContent.ts`), which embeds it as one path map. The viewer-request function, about 2.1 kB against CloudFront
Functions' 10 kB limit (checked by a test), checks in this order:

| Request | Outcome |
|---|---|
| Host is a redirect host (prod's `www.courtping.net`) | 301 to `https://courtping.net<path>`, query dropped (S09's behaviour, R31.2) |
| Last path segment holds a `.` (`/assets/…`, `/config.json`, `/robots.txt`) | Passed through unchanged |
| A public page path (`/`) | Rewritten to its file (`/index.html`) |
| An app route (`/home`, `/sign-in`, …) | Rewritten to `/app.html` |
| A trailing-slash or upper-case variant of a known path (`/home/`, `/Home`, `//`) | 301 to the canonical path, query kept |
| Anything else | 404 with a small fixed "Page not found" HTML page linking to `/`, no script, `no-cache` |

Every app route shares `/app.html`'s cache entry, because CloudFront's cache key is the rewritten URI.
`infrastructure/test/webContent.routing.property.test.ts` checks every outcome for generated manifests and paths
(Property 11).

**Deployment and `robots.txt` (D38, R31.4, R31.5).** `WebHosting`'s entry deployment renders every top-level `.html`
file in `frontend/dist` with the CSP and uploads them with `config.json` and a per-stage `robots.txt`, all
`no-cache`, invalidating exactly `/app.html`, `/config.json`, `/index.html` and `/robots.txt`. `robotsTxt(stage)` gives
prod `User-agent: *` / `Allow: /` and dev `User-agent: *` / `Disallow: /`. Prod doesn't block app routes, because a
crawler has to fetch them to see their `noindex`. There's no sitemap while there's one page; Google Search Console is
set up in S11 (D39).

---

## 13. Testing

| Where | Runs in verify | What |
|---|---|---|
| Jest project `frontend` (`frontend/test/**`, 66 files, jsdom) | `unit` step, with coverage | Model unit and property tests, `lib/` (API client, retry, queries, auth adapter and provider, formatting), runtime config, start-up and hydration, routes and guards, every `ui/` component, every screen, the landing drift test, the Vite dev-server CSP check (R24.2), the build-check scripts against fixture bundles |
| Jest project `frontend-build` (`frontend/test/build/**`, 3 files) | `frontend-build` step, after the build | `prerender.test.ts` (both HTML files, the manifest), `indexHtml.test.ts` (CSP meta, no inline code, viewport, Open Graph, manifest and icons, `dist/` shape, one font, no service worker, no `console.log`), `publicPages.property.test.ts` (Property 10) |
| Root `unit` project | `unit` step | `frontend-layer-rules.test.ts` (R5.6 to R5.9, R6.1 against fixtures), `scripts/test/workspace.test.ts` (pins, R6.2 allowlist, R6.4), `verify.test.ts`, `fcAssert.test.ts` |
| `infrastructure` tests | `infrastructure-tests` step | `app.test.ts` (`frontend/dist` deployed, both HTML files rendered, R26), `WebHosting.test.ts` (entry deployment, `robots.txt`), `webContent.test.ts` and `webContent.routing.property.test.ts` (routing, Property 11), `robotsTxt.test.ts`, `cspStyleHashes.test.ts` (R24.7) |
| Playwright `frontend/e2e/` | never; user-run against dev | `smoke.spec.ts` (R28.4, R28.5) in iPhone 15, Pixel 8 and Desktop Chrome; `search.spec.ts` (R28.10's HTTP checks) in Desktop Chrome |

- **Fakes, not mocks.** `test/fakes/FakeAuthService.ts` and `test/fakes/FakeApi.ts` implement the ports and record
  calls; `HttpApi` is tested with `test/lib/api/recordingFetch.ts`. No request-mocking library (R11.8). Component
  tests use the real React Aria, TanStack Query and router, and render the real `routes` in a memory router.
- **Helpers.** `test/support/viewport.ts` stubs `matchMedia` for the three layouts; `test/lib/format/deviceTimeZone.ts`
  makes zone-less `Intl` and `Date` answer for a given device zone (Jest can't change `TZ` per file);
  `test/jest/setupEnvironment.cjs` adds a `Request` polyfill bridged to jsdom's `AbortSignal`, which the data router
  needs.
- **Property tests** (fast-check 5.0.1, 100 runs, every `fc.assert` awaited): 1 `normalise`; 2 the editor round
  trip; 3 `validate` agrees with `Preferences.create`; 4 London formatting under three device zones and both clock
  changes; 5 the retry policy; 6 redirect targets; 7 token contrast; 10 every public page is complete; 11 the routing
  function. Property 9 (`bookingUrlTemplate`) is in the backend; Property 8 (no CSP violation) is the smoke suite's.
- **Coverage.** `frontend/src/lib/**` and `frontend/src/features/*/model/**` need 100 % lines, functions and
  statements and 95 % branches (R4.6). `lib/` is checked as a folder; `model/` file by file, through a file glob,
  so a new feature's `model/` is covered with no new key. The last verify (task 20.4) passed with every
  thresholded folder at 100 %.
- **The smoke suite.** Each page gets a `securitypolicyviolation` listener (Property 8), axe (loaded with
  `page.evaluate` of `axe.min.js`, not `addScriptTag`, which the CSP would block) and the 320 px and 1440 px width
  checks. Each project signs in as its own user, `<local>+<project>@<domain>` from `E2E_EMAIL`, because setup shows
  only for a user with no saved preferences. R28.5 moves the library's stored clock drift an hour ahead to force a
  refresh, then checks the refresh token changed and the next API call answered 200. Users are left paused, so dev's
  SES sandbox never tries to email them.

**Running them.**

| What | Command |
|---|---|
| One frontend test file | `npx jest --selectProjects frontend -- <path>` |
| The build-output tests | `npm run build -w frontend && npx jest --selectProjects frontend-build` |
| List the browser tests (no network) | `npx playwright test --list` from `frontend/` |
| Smoke and search suites against dev | `npm run test:e2e:dev -w frontend` with `E2E_EMAIL` and `E2E_PASSWORD` set. The suite needs no AWS credentials, but creating and deleting the test users does (`aws-vault exec tennis -- …`); the full commands are under task 20.4 in [tasks.md](../../.kiro/specs/10-frontend-app/tasks.md). |

---

## 14. Known limits and hand-offs

**Open from the dev evidence.** Task 20.5 was deferred by your decision, so these are open with no evidence (task
20.5's "Recorded" note in [tasks.md](../../.kiro/specs/10-frontend-app/tasks.md), whose prepared steps can be run
as they are):
- R28.7, the Lighthouse mobile scores for `/`, `/sign-in` and `/home`. On dev, `/`'s SEO audit is expected to fail
  because dev's `robots.txt` disallows crawling, so prod is the right place for it.
- R28.8, the real-phone checks on an iPhone and an Android phone, including the VoiceOver and TalkBack pass.
- R28.10's Rich Results Test and WhatsApp link preview. `og:image` points at `courtping.net`, which resolves only
  after S11's first prod deploy, so a dev preview shows no image.
- R28.6's dev clean-up of the three `courtping-e2e+…@example.com` users and their paused preferences.

**Known limits of what's built.**
- A few component tests (`ConfirmScreen`, `ResetPasswordScreen`, `AlertsScreen`) can time out on a heavily loaded
  machine; one verify run failed on them and passed when rerun (task 17). `routes.test.tsx` logs three known `act`
  warnings from Home.
- Home-route JS is 200.40 kB of its 210 kB budget, and the design allows no further revision.
- `help@courtping.net` is shown in the app and receives mail since S16 (2027-01-01): SES stores each message and a
  Lambda forwards it to the owner's personal mailbox. It's receive only, so replies come from that mailbox, not from
  `help@` (INFRASTRUCTURE.md §6.9).
- `content/landing.ts` places "Islington Outdoor Tennis" at Islington Tennis Centre, Market Road, inferred from
  Better's pages; it should be checked.
- `amazon-cognito-identity-js` 10 was a few weeks old when chosen. The `AuthService` port keeps a swap to one file.
- Vite warns that `vite.config.ts` and `scripts/checks/*.ts` use ESM syntax in files loaded as CommonJS; it's a
  warning only.
- verify's `audit` step allows one test-only advisory (GHSA-wp8c-jm64-5g84 in `parse5`, through
  `jest-environment-jsdom`); revisit when that package updates (design "Audit exception").

**Hand-offs (R29.6, recorded in SPEC_IMPLEMENTATION_PLAN.md at close-out).** The support inbox; account deletion
(needs a backend delete route first); "Manage alerts" and "Pause" links in the alert email (S06's wording; the app
already supports `/alerts` and `/home?pause=1`; S13 added one footer link, "Change or pause these alerts", to
`/alerts`, and no `/home?pause=1` link); two-step sign-in; passkeys; Google Search Console, with its TXT value in the same record as S11's apex SPF
record (D39); per-court pages and more venues (D41, design "Hand-off: court pages for search"). Root `SPEC.md` still
lists a web UI as a non-goal and FR4 says there are no public endpoints; both are now contradicted by what's built
(Q-R1), and S00's rewrite fixes them.
