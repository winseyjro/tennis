# Design Document: 10-frontend-app

> **Status:** draft 6. Approved at gate 1 (draft 4), reopened after gate 3 to add
> [Search and discovery](#search-and-discovery), and re-approved with the answers in
> [Search answers](#search-answers). Corrected at close-out (task 21.4) for requirements RI1 to RI4; RI5 to RI7 were
> folded in when they were found (D22 to D26 and D32, D33 to D42, D43).

## Overview

S10 builds **CourtPing**, the web app people use to manage their court alerts. It is a React single-page app (SPA),
designed mobile-first, served from the S09 CloudFront distribution, and talking only to Cognito and the HTTP API.

After S10:
1. **Accounts.** A visitor can sign up with email and password, confirm the emailed code (and be signed in straight
   away), sign in, reset a forgotten password and sign out. Sign-in uses SRP through **`amazon-cognito-identity-js`
   v10**, AWS's standalone Cognito client, which has no Amplify or AWS SDK dependency (D4). The app sends the
   **ID token** to the API.
2. **Courts from the API.** A new authenticated route, `GET /courts`, returns the court catalogue, booking-link
   templates and the preference caps, so the SPA holds no copy of backend data (D7).
3. **First run.** A user with no saved preferences (`GET /me/preferences` → 404) gets a three-step setup: pick courts,
   pick times, review and turn alerts on.
4. **Alerts editor.** Change courts and day-and-time windows, with a live week preview and a "court-hours" meter
   against the 50-row cap (kept as is, Q1). Unsaved changes are guarded.
5. **Pause and resume.** One switch on the home screen sets `active` (SPEC.md Story 4).
6. **History.** A paged list of past alert emails, grouped by day, with "Book on Better" links for slots still to
   come and a warning when emails are bouncing.
7. **Quality bar.** WCAG 2.2 AA, a strict Content Security Policy with no `unsafe-inline`, performance budgets checked
   in `verify`, Jest component and property tests in `verify`, and a Playwright smoke test against dev.

No table, Cognito setting, throttle or existing route changes. Two-step sign-in (TOTP) is out of scope for now (D20).

## Gate 1 answers

| Q | Your answer | What the design does |
|---|---|---|
| Amplify | "We're not 100% using Amplify." | Amplify is gone from the design. Auth uses `amazon-cognito-identity-js` v10, behind an `AuthService` port (D4). |
| Q1 | Don't adjust the cap now. | Cap stays at 50; the court-hours meter makes it visible and Save is disabled above it (D9). |
| Q2 | We need a courts endpoint. | New `GET /courts`, authenticated, built in S10 with its contract, use case, Lambda and route (D7, D8). |
| Q3 | Jest. | The frontend runs as a third Jest project inside the existing `unit` step (D6). |
| Q4 | First "now", then "we don't need two-step sign-in for now". | Out of scope. No enrolment screens; the sign-in step is handled defensively only (D20, D21). |
| Q5 | Investigate and decide. | S09's design appeared after gate 2, so S10 now follows S09's hosting contract (D22 to D26, D32). |
| Q6 | Best for retention, modern. | Landing page for signed-out visitors only; returning users go straight to Home. Auto sign-in after confirmation, link previews, email deep links (D27). |
| Q7 | Tennis colours that look sleek. | Grass, chalk, optic ball yellow, clay and hard-court blue, with a dark "night session" mode. Contrast checked by a test (D28). |
| Q8 | Pause without deletion. | Kept. Account deletion is a backend hand-off. |
| Q9 | `localStorage` is fine. | Kept (D11). |
| Q-S1 | Keep Playwright for the dev smoke test. | Kept; never in `verify` (D6). |
| Q-S2 | `help@courtping.net`. | Kept as the general support contact: Account page, footer, and sign-in errors the app can't resolve. The address must receive mail before launch (D31). |
| Q-S3 | Name and palette approved. | D1, D28. |
| Auth packages | Only AWS-managed packages for auth in the frontend. | `amazon-cognito-identity-js` is the only auth dependency; `uqr` is dropped; an allowlist check fails the build if the auth code pulls in anything else (D29, D30). `tslib` is the one approved exception (Q-S4). |
| Q-S4 | Accept `tslib`. | Pinned in the allowlist as the only non-AWS package that ships with auth (D29). |
| Q-S5 | No QR code. | Moot now that two-step sign-in is out of scope (D30). |
| Q-S6 | A very cheap SES option forwarding to your personal email; not urgent. | Not built in S10. A researched design is recorded as a hand-off ([Support inbox](#hand-off-support-inbox)): SES receiving in eu-west-2, S3, a small forwarding Lambda, about $0 a month. |

## Scope

- **New workspace `frontend/`**: Vite + React + TypeScript strict app, its Jest tests and its Playwright smoke suite.
- **Search (D33 to D42):** a prerendered landing page, structured data, canonical URLs and a per-stage
  `robots.txt`; the routing-function and deployment changes to S09's hosting; a share button.
- **Courts route (backend and infrastructure):**
  - `packages/api-contracts`: `ROUTES.courts`, `CourtView`, `CourtsResponse`.
  - `backend`: `ListCourts` use case, `bookingUrlTemplate` next to `bookingUrl` in the Better adapter, an entrypoint
    `api/list-courts`, its factory and composition builder.
  - `infrastructure`: a fourth `TennisFunction` and route in `PreferencesApi`, with no table grant.
- **Root tooling:** `frontend` in npm workspaces, the root `build` (typecheck) script, ESLint, Jest (a `frontend`
  project), dependency-cruiser (frontend rules) and `scripts/verify.ts` (one new step).
- **Hosting wiring:** S09's `WebHosting` deploys `frontend/dist` instead of S09's placeholder, and S09's CSP fills
  the Spa's `{{CONTENT_SECURITY_POLICY}}` placeholder (D22, D24).
- **Dev deploy and evidence** (gate 5), including INFRASTRUCTURE.md §12 item 11 (refresh-token rotation).
- **Close-out:** SOFTWARE_ARCHITECTURE.md §7 (courts route) and §8 (frontend layout), a new
  `docs/architecture/FRONTEND.md`, INFRASTRUCTURE.md §6.3, §6.6 and §12 item 11, DATA_MODEL.md (no new access
  pattern; note that `GET /courts` reads no table), the deploy runbook (turning TOTP off for a user, D21), README.md,
  SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- **Account deletion.** Deleting the Cognito user would leave the UserPreferences item and the notifier would keep
  emailing. Needs a backend delete route first (hand-off).
- **Two-step sign-in (TOTP).** Not needed for now (your decision). The pool still allows optional TOTP, so a later
  spec can add enrolment screens with no infrastructure change (D20).
- **Changing email or name.** Both are copied from the ID token into preferences on each `PUT`, so a change needs a
  token refresh and a re-save. Deferred.
- **Passkeys and email codes.** The auth library supports them, but they need the client's auth flows changed to
  `USER_AUTH` and a WebAuthn relying party on the pool. A good next step once the site has its final domain.
- **Service worker, offline mode, web push, native apps.** Alerts stay email-only. A web app manifest is included (D14).
- **Analytics, CloudWatch RUM, third-party scripts.** None (D16).
- **Changing the alert email.** Adding "Manage alerts" and "Pause" links to the email footer is S06's wording; S10
  supports the deep links and records the hand-off (D27).
- **Custom domains, CloudFront, WAF, headers policy.** S09.
- **Raising the row cap** (Q1). **i18n** (en-GB, London time only). **Prod deploy** (S11).

## Must not change

- The three S07 routes, their contracts, handlers and behaviour. `packages/api-contracts` only **gains** the courts
  schemas and `ROUTES.courts`.
- Tables, access patterns, IAM of existing functions, the stream and polling paths.
- Cognito user pool and SPA client settings, including the fixed-at-creation ones (INFRASTRUCTURE.md §6.2). The
  pool's optional TOTP setting stays as it is (D21).
- The HTTP API's throttle (2 rps, burst 10), CORS methods and headers. Origins change only as S09 adds the site URL.
- Every existing test case name and expectation, except those in [Existing tests that change](#existing-tests-that-change).
- `legacy/`.

## References

- SPEC_IMPLEMENTATION_PLAN.md §3, row S10.
- INFRASTRUCTURE.md §6.2 (SPA client: SRP, no secret, rotation with a 10 s grace period, no `ALLOW_REFRESH_TOKEN_AUTH`,
  60 min ID token, 30 day refresh token, optional TOTP), §6.3 (routes, throttle, CORS, the two kinds of 401, one
  function per route), §6.6 (WebHosting, `config.json`, CSP meta tag, routing function), §12 item 11.
- SOFTWARE_ARCHITECTURE.md §5.1, §7 (handler shape, error statuses, contracts), §8.
- S07 design D5, D8, D9, D21, D29.
- `DayTimeWindow` (day 0 = Sunday, `hourEnd` exclusive, 1–24), `Preferences.create`, `config/preferencePolicy.ts`.

## Confirmed facts

Checked on 2026-12-29.

| Fact | How it was checked | Why it matters |
|---|---|---|
| `amazon-cognito-identity-js` 10.x is a rewrite by AWS: no AWS SDK or Amplify dependency, `fetch` and `crypto.getRandomValues` only, SRP by default, Amplify-style method names. 10.0.0 shipped 2026-12-10; 10.1.0 on 2026-12-22. | Package README and `npm view … time`. | The non-Amplify option (D4). It's three weeks old, which is the main risk. |
| It refreshes with `GetTokensFromRefreshToken`, keeps a rotated refresh token, runs one refresh at a time per tab, and when another tab already rotated the token it keeps that tab's tokens. | Read `refreshTokensSingleFlight` and `refreshTokens` in `dist/chunk-ADRZ2W4D.js`, and the README. | Rotation stays on (D5). Settles §12 item 11 on paper; dev evidence step 6 proves it. |
| It syncs sign-in, sign-out and refresh across tabs with a `BroadcastChannel`, and stores tokens in `localStorage` by default. | README "Browser tabs" and "Storage". | No hand-written cross-tab code. |
| It has `setUpTOTP`, `verifyTOTPSetup` and `updateMFAPreference`, and `signIn` returns `CONFIRM_SIGN_IN_WITH_TOTP_CODE` for a user with TOTP on. | README "MFA and TOTP" and the sign-in step table. | A later spec can add two-step sign-in with the same library (D20). |
| Bundle sizes (esbuild, minified, gzip): `amazon-cognito-identity-js` `CognitoAuth` **27 KB**; `aws-amplify/auth` with the same functions **45 KB**; AWS SDK v3 Cognito client plus `cognito-srp-helper` **104 KB**. | Built each in a scratch folder. | D4 and the JS budget. |
| `amazon-cognito-identity-js` 10.1.0 is published by AWS (`amzn-oss`, `aws-amplify-ops`) with an npm provenance attestation built by `.github/workflows/publish.yml` on `main` of `github.com/aws/amazon-cognito-identity-js`. `npm audit signatures` verifies all 15 packages in its tree. | `npm view`, the npm attestations API, `npm audit signatures`. | It is AWS-managed and its published build traces to AWS's repository (D29). |
| Its production tree is: AWS packages (`@aws-crypto/sha256-js`, `@aws-crypto/util`, `@aws-sdk/types`, `aws-jwt-verify`), AWS's Smithy team packages (`@smithy/util-utf8`, `@smithy/util-buffer-from`, `@smithy/is-array-buffer`, `@smithy/types`), Microsoft's `tslib`, and `buffer`, `base64-js`, `ieee754` (feross). | `npm ls --all --omit=dev`, `npm view <pkg> repository maintainers`. | Not every installed package is AWS's. |
| The **browser bundle** of `CognitoAuth` contains only `amazon-cognito-identity-js`, `@aws-crypto/sha256-js`, `@aws-crypto/util`, `@smithy/util-utf8` and **`tslib`**. `buffer`, `base64-js`, `ieee754` and `aws-jwt-verify` are installed but not shipped (they serve the server entry). | esbuild metafile of a browser bundle. | `tslib` (TypeScript's runtime helpers, by Microsoft) is the one non-AWS package that ships. Every AWS JS package built with TypeScript helpers depends on it, Amplify and the AWS SDK included, so no AWS auth option avoids it (Q-S4). |
| With MFA optional, an admin can turn a user's TOTP off with `admin-set-user-mfa-preference`. | AWS API reference for `AdminSetUserMFAPreference`. | The runbook fix for a user who turns TOTP on outside the app (D21). |
| No route serves the court catalogue today. | `packages/api-contracts/src/routes.ts`. | `GET /courts` (D7). |
| `GET /me/preferences` answers 404 for a user who never saved; `PUT` answers 403 when `email_verified` is false. | SOFTWARE_ARCHITECTURE.md §5.1, §7. | 404 means first run. |
| Days are 0 = Sunday … 6 = Saturday; `hourEnd` is exclusive (1–24). | `DayTimeWindow.ts`. | Monday-first display with careful mapping (Property 2). |
| Row cap 50 = courts × distinct (day, hour) pairs. 3 courts on weekday evenings 18:00–22:00 is 60. | `Preferences.create`, `preferencePolicy.ts`. | The meter (D9). |
| Password policy: 12+ characters with upper, lower, digit and symbol. `preventUserExistenceErrors` is on. Cognito's default sender allows 50 emails a day. | INFRASTRUCTURE.md §6.2. | Live checklist; neutral error copy; `LimitExceededException` message. |
| `react-router` 8 and `amazon-cognito-identity-js` are `"type": "module"`; react-router ships **ESM only**. TanStack Query, React Aria Components and the auth library also ship CommonJS. | `npm view <pkg> exports`. | Jest must transform `react-router`, as it already does `fast-check` (D6). |
| Dev CORS allows `http://localhost:5173`; the stacks have no `CfnOutput`s. | `infrastructure/lib/config.ts`. | Local dev on Vite's default port; config from the dev site (D18). |
| The root `.gitignore` ignores `*.js`. | `.gitignore`. | Every frontend config file is `.ts`. |
| S09's design (read 2026-12-29): `WebHosting` takes `siteDirectory`, deploys `<siteDirectory>/assets/` and a rendered `index.html` plus `config.json`, builds the CSP itself into a `{{CONTENT_SECURITY_POLICY}}` placeholder, and adds `https://dev.courtping.net` to dev's `siteOrigins`. | `.kiro/specs/09-web-hosting/design.md`. | S10 follows S09's contract (D22 to D26, D32). |
| Versions: react 19.3.1, vite 8.4.6, tailwindcss 4.3.5, react-aria-components 1.23.0, @tanstack/react-query 5.109.0, react-router 8.5.5, amazon-cognito-identity-js 10.1.0, jest-environment-jsdom 30.5.2, @testing-library/react 16.3.3, @testing-library/jest-dom 8.0.0, axe-core 4.14.1, @playwright/test 1.66.1. | `npm view <pkg> version`. | Pinned exactly, as `workspace.test.ts` requires. |

## Product design

### Who it's for and what they need

One kind of user: a tennis player in Islington who wants to hear about a free court before it's gone. They visit
rarely: once to set up, then to tweak times, pause for a holiday or check what they were sent. Most visits are on a
phone, often from an alert email. So:
- **Fast to a working setup.** Sign-up to "alerts on" in under two minutes.
- **State at a glance.** Home answers "am I getting alerts, for what?" without a tap.
- **Thumb-friendly.** Primary actions at the bottom on phones; targets at least 44 × 44 px.
- **Calm and trustworthy.** Plain words, no dark patterns, no tracking.

### Retention and activation (D27)

For this app, retention comes from useful emails and a site that never gets in the way. The choices that follow:
- **The landing page is for new visitors; returning users go straight to Home.** `/` is always the landing page, so
  search engines and shared links see it (D34). Home lives at `/home`: the installed app opens there, email links go
  there, and a signed-in visitor who opens `/` is sent there as soon as the session check finishes. 30-day sessions
  mean most returns skip sign-in.
- **No dead ends after sign-up.** `confirmSignUp` signs the user in (`autoSignIn`) and drops them into setup. No
  second password entry.
- **Presets that fit the cap,** so the first save succeeds.
- **Show the value.** Home shows "N alerts in the last 30 days", counted from the first notifications page (20
  items), so a full page still within 30 days reads "20+" (RI2), and the latest alert with booking links.
- **Pause, don't leave.** Pausing is one tap, Home says alerts are paused and the choices are saved, and resuming is
  one tap. It doesn't say for how long: `PreferencesResponse` has no timestamp, and adding one would change an S07
  contract (RI1).
- **Email deep links.** `/alerts` opens the editor and `/home?pause=1` opens Home with a "Pause alerts?" confirmation,
  both through sign-in if needed. Adding these links to the email is handed to S06's wording.
- **Link previews.** Open Graph and Twitter card tags with a static 1200 × 630 image, so a link shared in WhatsApp or
  iMessage (how tennis groups pass things on) shows a proper card.
- **No nagging.** No newsletter prompt, pop-ups or "rate us".

### Information architecture

| Route | Screen | Access |
|---|---|---|
| `/` | The landing page, prerendered for search (see [Search and discovery](#search-and-discovery)) | public |
| `/home` | Home | signed in |
| `/sign-in`, `/sign-up`, `/confirm`, `/forgot-password`, `/reset-password` | Auth screens | signed out only |
| `/setup` | First-run setup (3 steps) | signed in, no saved preferences |
| `/alerts` | Alerts editor | signed in |
| `/history` | Alert history | signed in |
| `/account` | Email, change password, sign out, sign out everywhere, support contact | signed in |
| `*` | Not found | any |

No route contains a dot (D25). Public pages are served as their own prerendered HTML files; every other path gets
the app shell (D35).

Navigation: a bottom tab bar under 768 px (Home, Alerts, History, Account), a top bar from 768 to 1023 px and a left
sidebar from 1024 px. Public pages have their own header (logo, Courts, How it works, Sign in, Create free account)
and footer (all public pages, support address). Signed-in users who visit an auth route go to `/home`. Signed-out users who visit a protected route
go to `/sign-in?next=<path>` and return there after signing in (D12).

### Key screens

**Home (phone).**

```
┌───────────────────────────────────┐
│ ● CourtPing                       │
├───────────────────────────────────┤
│ ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓ │  ← grass-green card with chalk court lines
│ ┃ Alerts on              [ ●━ ] ┃ │  ← switch sets `active`
│ ┃ 2 courts · 12 court-hours     ┃ │
│ ┃ Highbury Fields, Islington    ┃ │
│ ┃ Outdoor        [ Edit alerts ]┃ │
│ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ │
│ Your week                         │
│      M  T  W  T  F  S  S          │
│  07  ·  ·  ·  ·  ·  ●  ●          │  ← ball-yellow cells for watched hours
│  18  ●  ●  ●  ·  ·  ·  ·          │
│ 9 alerts in the last 30 days      │
│ Latest alert          See all ›   │
│ ┌───────────────────────────────┐ │
│ │ Sat 2 Jan, 21:58 · 3 slots    │ │
│ │ Islington Outdoor  14:00 Book›│ │
│ └───────────────────────────────┘ │
├───────────────────────────────────┤
│  Home    Alerts   History  Account│  ← safe-area padded
└───────────────────────────────────┘
```

Paused: the card turns clay-toned ("Alerts paused. Your choices are saved.") with a "Resume" button (RI1).

**Alerts editor (phone).**

```
┌───────────────────────────────────┐
│ ‹  Alerts                         │
├───────────────────────────────────┤
│ Courts                            │
│ ┌───────────────────────────────┐ │
│ │ ☑ Highbury Fields Tennis      │ │  ← whole card is the target
│ │ ☑ Islington Outdoor Tennis    │ │
│ │ ☐ Tufnell Park Tennis         │ │
│ └───────────────────────────────┘ │
│ When                              │
│ ( Same times every day | Per day )│
│ Days  (M)(T)(W)(T)(F)(S)(S)       │
│ From [ 18:00 ▾ ]  To [ 22:00 ▾ ]  │
│ Includes sessions starting up to  │
│ 21:00. Times are UK time.         │
│ Quick picks: [Weekday evenings]   │
│ [Weekend mornings] [Lunchtimes]   │
│ Court-hours ██████████░░  40 / 50 │  ← amber from 45, blocked above 50
├───────────────────────────────────┤
│ Unsaved changes   [Save changes]  │  ← sticky, above the tab bar
└───────────────────────────────────┘
```

"Per day" shows seven rows, each with zero or more From–To ranges and "Add time". Overlapping or touching ranges on a
day are merged as you edit (D8 of the model), and the merge is announced to screen readers. On desktop (≥ 1024 px)
the editor sits left (max 560 px) with a sticky summary on the right: week preview, meter and Save.

**History.** Cards under day headings ("Today", "Yesterday", "Sat 2 Jan"). Each shows send time, slot count, status
and slots by court. Slots dated today or later get "Book on Better ›" (new tab, `rel="noopener noreferrer"`). A
`bounced` item gets a red badge and a top banner ("Alert emails to you@example.com are bouncing"); `failed` shows "Not
delivered". "Load more" fetches the next page (D13).

**Landing (signed out).** Grass-green hero with chalk court lines drawn in CSS, the promise ("Get an email the moment
an Islington court opens up"), a sample alert card built in HTML (not an image), three steps (pick courts, pick
times, book from the email), the courts watched, a short FAQ, "Create free account" and "Sign in". It's prerendered (D35), and its court names come from the content modules, because `GET /courts` needs a
token.

**Auth screens.** One column, max 400 px; full-bleed on phones, centred card on desktop. Sign-up asks for an email
address, a password and an optional first name, which goes into the pool's optional `name` attribute and becomes the
alert email's greeting (RI3). Correct `autocomplete` values (`email`, `current-password`, `new-password`,
`given-name`, `one-time-code`). Codes use one input with
`inputmode="numeric"`, not six boxes, so paste and OS code autofill work (D19).

### Content and tone

- Plain, short, second person. "Alerts on", not "Notifications enabled".
- One term per idea: **alerts**, **courts**, **times**, **court-hours** (courts × hours a week, what the cap counts),
  **paused**.
- Errors say what happened and what to do: "That code has expired. We've sent a new one."
- `en-GB`, Europe/London, 24-hour (`Sat 2 Jan, 14:00`). When the device's time zone isn't Europe/London, the editor
  and history say "Times are UK time".

## Search and discovery

Added after gate 3 at your request ("this app needs to reach people"), then cut down to one public page at your
request ("minimalistic and sleek for now"). Decisions D33 to D42; open questions at the end of this document.

### Why draft 4 wouldn't rank

- **No content in the HTML.** Every URL returned the same app shell, which is empty until JavaScript runs. Google
  renders JavaScript, but later and less reliably than it reads HTML; Bing, DuckDuckGo, AI answer engines and the
  link-preview scrapers of WhatsApp, iMessage and Slack mostly don't run it at all.
- **Soft 404s.** S09's routing function serves `index.html` with status 200 for every path without a dot, so
  `/anything` looks like a real page to a crawler. Search engines treat that as low quality.
- **A public dev site.** `dev.courtping.net` is reachable by anyone and could be indexed as a copy of the real site.

### Keep it to one page (D33)

You want the site minimal for now, so search rests on **one public page, `/`**. A privacy page is deferred
(Q-SEO4, see [Hand-off: privacy notice](#hand-off-privacy-notice)). A single strong page is enough at this size: it can rank for the brand and for the handful of local
searches below, as long as its HTML carries the words people use.

| Intent | Example searches | How `/` answers it |
|---|---|---|
| The problem | "tennis court availability Islington", "tennis court alerts" | The `<h1>` and the opening paragraph |
| A specific court | "Highbury Fields tennis courts", "Tufnell Park tennis booking" | A "Courts we watch" section with one `<h2>`-level entry per court name |
| How booking works | "when do Better tennis courts become available" | A short "How it works" section and three or four FAQ entries on the same page |
| The brand | "CourtPing" | The title, `WebSite` structured data |

- **Sections of `/`:** hero (promise and sign-up), how it works (three steps), courts we watch, a sample alert, a
  short FAQ ("Is it free?", "Does it book for me?" no, "Is it run by Better?" no, "When do new slots appear?"), and
  the footer. Still one screen of scrolling on a phone per section, in keeping with the sleek look.
- **Content lives in a typed module,** `frontend/src/content/landing.ts`, with the court names, the FAQ text and the
  source and date for each fact. A drift test (test-only import from `backend/src/domain/courts/courts.ts`) fails if
  the page lists a court the backend doesn't poll, or misses one it does.
- **Rules:** a `<title>` of at most 60 characters, a meta description of 70 to 155 characters, exactly one `<h1>`,
  headings in order, and the footer line "CourtPing is independent and isn't affiliated with Better, GLL or Islington
  Council." Better is named only to say where courts are booked, with no logo. No prices, because they go stale.
- **Structured data:** `WebSite` and `SoftwareApplication` (free, `SportsApplication`). FAQ markup is left out:
  Google stopped showing FAQ rich results for most sites in 2023, so it would add bytes for nothing.
- **More pages later.** Per-court pages are the obvious next step once more venues exist (D41).

### Rendering: prerender `/` at build time (D35)

- **What:** a build step renders the landing route with React's own static rendering API (`prerender` from
  `react-dom/static`) to `dist/index.html`, with its full head: title,
  description, canonical link, Open Graph tags and JSON-LD. The signed-in app's shell is built to `dist/app.html` and
  carries `<meta name="robots" content="noindex">`.
- **Hydration:** public pages load the same entry script, which calls `hydrateRoot` when the root already holds
  prerendered markup and `createRoot` otherwise. Public pages need neither `config.json` nor Cognito to render. After
  hydration, the app checks for a stored session in an idle callback; when there is one, the header shows "Open
  CourtPing" and `/` goes to `/home`.
- **Head on client navigation:** a small `useDocumentHead` hook updates the title, description and canonical link
  when the router moves between pages. No head-management library.
- **Considered and rejected:** React Router's framework-mode prerendering (moves the whole app onto framework
  conventions for one page); server-side rendering at the edge or in Lambda (costs money for pages that change only
  when we edit them); serving prerendered HTML only to bots (Google calls it a workaround and it risks showing
  crawlers something users don't see).

### Technical SEO (D36 to D38)

- **Canonical URLs (D36):** `https://courtping.net/` for the landing page. For any known path, the routing function
  sends a 301 from a trailing-slash or upper-case variant (`/home/`, `/Home`) to the canonical one; S09 already
  sends `www.` to the apex. Canonical links and
  `og:url` use the prod origin, so dev pages point at prod.
- **What the routing function does (D37),** generated from a route manifest the build writes:
  - `/` → `/index.html` (the prerendered landing page);
  - an app route (`/home`, `/alerts`, `/sign-in` and so on) → `/app.html`;
  - a path with a dot (assets, `robots.txt`, `config.json`) → unchanged;
  - anything else → a **real 404**: a small static "Page not found" response built into the function, linking to `/`.
- **`robots.txt` (D38):** prod allows everything; dev is `Disallow: /`, so the dev site isn't crawled. App routes
  aren't blocked in prod, because a crawler must fetch them to see their `noindex`. No sitemap: with one page worth
  indexing, submitting `https://courtping.net/` once in Search Console does the same job.
- **Speed is a ranking signal:** `/` loads no auth library, query library or `config.json` before first paint,
  preloads the one font file, and has its own budget (below). Its largest element is text, so LCP comes from HTML.
- **Mobile-first indexing:** phones get the same content and structured data as desktops.
- **JSON-LD and the CSP:** structured data goes in `<script type="application/ld+json">`. CSP `script-src` governs
  executable scripts, and a JSON data block isn't executed, so `script-src 'self'` needn't change. Search engines read
  it from the HTML either way. The smoke test's CSP-violation check (Property 8) confirms no browser complains
  **(verify)**.

### Search Console and measurement (D39)

- **Google Search Console** with a Domain property for `courtping.net`. It's free and is the only way to see which
  searches show the site, how often people click, and whether Google has hit problems indexing it.
- **Setting it up:**
  1. You sign in at `search.google.com/search-console` with your Google account and add a **Domain** property for
     `courtping.net`. A Domain property covers the apex, `www.` and `dev.`, over HTTP and HTTPS.
  2. Google shows a TXT value like `google-site-verification=AbC…`. It isn't secret, so it can live in
     `infrastructure/lib/config.ts`.
  3. The value goes in a TXT record on `courtping.net` in the Route 53 zone, created by CDK. Google re-checks it from
     time to time, so it stays for good.
  4. You click Verify. DNS changes in Route 53 usually show within minutes.
  5. After launch, you use URL Inspection on `https://courtping.net/` and choose "Request indexing".
- **The TXT record clash:** S11 plans an SPF record (`v=spf1 -all`) on the same name, `courtping.net`. Route 53
  keeps every TXT value for one name in a single record set, so CDK must create **one** `TxtRecord` holding both
  values. Two separate records for the same name fail to deploy. Whichever spec adds the first TXT value owns that
  record, and the other adds its value to it.
- **Timing:** deferred to S11 (Q-SEO5), which adds the TXT value to the same record as its SPF record before launch.
  Nothing on the site changes, and it costs nothing.
- **Bing Webmaster Tools** (optional) imports the property from Search Console.
- **No analytics stays (D16).** Search Console reports queries, impressions, clicks, positions and real-user Core Web
  Vitals without any script on the site.

### Reaching people beyond search (D40, D41)

A new domain takes months to rank, and for a local app the fastest channel is word of mouth. Two cheap additions:
- **Share button (D40).** Home shows "Know someone who plays? Share CourtPing", using the Web Share API on phones and
  a "Copy link" button elsewhere. No third-party script; the shared link is `https://courtping.net/` and its preview
  card comes from the Open Graph tags.
- **Hand-offs (D41), not built in S10:** more venues (each court is another page people search for; the biggest
  long-term lever, but SPEC.md lists multi-venue as a non-goal); "busiest times" pages built from CourtPing's own
  polling data (unique content that ranks, SPEC.md Phase 3's slot popularity, needing a public read route and a
  review against Better's terms); and offline channels (tennis WhatsApp groups, club and park noticeboards, local
  forums).

## Visual design system (D28)

### Direction

Tennis without the clichés: the colours of the game (grass, chalk lines, the optic-yellow ball, clay, hard court)
used the way a modern product app uses colour. Mostly chalk white and ink, one strong grass green, ball yellow as a
small bright accent, clay and blue only for meaning. Thin 1 px "court lines" as the main decorative device: card
borders, the hero's service-box pattern, the heatmap grid.

### Colour tokens

CSS variables in a Tailwind v4 `@theme` block (`src/styles/tokens.css`). Dark mode ("night session") follows
`prefers-color-scheme` (D15). Ratios were computed for this draft; a unit test recomputes them from `tokens.css`
(Property 7).

| Token | Light | Dark | Use | Contrast |
|---|---|---|---|---|
| `canvas` (chalk) | `#F7F7F2` | `#08110E` | Page background | |
| `surface` | `#FFFFFF` | `#0F1C17` | Cards, sheets | |
| `ink` | `#0C1B16` | `#EAF1EC` | Body text | 17.7 / 15.3 on surface |
| `ink-muted` | `#4B5B55` | `#9DB0A7` | Secondary text | 7.2 / 7.7 on surface |
| `line` | `#E2E4DC` | `#20332B` | Decorative lines, dividers | decorative only |
| `control-border` | `#6B7872` | `#6E847A` | Input and checkbox borders | 4.3 / 4.4 (≥ 3 needed) |
| `grass` (brand) | `#0E5A43` | `#4ADE9B` | Primary buttons, links, active nav, focus ring | 8.2 / 10.2 on surface |
| `on-grass` | `#FFFFFF` | `#06140C` | Text on `grass` | 8.2 / 11.0 |
| `ball` | `#D7F34A` | `#D7F34A` | Fills only: heatmap, meter, "new" dot. **Never text or a lone indicator on white** (1.25:1). | `on-ball` on ball 14.2 |
| `on-ball` | `#0C1B16` | `#0C1B16` | Text on `ball` fills. Not `ink`: dark `ink` on ball is 1.09:1. | 14.2 / 14.2 |
| `clay` | `#B4532A` | `#F08A5D` | Paused state, warnings | 5.0 / 7.1 on surface |
| `court-blue` | `#1F4E99` | `#7AA7F0` | Info messages | 8.1 / 7.2 |
| `danger` | `#B42318` | `#F87171` | Errors, bounced | 6.6 / 6.3 |

### Type, space and shape

- **Font:** Inter Variable, self-hosted (`@fontsource-variable/inter`, Latin subset), `font-display: swap`, with a
  metric-matched fallback. Counts and times use `tabular-nums`, scoreboard style, in a heavier weight.
- **Scale:** 12, 14, 16 (body), 18, 20, 24, 30, 40 (landing hero) px. Inputs at least 16 px so iOS doesn't zoom.
- **Spacing:** 4 px grid. Page padding 16 / 24 / 32 px (phone / tablet / desktop). Content max width 960 px.
- **Radius:** 10 px controls, 16 px cards, full for chips and switches.
- **Elevation:** lines first; one soft shadow for floating layers.
- **Motion:** 150–200 ms ease-out on state changes; the switch thumb has a small "ball bounce" ease. All off under
  `prefers-reduced-motion: reduce`.
- **Icons:** Lucide, imported one by one; always with text or an accessible label. A custom ball-and-ping logo mark
  in SVG.

### Component inventory (`src/ui/`)

Built on React Aria Components (D5b) and styled with Tailwind. Each has a component test with an axe check.

| Component | Notes |
|---|---|
| `Button`, `LinkButton` | primary, secondary, ghost, danger; `isPending` with spinner and `aria-busy` |
| `TextField`, `PasswordField`, `CodeField` | label, description and error wired with `aria-describedby`; show/hide password; rule checklist |
| `Switch` | the pause control; 44 px target |
| `CheckboxCard` | court picker; whole card clickable |
| `DayToggleGroup` | seven chips, Monday first, full day names for screen readers |
| `TimeSelect` | 00:00–23:00 starts, 01:00–24:00 ends ("Midnight"); opens as a tray on touch |
| `SegmentedControl` | same times / per day |
| `Meter` | court-hours with a text value |
| `WeekHeatmap` | read-only `<table>` with row and column headers |
| `Card`, `Badge`, `Alert`, `EmptyState`, `Skeleton` | |
| `Toast` region | polite for "Saved", assertive for errors |
| `ConfirmDialog` | discard changes, pause from a link, sign out everywhere |
| `AppShell`, `TabBar`, `SideNav`, `SkipLink` | layout and navigation |

## Responsive and mobile behaviour

- Mobile-first; breakpoints at 640, 768 and 1024 px; tested from 320 px to 1440 px wide.
- `viewport-fit=cover` with `env(safe-area-inset-*)` padding on the tab bar and save bar; `dvh` units, so browser
  toolbars don't hide the save bar.
- No hover-only affordances; React Aria's press events treat touch, mouse and keyboard alike.
- `theme-color` for light and dark, `apple-touch-icon`, and `manifest.webmanifest` (`display: standalone`).
- Zoom never disabled. Layouts hold at 200 % zoom and reflow at 320 CSS px.

## Accessibility

Target **WCAG 2.2 AA**:
- Everything works by keyboard; a 2 px `grass` focus ring with offset (ball yellow fails 3:1 on white); a skip link.
- On route change, focus moves to the `<h1>` and `document.title` updates ("Alerts · CourtPing").
- Every field is labelled; errors are linked to their field and summarised on submit, with focus on the summary.
- Status never relies on colour alone.
- Live regions announce saves, merges and errors.
- Targets at least 24 × 24 px everywhere (2.5.8), 44 × 44 px for primary touch controls.
- axe runs in every component test and on every page of the smoke test; a manual VoiceOver (iOS) and TalkBack
  (Android) pass is part of the dev evidence.

## Architecture

### Stack

| Concern | Choice | Why |
|---|---|---|
| Build | Vite 8 | The plan names Vite; dev CORS allows its port. |
| UI | React 19, TypeScript strict | The plan names React. |
| Components | React Aria Components 1.23 | Accessible, strong touch support, and only two fixed injected `<style>` blocks, which the CSP allows by hash, so a strict CSP works (D5b, D43). |
| Styling | Tailwind CSS 4 (`@tailwindcss/vite`) | Tokens in CSS, static output, no runtime CSS-in-JS. |
| Routing | React Router 8 (data router) | `useBlocker` for unsaved changes; lazy routes. |
| Server state | TanStack Query 5 | Caching, retries, optimistic pause, `useInfiniteQuery` for `nextCursor`. |
| Auth | `amazon-cognito-identity-js` 10.1, the only auth package (D29) | AWS-managed, no Amplify, no AWS SDK, 27 KB, rotation, cross-tab sync (D4). |
| Validation | Zod 4 via `@tennis/api-contracts`; `zod` 4.6.7 also declared by the frontend for the Runtime_Config schema (your decision, task 7.2), at the version api-contracts pins, so one copy is installed. The Spa runs Zod `jitless` (`src/config/zodConfig.ts`, D43) | Same schemas as the backend. |
| Tests | Jest 30 + jsdom, Testing Library, user-event, jest-dom, axe-core, fast-check; Playwright for the dev smoke test | D6 |

No global state library and no date library (`Intl.DateTimeFormat` with `timeZone: "Europe/London"`).

### Folder layout

```
frontend/
├── package.json              # exact pins; scripts: dev, build, preview, config:dev, test:e2e:dev
├── tsconfig.json             # extends ../tsconfig.base.json; Bundler resolution, DOM libs, react-jsx
├── vite.config.ts            # react, tailwind, CSP plugin (build only), size check
├── playwright.config.ts      # projects: iPhone 15 (WebKit), Pixel 8 (Chromium), Desktop Chrome
├── index.html                # S09's CSP placeholder (added at build), theme-color, manifest, Open Graph tags
├── public/assets/            # versioned static files: favicon, touch icon, manifest and its icons, og image (D23)
├── src/
│   ├── main.tsx              # boot: load config → create auth and API clients → render
│   ├── app/                  # App, router, providers, layouts, route guards, error boundary, NotFound
│   ├── config/               # runtimeConfig.ts: fetch and Zod-parse /config.json
│   ├── lib/
│   │   ├── auth/             # AuthService port, CognitoAuthService adapter, AuthProvider, useAuth
│   │   ├── api/              # Api port, HttpApi adapter (injected fetch), errors, retryPolicy, queryClient, ApiContext, queries.ts (keys and hooks)
│   │   └── format/           # London date and time formatting
│   ├── features/
│   │   ├── auth/             # SignIn, SignUp, Confirm, ForgotPassword, ResetPassword
│   │   ├── home/
│   │   ├── alerts/
│   │   │   ├── model/        # pure: editor state, reducer, normalise, times, court-hours, validate, toBody, fromResponse, presets
│   │   │   └── components/
│   │   ├── setup/
│   │   ├── history/
│   │   ├── account/
│   │   └── landing/
│   ├── ui/                   # design-system components (no app imports)
│   └── styles/               # tokens.css, base.css
├── test/                     # Jest: unit, component, property; fakes/ (FakeAuthService, FakeApi), fixtures; stubs for CSS and assets
└── e2e/                      # Playwright smoke against a deployed stage
```

### Layer rules

A frontend rule set in `.dependency-cruiser.cjs`, run by the existing `layer-rules` step (which gains
`frontend/src` as a second path):
- `src/ui/` imports nothing else from `src/`.
- `features/*/model/` is pure: no React, no `lib/`, no `fetch`; it may import `@tennis/api-contracts`.
- A feature doesn't import another feature; `app/` composes them.
- Only `lib/auth/` imports `amazon-cognito-identity-js`, and `lib/auth/` imports no other package except React
  (D29). Only `lib/api/` and `config/` use `fetch`.
- Nothing under `frontend/src/` imports `backend/`, `infrastructure/` or `node:` modules. Tests may import
  `backend/src/domain` (Property 3).

### Boot sequence

```mermaid
sequenceDiagram
    participant B as Browser
    participant CF as CloudFront
    participant C as Cognito
    participant API as HTTP API
    B->>CF: GET / (index.html, no-cache)
    B->>CF: GET /assets/*.js, *.css (immutable)
    B->>CF: GET /config.json (no-store)
    Note over B: RuntimeConfig.parse. On failure, show "CourtPing is unavailable"
    Note over B: new CognitoAuth({ userPoolId, clientId }), new HttpApi({ apiUrl, fetch, tokens: auth, onSessionEnded })
    B->>B: auth.fetchAuthSession()
    alt stored session, ID token near expiry
        B->>C: GetTokensFromRefreshToken (rotates the refresh token)
    end
    alt signed in
        par
            B->>API: GET /me/preferences (Bearer ID token)
        and
            B->>API: GET /courts (cached for an hour)
        end
        API-->>B: preferences 200 → Home, or 404 → /setup
    else signed out
        Note over B: Landing, or /sign-in?next=
    end
```

The app shell's skeleton renders while this runs: no blank screen, no layout shift.

### Auth

- **`AuthService` port** (`lib/auth/AuthService.ts`): `signUp`, `confirmSignUp` (with auto sign-in), `resendCode`,
  `signIn`, `confirmSignIn`, `resetPassword`, `confirmResetPassword`, `updatePassword`, `signOut({ global })`,
  `getIdToken({ forceRefresh })`, `currentUser()`, `onChange`. `CognitoAuthService` is the only adapter; tests use `FakeAuthService`. The library's
  types never reach the UI, so swapping it (for example back to `aws-amplify/auth`, which has the same method names)
  touches one file.
- **One `CognitoAuth` instance** at module level, as the library recommends.
- **Sign-in steps handled:** `DONE`; `CONFIRM_SIGN_UP` (resend a code, go to `/confirm`); `RESET_PASSWORD`;
  `CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED` (admin-created users, such as the e2e user). Any other step, including
  `CONFIRM_SIGN_IN_WITH_TOTP_CODE`, shows "This sign-in method isn't supported. Contact help@courtping.net." and
  abandons the attempt, so no half-signed-in state is left behind (D21).
- **Tokens:** `Authorization: Bearer <ID token>`. On a 401 from the API, force one refresh and retry once; a second
  401, or a session the library reports as ended, signs the user out with "Your session has ended. Please sign in
  again."
- **Sign-out** clears the TanStack Query cache. The library tells other tabs; each tab's `AuthProvider` reacts to
  `signedOut` and does the same.
- **Errors** map Cognito names to fixed copy. Raw Cognito messages are never shown. Every port method rejects only
  with an `AuthError` (`code`, and the fixed `message`), whichever method failed (task 8.1, your decision):

  | Library error `name` | `AuthError.code` | Message |
  |---|---|---|
  | `NotAuthorizedException`, `UserNotFoundException` | `incorrectCredentials` | "Email or password is incorrect" |
  | `UsernameExistsException` | `accountExists` | "An account with this email may already exist. Try signing in." |
  | `InvalidPasswordException` | `invalidPassword` | "That password doesn't meet the rules: at least 12 characters, with an uppercase letter, a lowercase letter, a digit and a symbol." |
  | `CodeMismatchException` | `codeMismatch` | "That code isn't right. Check the email and try again." |
  | `ExpiredCodeException` | `codeExpired` | "That code has expired. Send a new code and try again." |
  | `LimitExceededException`, `TooManyRequestsException`, `TooManyFailedAttemptsException` | `limitExceeded` | "Too many attempts. Wait a few minutes and try again." |
  | `NetworkError`, `RequestTimeoutError` | `network` | "The request didn't reach CourtPing. Check your connection and try again." |
  | anything else | `unknown` | "Something went wrong. Please try again." |

- **Abandoning an unsupported step (task 8.1, your decision).** The library stores no tokens until a challenge is
  answered, and keeps the pending challenge in `sessionStorage` (`CognitoSignInState.<clientId>`, 3 minutes) with no
  public call to drop it. So the adapter makes no further library call for that attempt (no `confirmSignIn`, no
  `signOut`, which would also sign out other tabs), and the port's `confirmSignIn` reaches the library only to answer
  a pending `newPasswordRequired`. The next `signIn` clears the leftover.

### TOTP left switched on in the pool (D21)

The pool still allows optional TOTP (`Mfa.OPTIONAL`, authenticator apps only). With no enrolment screens, no user
can turn it on through CourtPing. A technical user could still turn it on by calling Cognito directly with their own
access token, and would then hit the unsupported step above. The fix is one runbook command:
`aws-vault exec tennis -- aws cognito-idp admin-set-user-mfa-preference --user-pool-id … --username … --software-token-mfa-settings Enabled=false,PreferredMfa=false`.
Setting the pool's MFA to off would close the gap, but it's a Cognito change this spec doesn't need, and leaving it on
keeps a later two-step spec free of infrastructure work.

### Courts route (D7, D8)

```ts
// packages/api-contracts/src/courts.ts
export const CourtView = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(100),
  // The Better page for one date: replace {date} with YYYY-MM-DD.
  bookingUrlTemplate: z.string().max(512).startsWith("https://").includes("{date}"),
}).strict();
export const CourtsResponse = z.object({
  courts: z.array(CourtView).min(1).max(50),
  limits: z.object({ maxCourts: z.number().int().min(1), maxSubscriptionRows: z.number().int().min(1) }).strict(),
}).strict();
// routes.ts gains  courts: "/courts"
```

- **Authenticated**, like the other routes (the default authorizer). The landing page doesn't need it, every route
  stays behind the authorizer (cdk-nag APIG4 still complies), and the throttle and access logs apply unchanged.
- **Not under `/me`,** because it isn't the caller's data. The handler still runs `identityFrom` so an access token
  gets the same 401 as elsewhere.
- **Backend:** `ListCourts` use case returns the catalogue's courts and the policy's limits. The entrypoint maps each
  court to `CourtView`, with `bookingUrlTemplate` from a new `bookingUrlTemplate(venue)` beside `bookingUrl` in
  `BetterProvider.ts`, passed in by the composition builder. Response header `Cache-Control: private, max-age=3600`.
- **Infrastructure:** `PreferencesApi` gains a `ListCourts` `TennisFunction` (10 s timeout, no environment beyond the
  defaults, **no table grant**) and the route `GET /courts` with one route-scoped invoke permission, following S07
  R4.8. The construct keeps its ID, so no existing logical ID changes.
- **Effect on the SPA:** court names, booking links and both caps come from the API; nothing is copied.

### API client and data fetching

- `HttpApi` takes `apiUrl`, a `fetch` function and a token source, builds URLs from `ROUTES`, and parses every 2xx
  body with its contract schema. A body that fails its schema is an error, not data. Non-2xx bodies become
  `ApiError { status, message, details }` via `ErrorResponse` (API Gateway's own 401 and 429 bodies fit it).
  Component tests use `FakeApi`; `HttpApi` has its own tests with a recording `fetch`, the same pattern as
  `BetterApiClient`. No request-mocking library is needed.
- **Names (tasks 7.3 and 7.4).** All in `src/lib/api/`: `Api.ts` (the port), `HttpApi.ts`, `errors.ts`,
  `retryPolicy.ts`, `queryClient.ts` (`createQueryClient()`, the retry policy as defaults, focus refetch off except
  for notifications), `ApiContext.tsx` (`ApiProvider` and `useApi()`) and `queries.ts`. The constructor takes one
  options object, `new HttpApi({ apiUrl, fetch, tokens, onSessionEnded })`: `tokens` is a `TokenSource`
  (`getIdToken({ forceRefresh })`, `null` with no session) and `onSessionEnded` is called once when there is no
  token or the repeat after a forced refresh is also a 401 (R11.6). Besides `ApiError`, `errors.ts` has
  `ContractError` (a 2xx body or an outgoing `PUT` body that fails its schema) and `NetworkError` (`fetch` rejected or
  the body couldn't be read, with the `cause`). Neither is an `ApiError`, and the retry policy retries only
  `NetworkError` and `ApiError` 429 and 5xx. `FakeApi` lives in `frontend/test/fakes/`.

| Query / mutation | Key | Behaviour |
|---|---|---|
| courts | `["courts"]` | `staleTime` 1 h. |
| preferences | `["preferences"]` | `staleTime` 60 s. 404 resolves to `null` (first run). |
| notifications | `["notifications"]` | `useInfiniteQuery` with `nextCursor`; `staleTime` 30 s; refetch on focus. |
| save preferences | `PUT` | Writes the response into `["preferences"]`; Save shows pending. |
| pause / resume | `PUT` with `active` flipped | Optimistic; rolls back with a toast on failure. |

Retries: none for 400, 401 (handled by the refresh), 403 or 404; up to 2 for 429, 5xx and network errors, with 1 s
and 3 s backoff plus jitter. A signed-in page load makes at most 3 API requests (courts usually cached), inside the
stage's burst of 10.

### Alerts editor model

Pure functions under `features/alerts/model/`, where most tests live.

```ts
type Day = 0 | 1 | 2 | 3 | 4 | 5 | 6;                 // API numbering: 0 = Sunday
interface HourRange { start: number; end: number }    // 0 ≤ start < end ≤ 24, end exclusive
interface EditorState {
  courts: ReadonlySet<string>;                         // IDs from GET /courts
  mode: "same" | "perDay";
  same: { days: ReadonlySet<Day>; range: HourRange };
  perDay: Readonly<Record<Day, readonly HourRange[]>>; // normalised
  active: boolean;
}
```

- `fromResponse` picks `same` mode when every listed day has one identical range, otherwise `perDay`, so any valid
  stored set (including CLI-saved ones) can be shown.
- `normalise` sorts and merges overlapping **and touching** ranges (10–12 + 12–14 → 10–14). The backend sees the
  same hours either way.
- The state keeps both modes' times so a mode switch loses nothing, but `courtHours`, `validate` and `toBody` read
  only the current mode's (one shared helper, `times.ts`). `fromResponse` fills the hidden mode from the same days:
  in `same` mode the `perDay` rows hold the range on each listed day; in `perDay` mode the day toggles are the days
  with times and the range is 18–22.
- `courtHours` = courts × distinct (day, hour) pairs, the count `Preferences.create` checks. It ignores `active`,
  because the API checks the cap for a paused save too.
- `validate(state, courts, limits)` takes the `GET /courts` list and limits and returns every `Problem`, in this
  order:

  | Code | Fields | When |
  |---|---|---|
  | `noCourts` | | no court selected |
  | `unknownCourt` | `courtId` | one per selected court not in `courts` |
  | `tooManyCourts` | `count`, `max` | more than `maxCourts` courts |
  | `noTimes` | | the current mode has no range |
  | `tooManyCourtHours` | `courtHours`, `max` | court-hours above `maxSubscriptionRows` |

  `tooManyCourtHours` is reported alongside other problems, where the domain counts rows only once all else is
  valid; the verdict (no problem or some) is the same (Property 3). Save is disabled while any problem exists.
- `toBody` emits `PreferencesBody` with windows sorted by day then start.
- Presets replace the times, not the courts: "Weekday evenings" (Mon–Fri 18–22, 20 hours), "Weekend mornings"
  (Sat–Sun 08–12, 8 hours), "Lunchtimes" (Mon–Fri 12–14, 10 hours). With 3 courts, weekday evenings is 60 court-hours,
  so the meter shows it over the cap and suggests picking 2 courts.

### Error handling

| Situation | What the user sees |
|---|---|
| `config.json` missing or invalid | Full page "CourtPing is unavailable right now" with Retry |
| `GET /me/preferences` 404 | `/setup` (not an error) |
| `GET /courts` fails | Editor and setup show an inline error with Retry; Home still renders without court names |
| `PUT` 400 | Alert above the save bar listing `details`; edits kept. Signals drift, since the client validates first. |
| 401 after one refresh | Signed out, message on `/sign-in` |
| 403 email not verified | "Please confirm your email address" with resend |
| 429 after retries | Toast "CourtPing is busy. Try again in a moment." |
| 5xx or network after retries | Inline error with Retry for reads; toast with Retry for saves |
| Response fails its schema | As 5xx; console detail in dev builds only |
| Render error | Route error boundary with Reload; shell and nav stay usable |
| Cognito errors | Fixed copy (see Auth) |

## Security

- **CSP:** S09's policy (D24), with no `unsafe-inline` or `unsafe-eval`. The Spa's build adds the CSP `<meta>` with
  S09's placeholder to production builds only, because Vite's dev server injects inline styles, and S09 fills it in
  at deploy time. `frame-ancestors` can't be
  set in a meta tag; S09's `X-Frame-Options` covers clickjacking. The smoke test fails on any
  `securitypolicyviolation` (Property 8).
- **No inline scripts or styles** in `index.html`; dark mode needs no pre-paint script (D15). At run time the only
  inline styles are React Aria's two fixed `<style>` blocks, allowed by hash in `style-src`, and Zod runs `jitless`
  so nothing needs eval (D43, found in task 20.4).
- **Tokens in `localStorage`** (D11, your answer to Q9). Mitigated by the strict CSP, no third-party scripts, no
  `dangerouslySetInnerHTML` (lint rule), exact pins and `npm audit` in `verify`.
- **Open redirects:** `next` and the email deep links accept only same-origin relative paths (D12).
- **External links** use `rel="noopener noreferrer"`; booking links come only from `bookingUrlTemplate`, and the SPA
  checks the result starts with `https://bookings.better.org.uk/` before rendering it.
- **Auth supply chain (D29).** The auth code depends on one package, `amazon-cognito-identity-js`, published by AWS
  with build provenance. Three checks keep it that way:
  1. **Dependency allowlist test** (`scripts/test/workspace.test.ts`): `frontend/package.json` declares exactly the
     approved runtime dependencies, and the auth package's production tree (`npm ls --all --omit=dev`) contains only
     `amazon-cognito-identity-js`, `@aws-crypto/*`, `@aws-sdk/*`, `aws-jwt-verify`, `@smithy/*`, plus the
     approved exceptions (`tslib`, and the installed-but-not-shipped `buffer`, `base64-js`, `ieee754`). A new package
     in that tree fails `verify` until someone reviews it.
  2. **Shipped-code check** in `frontend-build`: a Vite plugin lists every `node_modules` package bundled into a module
     reachable from `lib/auth/`, and fails the build unless each is `amazon-cognito-identity-js`, `@aws-crypto/*`,
     `@aws-sdk/*`, `@smithy/*` or `tslib`. React imported directly by a `lib/auth/` module (R6.1) is the one
     exception; React reached any other way fails (your decision in task 16.4).
  3. **Signatures:** `frontend-build` also runs `npm audit signatures`, so a tampered or unsigned registry package
     fails the build.
- **No secrets** on the client; `config.json` holds public IDs only.
- **Console:** production builds drop `console.log` and `console.debug`; nothing logs tokens, emails or bodies.

## Performance budgets

A size check after `vite build` fails `verify` when a budget is exceeded; Lighthouse runs in the dev evidence.

| Budget | Limit |
|---|---|
| JS for the signed-in Home route, gzip | ≤ 210 KB (React, router, Query, Zod, auth library; was 200 KB, revised once at task 16.4, below) |
| JS loaded before first paint on a public page, gzip | ≤ 130 KB (React and the router; auth and the rest load later or never; was 90 KB, revised once at task 16.4, below) |
| Lighthouse mobile, public pages (dev site) | Performance ≥ 95, Accessibility 100, Best Practices 100, SEO 100 |
| CSS, gzip | ≤ 30 KB |
| Fonts on first view | 1 file (Inter Variable, Latin) |
| Lighthouse mobile, signed-in screens (dev site) | Performance ≥ 90, Accessibility 100, Best Practices 100 |
| Core Web Vitals (lab, mid-range phone) | LCP < 2.5 s, CLS < 0.1, INP < 200 ms |

Auth screens, setup, alerts, history and account are lazy routes. The size check counts gzip bytes at zlib's default
level, 1 KB = 1,000 bytes (`frontend/scripts/checks/sizeBudget.ts`).

**The one budget revision (your decision at task 16.4).** The JS budgets went from 200 KB (Home) and 90 KB (landing)
to 210 KB and 130 KB; CSS stays at 30 KB. React 19 with react-dom and scheduler (about 67 KB gzipped) and
react-router's data router (about 31 KB) cost about 99 KB to hydrate before any app code, so 90 KB for "React and the
router" can't be met with these versions. The landing page is prerendered (D35) and its JS is deferred, so the HTML
gives first paint without JS. Measured on 2026-12-29: landing 123.61 KB, Home 200.38 KB, CSS 6.68 KB. Cheap
reductions tried made no useful difference: one TanStack chunk (Home 201.62, landing 125.88), inlining chunks of 2 to
8 KB (Home 212 to 214), Oxc top-level mangling and an `es2022`/`esnext` target (no change), and dropping the
modulepreload polyfill (−0.18 KB). The design allows no further revision; a later increase needs a new decision.

## Tooling and `verify`

- **Workspace:** `frontend` added to the root `workspaces`; every dependency pinned exactly.
- **TypeScript:** `frontend/tsconfig.json` extends the base with `module: "ESNext"`, `moduleResolution: "Bundler"`,
  `lib: ["ES2022", "DOM", "DOM.Iterable"]`, `jsx: "react-jsx"`, `types: ["vite/client", "jest"]`. The root `build`
  script gains `tsc --noEmit -p frontend`. The app avoids `import.meta.env` (runtime config comes from
  `config.json`), so ts-jest's CommonJS output never meets it.
- **Jest (D6):** a third project, `frontend`, in the root `jest.config.mjs`: `testEnvironment: "jsdom"`,
  `testMatch: frontend/test/**/*.test.{ts,tsx}`, ts-jest with `frontend/tsconfig.json`, CSS and asset imports mapped
  to stubs, `@testing-library/jest-dom` in `setupFilesAfterEnv`, and `transformIgnorePatterns` widened from
  `fast-check` to `fast-check|react-router|amazon-cognito-identity-js` (transpile-only, as for fast-check). Coverage
  collection gains `frontend/src/features/*/model/**`, `frontend/src/lib/**` with the backend domain's thresholds
  (100 % lines, functions, statements; 95 % branches). A fourth project, `frontend-build`, has the same settings but
  matches only `frontend/test/build/**`, which the `frontend` project ignores. Those tests read `frontend/dist`, so
  the `frontend-build` verify step runs them right after the build (your decision in task 15.1).
- **ESLint:** `frontend/**/*.{ts,tsx}` in the TypeScript files, plus `eslint-plugin-react-hooks`, and a
  `no-restricted-syntax` rule rejecting `dangerouslySetInnerHTML`. No `eslint-plugin-jsx-a11y` (RI4): 6.10.2's peer
  range stops at ESLint 9 and the repository runs ESLint 10.17.0, and `--legacy-peer-deps` would hide real conflicts
  for every later install. axe-core in every component test (R23.2) and in the Smoke_Suite covers the same ground at
  run time. Revisit when the plugin supports ESLint 10.
- **`verify`: 8 steps → 9.**

| Step | Change |
|---|---|
| `layer-rules` | `depcruise backend/src frontend/src --config .dependency-cruiser.cjs` |
| `unit` | `jest --selectProjects unit frontend --coverage` |
| `frontend-build` (new) | `npm run build -w frontend`: `npm audit signatures`, the Vite build with the auth shipped-code check, then the size check. Then `jest --selectProjects frontend-build`, the build-output tests under `frontend/test/build/` (your decision in task 15.1). Placed before `infrastructure-tests` and `synth`, because the real app packages `frontend/dist`. |
| `audit` | `npx tsx scripts/audit.ts`, which runs `npm audit --audit-level=high --json` and allows only the reviewed exceptions in that file (see [Audit exception](#audit-exception)). |

- **Scripts in `frontend/`:** `dev` (Vite, port 5173), `config:dev` (downloads the dev site's `/config.json` to
  `public/config.json`, gitignored; no AWS credentials needed, D18), `build`, `preview`, `test:e2e:dev`. The dev
  site URL is the `config.devSite` constant in `frontend/package.json` (`https://dev.courtping.net`, the same host
  as dev's `siteDomain` in `infrastructure/lib/config.ts`); npm passes it to the script as
  `$npm_package_config_devSite`.
- `scripts/synth.ts` fails with "Run npm run build -w frontend first" when `frontend/dist/index.html` is missing.

### Audit exception

Decided 2026-12-29 (your decision in task 4.5). `npm audit --audit-level=high` reports `parse5` 7.3.0
(GHSA-wp8c-jm64-5g84, high, denial of service). It reaches the repository only through `jsdom` 26.1.0, which the
pinned `jest-environment-jsdom` 30.5.2 depends on for the Frontend_Project, so it's test-only: no Lambda bundle and
nothing in `frontend/dist` contains it. No `jest-environment-jsdom` release for Jest 30.5.2 uses a fixed `jsdom`.

- The `audit` step runs `scripts/audit.ts`. It keeps `--audit-level=high`, reads the JSON report, and fails on every
  high or critical advisory except one listed in `AUDIT_EXCEPTIONS`. Each entry names the advisory ID **and** the
  package, so the same ID on another package still fails. The list holds only GHSA-wp8c-jm64-5g84 on `parse5`.
- It also fails when the report can't be read (npm error, no JSON) or npm exits non-zero with no high finding.
- When an excepted advisory stops appearing, the step prints a note to remove the exception.
- Revisit when `jest-environment-jsdom` updates: upgrade it, and remove the exception once the advisory is gone.

## Hosting contract with S09 (D22 to D26)

Revised after gate 2, once S09's design existed (`.kiro/specs/09-web-hosting/design.md`, D12 and its `WebHosting`
and `webContent.ts` sections). S09 owns hosting; S10 fits its build to S09's contract. Search (D42) needs four
changes to S09's routing and deployments; where they're made is Q-SEO2.

| # | Decision | Why |
|---|---|---|
| D22 | S09's `WebHosting` takes `siteDirectory`; S09's `AppStack` passes `infrastructure/site/` (the placeholder). S10 changes `AppStack` to pass `frontend/dist`, and moves S09's placeholder to `infrastructure/test/fixtures/site/` for the `WebHosting` construct tests. | Construct tests stay independent of a frontend build; only the app-level tests and synth need `frontend/dist`, which `verify` builds first. |
| D23 | S09 deploys only `<siteDirectory>/assets/` (immutable, one year) and `index.html` plus `config.json` (`no-cache`). So **everything the Spa ships, apart from `index.html`, lives under `assets/`.** Vite's hashed output is there already. The few hand-made static files (favicon, touch icon, manifest, manifest icons, link-preview image) go in `frontend/public/assets/` with a version in their names (`icon-192.v1.png`), because they're cached as immutable; a test checks every file there has one. There is no `robots.txt`, since S09 doesn't deploy root files; without one, crawlers may index everything, which is what the site wants. | Fits S09's two deployments without changing them. |
| D24 | **S09 builds the CSP** (`contentSecurityPolicy`, S09 D12): `default-src 'self'; script-src 'self'; style-src 'self' <two React Aria hashes, D43>; img-src 'self' data:; font-src 'self'; connect-src 'self' <apiOrigin> https://cognito-idp.<region>.amazonaws.com; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests`. The Spa's built `index.html` holds S09's `{{CONTENT_SECURITY_POLICY}}` placeholder exactly once, as the `content` of the CSP `<meta>` placed straight after `<meta charset>`, and S09's `renderIndexHtml` fills it in at deploy time. The Spa needs no wider policy: fonts, images and the manifest are same-origin. | One owner for the policy, an exact API origin per stage, and a stage-agnostic build. Replaces draft 4's `__API_ORIGIN__` marker. |
| D25 | Client routes never contain a dot. | S09's routing function serves `index.html` only for paths whose last segment has no `.`. |
| D26 | S10 doesn't change `siteOrigins`. | S09 already adds `https://dev.courtping.net` next to `http://localhost:5173`, and `https://courtping.net` in prod. |
| D32 | `og:url` and `og:image` use the prod origin, `https://courtping.net`, written into `index.html` at build time. | Link-preview scrapers need absolute URLs, S09's render step fills in only the CSP, and previews matter only for the public site. Dev's previews point at prod's image, which exists once S11 launches. |
| D42 | **Search needs four changes to S09's hosting** (Q-SEO2): (1) the routing function takes the route manifest and behaves as D37 (public pages, `/app.html`, canonical 301s, real 404s), instead of sending every extensionless path to `/index.html`; (2) the entry deployment renders and deploys **every** `.html` file in `siteDirectory` (`index.html` and `app.html`, each holding the CSP placeholder), not only `index.html`; (3) it also deploys a per-stage `robots.txt` (D38), all `no-cache`; (4) it invalidates exactly those paths. The CSP, caching of `assets/`, `config.json`, certificates, WAF and DNS don't change. | Without (1) every public page would be served the app shell and unknown paths would stay soft 404s; without (2) and (3) the pages and files wouldn't reach the bucket. |
| D43 | **React Aria's two `<style>` blocks are allowed by hash, and Zod runs jitless** (your decision in task 20.4, RI7). React Aria 3.54 (under React Aria Components 1.23) prepends two fixed `<style>` elements to `<head>`: usePress's `@layer { [data-react-aria-pressable] { touch-action: pan-x pan-y pinch-zoom; } }` on the first pressable, and usePreventScroll's `@layer { * { overscroll-behavior: contain; } }` while a modal is open on iOS (both `.trim()`ed). S09's `contentSecurityPolicy` adds their SHA-256 hashes to `style-src`: `style-src 'self' 'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=' 'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg='`. There is no `style-src-elem`, so `style-src` covers `<style>` elements, and without `'unsafe-hashes'` the hashes allow no `style` attribute. `infrastructure/test/cspStyleHashes.test.ts` recomputes both from the installed react-aria's ESM build and fails if another react-aria module creates a `<style>` (R24.7). Zod 4 probes `Function("")` when it builds an object schema unless `jitless` is set; `src/config/zodConfig.ts` sets `z.config({ jitless: true })`, and `config/runtimeConfig.ts` and `lib/api/HttpApi.ts`, the only modules that import zod or the schemas as values, import it first (R24.8, `test/config/zodConfig.test.ts`). | A static CloudFront site serves one fixed policy, so a nonce can't work, and `'unsafe-inline'` or `'unsafe-eval'` would undo the strict CSP. The jsdom tests can't catch either: usePress skips its block under `NODE_ENV=test`, usePreventScroll's runs only on iOS, and jsdom has no CSP. Zod's JIT only speeds up large object parses, which the Spa doesn't do. |

Considered and rejected: putting the API behind CloudFront at `/api/*` (same origin, no CORS, `connect-src 'self'`).
It's attractive, but it re-opens S07's CORS design and S09's "Must not change", and needs a URL-rewrite function and
an origin request policy that forwards `Authorization`. Worth a later spec if preflight latency shows up.

## Testing strategy

| Level | Tool | What | In `verify` |
|---|---|---|---|
| Unit | Jest (`frontend`) | `features/alerts/model`, `lib/format`, `runtimeConfig`, `HttpApi` (recording `fetch`), retry policy, redirect checks, booking-link check | yes |
| Property | Jest + fast-check | Properties 1 to 7 | yes |
| Component | Jest + jsdom + Testing Library + user-event + jest-dom + axe-core | Every page in loading, empty, error and success states; keyboard paths; auth flows against `FakeAuthService`, including the unsupported-step message for a TOTP challenge; unsaved-changes guard; optimistic pause rollback | yes |
| Backend unit | Jest (`unit`) | `ListCourts`, the list-courts handler (401 for an access token, 200 body passes `CourtsResponse`), `bookingUrlTemplate` (Property 9), contracts export set | yes |
| Infrastructure | Jest (`infrastructure`) | The `ListCourts` function, route, route-scoped permission, no table statement; `AppStack` passes `frontend/dist`, and S09's `renderIndexHtml` accepts the Spa's built `index.html` (D22, D24) | yes |
| E2E smoke | Playwright, user-run against dev | Sign in, setup, reload shows saved values, pause and resume, history, sign out; axe on every page; no CSP violations; iPhone, Pixel and desktop | no (needs AWS and a deployed stage) |

Tests use real React Aria, real TanStack Query and real routing; only the API and Cognito sit behind fakes, so the
tests exercise what ships.

**Playwright and Jest.** You chose Jest; Playwright Test is kept only for the browser smoke test, because Jest can't
drive real mobile WebKit and Chromium. It never runs in `verify` (your answer to Q-S1).

## Correctness properties

### Property 1: Normalising time ranges keeps coverage and leaves no overlap
For any valid ranges on one day, `normalise` returns sorted ranges with no overlap or touching, covering exactly the
same hours, and is idempotent.

### Property 2: The editor round-trips any valid stored preferences
For any `PreferencesResponse` the domain could have saved, `toBody(fromResponse(r))` has the same courts, the same
(day, hour) pairs and the same `active`. Covers Sunday = 0 and Monday-first display.

### Property 3: The client's verdict agrees with the domain
For any editor state, `validate` reports no problem exactly when `Preferences.create` (imported from
`backend/src/domain` in the test, with the catalogue and limits `GET /courts` returns) succeeds, and `courtHours`
equals the domain's row count.

### Property 4: London formatting doesn't depend on the device's time zone
For any instant, formatted dates and times are the same under `UTC`, `America/Los_Angeles` and `Pacific/Auckland`,
across the March and October clock changes.

### Property 5: The retry policy never retries a client error
A retry happens only for 429, 5xx and network failures, never more than twice.

### Property 6: Redirect targets stay inside the app
For any string, the redirect target is that string when it is a same-origin relative path, otherwise `/home`. A
same-origin relative path starts with exactly one `/`, whose next character isn't `/` or `\`, and holds no control
character (U+0000 to U+001F or U+007F): the URL parser strips tab, LF and CR, so `/<tab>/evil.com` would resolve to
`https://evil.com/`, and React Router falls back to `location.assign` when `pushState` rejects a cross-origin URL
(task 8.3).

### Property 7: Every token pair meets its contrast ratio
Each pair listed in `tokens.css` reaches 4.5:1 for text and 3:1 for large text and UI boundaries, light and dark.

### Property 8 (e2e): No page breaks the CSP
No `securitypolicyviolation` event fires on any page of the smoke run.

### Property 10: Every public page is complete
For every public page in the route manifest, the build writes exactly one HTML file holding one `<h1>`, a title of
at most 60 characters, a description of 70 to 155 characters, a canonical link equal to
`https://courtping.net<path>`, JSON-LD that parses and has its required properties, and only internal links that
resolve to a public page or an app route.

### Property 11: The routing function sends every path to the right place
For any request path, the generated routing function returns the public page's file for a public path, `/app.html`
for an app route, the path unchanged when its last segment has a dot, a 301 to the canonical path for a
trailing-slash or upper-case variant of a known path, and a 404 response for everything else.

### Property 9 (backend): A booking template gives the same URL as `bookingUrl`
For every catalogue court and any `LondonDate`, `bookingUrlTemplate(venue).replace("{date}", date.toString())`
equals `bookingUrl(venue, date)`.

## Deploy and evidence (gate 5)

1. `npm run verify` passes (9 steps); summary pasted.
2. `aws-vault exec tennis -- npx cdk diff TennisDev-App` shows the `ListCourts` function, role, log group, route,
   integration and permission, the site deployments, and nothing removed or replaced. `TennisDev-Stateful` unchanged.
3. Deploy `TennisDev-App` (gate 5).
4. `curl` `GET /courts` with an ID token → 200 matching `CourtsResponse`; with an access token → 401 handler body;
   with none → 401 `Unauthorized`.
5. Create a test user with `admin-create-user` and `admin-set-user-password --permanent` (no email sent), run
   `aws-vault exec tennis -- npm run test:e2e:dev -w frontend`, then delete the user and their UserPreferences item.
6. **Refresh-token rotation (§12 item 11):** the smoke test reads the stored refresh token, calls
   `fetchAuthSession({ forceRefresh: true })`, checks the stored token changed and the next API call returns 200.
7. Lighthouse mobile for every public page, `/sign-in` and signed-in Home, numbers recorded.
7a. Search checks: `curl -I` shows 200 for `/` and `/home`, 404 for `/no-such-page`, 301 for `/home/` and `/Home`; the HTML of `/` holds its content without JavaScript (`curl` and grep for its `<h1>`); dev's
    `robots.txt` disallows all; Google's Rich Results Test reads `/`'s structured data; a link shared in WhatsApp
    shows the preview card.
8. On a real iPhone (Safari) and Android phone (Chrome): sign up with a real address, confirm, set up, pause, add to
   home screen, share the link and check the preview card. VoiceOver and TalkBack pass on the alerts editor.

## Cost

One more Lambda (`ListCourts`, no table access), called at most once an hour per signed-in browser: well inside the
free tier. S3 holds a few hundred KB more; CloudFront requests stay inside the Free plan; Cognito Essentials is
free under 10,000 monthly active users. The expected change is **about $0 a month**, nowhere near £5.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | The app is called **CourtPing**. | Matches `courtping.net` and the alert sender. |
| D2 | A new `frontend/` workspace. | SOFTWARE_ARCHITECTURE.md §8 reserves it. |
| D3 | Send the ID token. | `auth.ts` rejects anything else (S07). |
| D4 | Auth with `amazon-cognito-identity-js` 10.1, behind `AuthService`. | No Amplify (your direction), no AWS SDK, 27 KB against Amplify's 45 KB and the SDK route's 104 KB, AWS-maintained, SRP, rotation-safe refresh, cross-tab sync, and TOTP and passkeys for later. The risk is its age (three weeks); the port keeps a swap to one file. |
| D5 | Keep refresh-token rotation on. | The library refreshes with `GetTokensFromRefreshToken` (Confirmed facts); evidence step 6. |
| D5b | React Aria Components, not Radix/shadcn. | Radix Dialog's scroll lock injects a `<style>` element, which `style-src 'self'` blocks. Property 8 is the backstop. Correction (task 20.4): React Aria injects two fixed `<style>` blocks too; their text never changes, so D43 allows them by hash. |
| D6 | Jest for the frontend, as a third root project run by the `unit` step; Playwright only for the dev smoke test. | Your answer to Q3; one runner across the repo. |
| D7 | `GET /courts`, authenticated, returning courts with booking-link templates. | Your answer to Q2. The SPA copies no backend data, and every route stays behind the authorizer. |
| D8 | `GET /courts` also returns `limits` (`maxCourts`, `maxSubscriptionRows`). | The editor's checks use the backend's numbers, so a cap change needs no frontend release. |
| D9 | The cap is shown as a court-hours meter; Save is disabled above it. | Your answer to Q1. |
| D10 | Same-times mode by default, per-day on request. | Covers the common case in one row. |
| D11 | Tokens in `localStorage`. | Your answer to Q9. |
| D12 | Redirect targets accept same-origin relative paths only. | Prevents open redirects. |
| D13 | "Load more", not infinite scroll. | Footer stays reachable; no bursts against 2 rps. |
| D14 | Web app manifest, no service worker. | Installable without cache-invalidation risk. |
| D15 | Dark mode follows the system; no toggle. | A toggle needs a pre-paint inline script, which the CSP forbids. |
| D16 | No analytics or RUM. | Privacy, CSP and cost. |
| D17 | `index.html` carries S09's `{{CONTENT_SECURITY_POLICY}}` placeholder, filled in at deploy time (D24). | Stage-agnostic build, exact `connect-src`, one owner for the policy. |
| D18 | Local dev gets `config.json` from the deployed dev site. | No `CfnOutput`s exist; no credentials needed. |
| D19 | Codes use one numeric input. | Paste and OS autofill work. |
| D20 | No two-step sign-in in S10. | Your decision. A later spec can add it with the same library and no infrastructure change. |
| D21 | The pool keeps optional TOTP. A TOTP challenge at sign-in gets the unsupported-step message with the support address, and the runbook has the admin command to turn a user's TOTP off. | Keeps Cognito unchanged and covers the one way a user could still end up with TOTP on. |
| D22–D26 | Hosting contract with S09. | See that section. |
| D33 | One public page, `/`, with how-it-works, courts and FAQ sections; no privacy page yet (Q-SEO4). Content in a typed module with sources and dates, and a drift test against the backend catalogue. | Minimal and sleek for now (your direction); one strong page can rank for the brand and the few local searches. |
| D34 | `/` is always the landing page; Home moves to `/home`; the manifest's `start_url` and email deep links use `/home`. | Search engines and shared links must see the landing page at the domain's root. |
| D35 | Public pages are prerendered at build with `react-dom/static` and hydrated; the app shell is `app.html` with `noindex`. | Real content in the HTML for every crawler and preview scraper, at no running cost. |
| D36 | Canonical URLs on the prod origin, lower case, no trailing slash; variants 301. | One URL per page, so ranking signals aren't split. |
| D37 | The routing function maps public pages to their files, app routes to `app.html`, and everything else to a real 404. | No soft 404s. |
| D38 | Per-stage `robots.txt` (prod allows all; dev disallows all); no sitemap while there's one page. | The dev site stays out of search; prod's pages are found quickly. |
| D39 | Google Search Console (Domain property, DNS TXT shared with S11's apex SPF record) and Bing Webmaster Tools, set up in S11 (Q-SEO5); still no analytics. | Real search data with no script on the site. |
| D40 | A share button on Home (Web Share API, "Copy link" fallback). | Word of mouth is the fastest channel for a local app. |
| D41 | Per-court pages, more venues, "busiest times" pages and offline promotion are hand-offs. | Bigger levers, but outside S10's scope or SPEC.md's current goals. |
| D29 | Frontend auth uses only AWS-managed packages: `amazon-cognito-identity-js` is the sole auth dependency, enforced by the allowlist test, the shipped-code check and `npm audit signatures`. `tslib` is the one non-AWS package allowed to ship with it. | Your direction and your answer to Q-S4. Checks rather than a convention, as AGENTIC_WORKFLOW.md §1 principle 6 asks. |
| D30 | No QR code. | Your answer to Q-S5; moot while two-step sign-in is out of scope. |
| D31 | Support address `help@courtping.net`, shown on the Account page, in the footer and in sign-in errors the app can't resolve. | Your answer to Q-S2. Receiving mail is a hand-off (see Support inbox). |
| D27 | Landing for signed-out visitors only; auto sign-in after confirmation; deep links; link previews. | Your answer to Q6. |
| D28 | Tennis palette (grass, chalk, ball, clay, hard-court blue; "night session" dark mode). | Your answer to Q7; every pair meets WCAG AA. |

## Existing tests that change

Expected; each change is confirmed in its task.
- `packages/api-contracts/test/contracts.test.ts` and `scripts/test/workspace.test.ts` ("S07 R10.1 exports exactly
  ROUTES and the nine schemas"): the export set gains `CourtView` and `CourtsResponse`; `ROUTES` gains `courts`.
- `scripts/test/workspace.test.ts`: workspaces and resolved packages gain `frontend`; the `build` script gains the
  frontend typecheck; new cases for the frontend's exact runtime dependencies and the auth dependency allowlist (D29);
  "root adds only @types/aws-lambda and fast-check to the S01 devDependencies" also expects
  `eslint-plugin-react-hooks` (R27.9; agreed in task 4.1, case name unchanged). "R6.4 declares exactly the approved
  runtime dependencies" (from task 4.1) also expects `zod`, which `src/config/runtimeConfig.ts` imports directly
  (R27.9; your decision in task 7.2, case name unchanged).
- `scripts/test/verify.test.ts`: eight steps become nine; `layer-rules` and `unit` commands change. "R11.7 audit
  step › runs npm audit at the high level" (task 4.5, [Audit exception](#audit-exception)): the step runs
  `scripts/audit.ts`, so the case checks that and reads the `npm audit --audit-level=high` command line from that
  file's exports; case name unchanged. A new `S10 audit exception` block covers the exception list and the verdicts.
- `backend/test/unit/architecture/entrypoint-layout.test.ts`: `ENTRIES` gains `api/list-courts` and
  `composition/listCourts`.
- `infrastructure/test/PreferencesApi.test.ts`: function, route, integration and permission counts go from 3 to 4;
  the route-key check reads `ROUTES.courts`; the new function's statements are logs and X-Ray only.
- `infrastructure/test/app.test.ts`, `bundles.test.ts`, the snapshots: the new function's resources and bundle; asset
  hashes for the site.
- `scripts/test/lint.test.ts` and the dependency-cruiser fixture tests, only if they assert the exact globs or paths.
- S09's `infrastructure/test/WebHosting.test.ts` (and any S09 test that reads `infrastructure/site/`): the placeholder
  path becomes `infrastructure/test/fixtures/site/`; expectations unchanged (D22). Two of its `R9.2` cases gain
  `robots.txt` for R31.4 (your decision in task 18.4), names and expectations both: "R9.2 EntryDeployment: no-cache,
  no prune, at the root, invalidating /index.html and /config.json" becomes "… invalidating /index.html, /config.json
  and /robots.txt", and "R9.2 EntryDeployment uploads exactly index.html and config.json" becomes "… uploads exactly
  index.html, config.json and robots.txt". The construct-test helpers `newWebHostingApp` and `build` take an optional
  `siteDirectory` (mechanical), for the new S10 fixture `infrastructure/test/fixtures/site-s10/`.
- Un-awaited `fc.assert` calls (your decision at task 5). In fast-check 5.0.1, `fc.assert` returns a promise even for
  a synchronous property, and a failing property rejects it, so a call that is neither awaited nor returned can lose
  its failure. Every such call (63, all directly inside `it` callbacks) becomes `await fc.assert(...)` and its
  callback becomes `async`; nothing else changes, and case names and expectations are unchanged. Files:
  `backend/test/unit/adapters/booking-providers/better/BetterProvider.property.test.ts`;
  `backend/test/unit/adapters/dynamodb/` `court-availability/courtAvailabilityKeys.property.test.ts`,
  `court-availability/courtAvailabilityMapper.property.test.ts`,
  `court-subscription/courtSubscriptionMapper.property.test.ts`,
  `notification-history/notificationHistoryKeys.property.test.ts`,
  `notification-history/notificationHistoryMapper.property.test.ts`, `streams/decodePreferencesChange.property.test.ts`,
  `streams/decodeSlotChange.property.test.ts`, `user-preferences/userPreferencesMapper.property.test.ts`;
  `backend/test/unit/application/services/EmailComposer.property.test.ts`;
  `backend/test/unit/domain/` `notifications/Notification.property.test.ts`, `preferences/DayTimeWindow.property.test.ts`,
  `preferences/Preferences.keys.property.test.ts`, `preferences/Preferences.matching.property.test.ts`,
  `preferences/Preferences.validation.property.test.ts`, `preferences/SubscriptionPlan.property.test.ts`,
  `preferences/keyFormats.property.test.ts`, `shared/LondonDate.property.test.ts`,
  `shared/LondonDate.weekday.property.test.ts`, `slots/SlotChangeDetector.property.test.ts`,
  `slots/SlotChangeDetector.toClose.property.test.ts`;
  `backend/test/unit/entrypoints/api/mappers.property.test.ts`; `backend/test/unit/entrypoints/shared/auth.property.test.ts`;
  `scripts/test/trigger-dev.test.ts`; `infrastructure/test/webContent.property.test.ts`. The guard is a new source
  scan, `scripts/test/fcAssert.test.ts` ("S10 R27.8 every fast-check assert is awaited or returned"): it parses every
  TypeScript file under `backend/`, `frontend/`, `infrastructure/`, `packages/` and `scripts/` with the TypeScript
  compiler and fails on any fast-check `assert` call that isn't awaited, returned or an arrow function's body.
  `@typescript-eslint/no-floating-promises` was not used, because it needs a type-aware lint run, which D5 keeps
  off outside `infrastructure/`.
- The CSP's `style-src` hashes (D43, your decision in task 20.4). S09's two cases that write out the whole policy
  gain the two React Aria hashes after `style-src 'self'`; names unchanged: `infrastructure/test/webContent.test.ts`
  ("R10.1 and R10.2 contentSecurityPolicy › returns the ten directives in order, with connect-src naming the site,
  the API and Cognito in the region") and `infrastructure/test/webContent.property.test.ts` (`expectedCsp`, used by
  "Property 3 / R10.2 / R10.3 / R10.4 / R10.5 the rendered CSP › renders one CSP <meta> whose unescaped content is
  the expected CSP, and the rest of the page is the template"). Every other test that reads the policy takes it from
  `contentSecurityPolicy` and is unchanged; the App snapshots change only in the asset keys of the two site
  deployments. `frontend/e2e/smoke.spec.ts`: R28.4's setup steps move, unchanged, into a `completeSetup` helper, and
  R28.5 runs it when its user lands on `/setup` and then leaves alerts paused, so R28.5 no longer depends on R28.4
  having saved (case names unchanged). `frontend/test/ui/uiAssertions.ts`: `expectNoStyleElements`'s comment only.

## Existing files that change

`package.json`, `package-lock.json`, `jest.config.mjs`, `eslint.config.mjs`, `.dependency-cruiser.cjs`,
`scripts/verify.ts`, `scripts/synth.ts`, `scripts/audit.ts` (new, [Audit exception](#audit-exception)), `.gitignore` (`frontend/public/config.json`, Playwright output),
`packages/api-contracts/src/{routes,index}.ts`, `backend/src/adapters/booking-providers/better/BetterProvider.ts`
(adds `bookingUrlTemplate`), `infrastructure/lib/constructs/PreferencesApi.ts`,
`infrastructure/lib/constructs/webContent.ts` (the routing function and robots.txt for D42; `style-src`'s two hashes
for D43), the `WebHosting` construct and
`infrastructure/lib/stacks/AppStack.ts` (the `siteDirectory` path, D22), S09's placeholder moved from
`infrastructure/site/` to `infrastructure/test/fixtures/site/`, and the close-out docs under Scope.

## Delivery outline (for sizing; tasks.md comes at gate 3)

About 16 tasks, test-first, each under ~300 changed lines:
1. Courts contract → 2. `ListCourts` use case, handler and composition → 3. `PreferencesApi` route and function →
4. frontend workspace and Jest/ESLint/depcruise/verify wiring → 5. tokens and `ui/` primitives →
6. runtime config, boot and `HttpApi` → 7. `AuthService` and sign-up/sign-in/reset screens →
8. alerts model (Properties 1–3) → 9. alerts editor → 10. setup → 11. home and pause → 12. history →
13. account → 14. landing, manifest, Open Graph, CSP plugin, size check → 15. hosting wiring, dev deploy and evidence →
16. docs and close-out. Search adds about three more: the landing content, the prerender step with the
route manifest and head tags (Property 10), and the routing-function and deployment changes (Property 11, D42).

## Risks

| Risk | Mitigation |
|---|---|
| `amazon-cognito-identity-js` 10 is three weeks old. | Behind `AuthService`; `aws-amplify/auth` has the same method names as a fallback. The smoke test covers every flow the app uses. |
| An update to the auth package adds a non-AWS dependency. | The allowlist test and shipped-code check fail `verify`; the update waits for a review. |
| Users find the 50 court-hours cap tight. | Meter and presets explain it; the cap now comes from `GET /courts`, so raising it later is a backend-only change. |
| A user turns TOTP on outside the app and can't sign in. | Unsupported-step message with the support address; runbook command turns it off (D21). |
| A library breaks the strict CSP. | React Aria (D5b); Property 8 fails the smoke test. |
| Jest and ESM-only packages. | `transformIgnorePatterns` exceptions, as already done for fast-check; checked in task 4. |
| `eslint-plugin-jsx-a11y` 6.10.2 may lag ESLint 10. | Happened: its peer range stops at ESLint 9, so it isn't installed and axe covers it (RI4). |
| Two tabs refresh at once with a rotating token. | The library's single-flight refresh, cross-tab handling and Cognito's 10 s grace period. |
| Cognito's 50 emails a day limits sign-ups and resets. | Clear `LimitExceededException` copy; SES sending is already noted in INFRASTRUCTURE.md §6.2. |
| Site asset hashes change the App snapshot on every UI change. | Accepted, as for Lambda `S3Key`s. |

## Hand-off: support inbox

Not built in S10 (your answer to Q-S6: wanted, not urgent). Recorded here so S11, or a small spec of its own, can
start from it.

**Checked on 2026-12-29** (AWS General Reference, SES endpoints; SES Developer Guide, "Setting up Amazon SES email
receiving"; AWS Messaging blog, "Forward incoming email to an external destination"):
- SES email receiving is available in **eu-west-2** (`inbound-smtp.eu-west-2.amazonaws.com`), so no region exception.
- Receiving needs a **verified domain identity** for the receiving domain, an **MX record**, and permissions for the
  rule actions. Everything except the S3 bucket must be in the same region as the endpoint.
- **Only one receipt rule set can be active per region per account.** Dev and prod share the account, so the rule set
  belongs in the stage-independent `TennisAccount` stack, not in a stage's stack.
- SES can't forward on its own; the documented pattern is S3 then Lambda.

**Proposed design:**
1. A domain identity for `courtping.net` (the apex). S06 verified only `mail.courtping.net` and
   `mail.dev.courtping.net`, and put no record on the apex.
2. Apex MX `10 inbound-smtp.eu-west-2.amazonaws.com`.
3. A receipt rule for `help@courtping.net` with spam and virus scanning on, which (a) stores the raw message in a
   private, encrypted S3 bucket with a 30-day lifecycle rule and (b) invokes a forwarding Lambda.
4. The Lambda drops messages that failed the spam or virus verdict, rewrites the headers (`From: CourtPing help
   <help@courtping.net>`, `Reply-To:` the original sender, `To:` your personal address from config, original DKIM
   signature removed), and sends it with SESv2 `SendEmail` (raw content). Replying in your mail client goes straight
   to the sender.
5. While the account is in the SES sandbox in eu-west-2, your personal address must be a verified identity there.
   It already is (S06 D41).

**Cost:** SES receiving is about $0.10 per 1,000 messages, plus a few cents for S3 and nothing for Lambda in the free
tier. For a help inbox that's **about $0 a month**. WorkMail, at about $4 a user a month, was rejected because it
would use most of the £5 budget on its own.

**Closed by S16** (2027-01-01): the inbox is built and deployed as receive only; replying as `help@` was left out (S16 Q9).
**Until then:** the SPA shows `help@courtping.net`, and mail sent to it bounces, because no MX record exists. That's
acceptable in dev; S11 shouldn't launch until the inbox works.

## Hand-off: privacy notice

Deferred at your request ("not for the moment, but note it"). Recorded so it isn't lost before launch:
- **Why it's needed:** UK GDPR's personal-use exemption covers only purely personal or household activity. CourtPing
  stores the email addresses of people who sign up, so it needs privacy information at the point of sign-up, hobby or
  not. It has almost no effect on ranking.
- **Raw support mail (S16 Q4):** messages sent to `help@courtping.net` are stored unchanged in a private S3 bucket and deleted after 30 days, and a copy is forwarded to the owner's personal mailbox. The notice should say so.
- **What it would say:** who runs CourtPing and how to contact them (`help@courtping.net`); what's stored (email,
  optional first name, alert choices, alert history) and why; how long (NotificationHistory items expire by TTL;
  preferences and the Cognito account stay until deleted); that nothing is shared or sold; and how to ask for
  deletion, which today is a manual job because there's no delete route (Out of scope).
- **The ICO fee:** the ICO's data protection fee may apply (£52 a year at the lowest tier, about £4.33 a month, a cost
  flag against the £5 target). The ICO's free self-assessment says whether it does. Not legal advice.
- **When:** recommended before S11's public launch. Adding it later is one prerendered page (`/privacy`), a footer
  link and a sign-up form link, with no infrastructure change beyond adding the path to the route manifest.

## Hand-off: court pages for search

Discussed after gate 3 and deferred at your request ("leave this out for now"). Recorded so a later spec starts
from it:
- **What:** one prerendered page per court CourtPing actually watches (today `/courts/highbury-fields`,
  `/courts/islington-tennis-centre`, `/courts/tufnell-park`), outside the app's navigation, linked only from the
  landing page's "Courts we watch" list and a footer link, and listed in a sitemap (which comes back with them).
- **Content:** where the courts are, nearest stations, number of courts, how booking works there, when new slots
  appear, how CourtPing helps, sign-up, and a link to the official booking page. Facts from public sources with the
  source and checked date recorded; no prices.
- **Rules to stay within Google's spam policies:** no near-identical pages that differ only by a place name (doorway
  pages, which can bring a penalty for the whole site); no unlinked pages (orphans rank poorly); the same content for
  crawlers and visitors (no cloaking); and no pages for courts CourtPing doesn't watch.
- **Cost of adding them later:** the paths go in the Route_Manifest, the routing function picks them up (R31.1), and
  the prerender step writes the files; no infrastructure change beyond that.

## Search answers

- **Q-SEO1. Home at `/home`:** yes (D34).
- **Q-SEO2. Hosting changes:** S10 makes the D42 changes after S09 merges, extending S09's tests (requirement R26.4
  is revised).
- **Q-SEO3. Court facts:** settled by the one-page design; the landing page names each court and its area only.
- **Q-SEO4. Privacy notice:** not now; recorded in [Hand-off: privacy notice](#hand-off-privacy-notice).
- **Q-SEO5. Search Console:** deferred to S11, which adds the TXT value alongside its SPF record (D39).
- **Q-SEO6. Keyword research:** launch with the one page and refine its wording from Search Console's real queries.
