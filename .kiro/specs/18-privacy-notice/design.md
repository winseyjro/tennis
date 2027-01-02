# Design Document: 18-privacy-notice

> **Status:** draft 1, waiting on gate 1 (the questions below). Not legal advice (see the last section).

## Overview

CourtPing keeps other people's email addresses and first names, so UK GDPR requires it to tell them what it does with
them when they sign up. The ICO self-assessment came back "no fee due", which settles the fee and nothing else: the
duty to give privacy information stays.

S18 adds:

1. **A public page, `/privacy`.** A short static page, prerendered like the Landing_Page, with its text in a typed
   content module (`content/privacy.ts`).
2. **Two links to it.** A "Privacy notice" link in the public footer, and a line under the sign-up form's submit button
   that opens the notice in a new tab, so nothing typed in the form is lost.
3. **A deletion runbook.** The notice will promise deletion on request. Deletion is manual (no delete route, see
   DATA_MODEL.md §8 Q4), so the steps are written down and tried once in dev.

No backend, API, table or CSP change. The new build reaches dev through the existing `TennisDev-App` web content
deploy, and prod in S11.

## Gate 1 questions

| Q | Question | Recommended | If you disagree |
|---|---|---|---|
| Q1 | **Who does the notice name as running CourtPing?** UK GDPR says the notice must identify you. | **Decided (gate 1): no personal name.** The notice says "CourtPing" and gives `help@courtping.net` only. | Name yourself later. UK GDPR Art. 13(1)(a) asks a notice to identify the controller, and a trading name alone may not do that for a sole trader. Accepted risk, to revisit. |
| Q2 | The sign-up link opens in a new tab so the form keeps what's typed. | Yes | Same tab; the form state is lost on Back. |
| Q3 | Add a "Privacy notice" link to the signed-in Account_Page too? | No: the footer and sign-up cover it, and S10's Account_Page stays as is. | Yes: one more line and test on `/account`. |
| Q4 | Deletion commitment wording. | "within one month", which is the UK GDPR limit. | A shorter promise you can keep. |
| Q5 | Legal basis wording. | Alerts: "to provide the service you asked for" (contract). Support email: "legitimate interests". | Change after your own reading of the ICO guide. |

## Confirmed facts

What the notice says is limited to what's stored. Task 1 re-checks each row against the code and records the
result. Rows marked *check* are from the docs and not yet seen in code.

| Fact | Source | Status |
|---|---|---|
| Cognito holds the email, a password hash (CourtPing never sees the password) and an optional `name`. | INFRASTRUCTURE.md §6.2, S07 D1 | check |
| UserPreferences holds `email`, `name`, `courts`, `dayTimeWindows`, `active`, `createdAt`, `updatedAt`; kept until deleted; PITR on. | DATA_MODEL.md §3.1 | docs |
| CourtSubscription rows hold `userId` keyed by court, day and hour; rebuilt from preferences and cleared by the stream on a delete. | DATA_MODEL.md §3.2 | docs |
| NotificationHistory holds `userId`, `sentAt`, slot IDs, count, delivery status and SES message ID, with a TTL of 90 days. | DATA_MODEL.md §3.4; the docs note code and docs differ elsewhere | check the value in `backend/src/` |
| Lambda logs and the API access log keep for 1 month. The API access log holds the `sub` and the visitor's IP address; no log holds an email. | INFRASTRUCTURE.md §3, §6.3; `PreferencesApi.ts` `ACCESS_LOG_FIELDS` | checked in task 1 |
| SES sends alerts and account emails; bounces and complaints go to the ops topic. | INFRASTRUCTURE.md §6.5 | docs |
| Emails to `help@courtping.net` are kept as raw messages in a private S3 bucket for 30 days and forwarded to the owner's Gmail. | S16 requirements | S16 deployed and evidenced; the bucket keeps messages 30 days (`SupportInbox.ts`) |
| The browser keeps Cognito tokens in its own storage to stay signed in; no analytics, advertising or cookie banner. | FRONTEND.md D16 | check the storage the auth library uses |
| Everything is in `eu-west-2` (London), except CloudFront and its certificate, which are global. | README.md, INFRASTRUCTURE.md | docs |
| No marketing email: every email is an alert, a welcome, or an account code. | S13, S14 | docs |

## Scope

- **Route and page.** `features/privacy/PrivacyPage.tsx` renders `PRIVACY` from `content/privacy.ts` into
  `PublicLayout`. The route (`path: "privacy"`) is a lazy chunk with a `handle` giving title, description and
  canonical `https://courtping.net/privacy`. `PUBLIC_PAGES` gets a second entry, `{ path: "/privacy", file:
  "privacy.html" }`, and the prerender step writes the file.
- **Footer.** A router `Link` "Privacy notice" in its own paragraph after the support paragraph and before the
  Coffee_Line.
- **Sign-up form.** Under the submit button: `How we use your details: Privacy notice (opens in a new tab)`.
- **Deletion runbook.** `docs/development/ACCOUNT_DELETION.md`.
- **Tests.** Content, component, footer, sign-up, prerender and manifest tests (see "Testing strategy").
- **Dev deploy** of `TennisDev-App` and a manual check.
- **Docs:** FRONTEND.md §8, SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- A consent banner or cookie banner. Only strictly necessary browser storage is used, so none is required.
- A delete-account button or API route (S10's hand-off "account deletion"). The notice promises a manual process.
- A privacy link in the alert, welcome and account emails (backend; a later spec).
- A terms-of-use page, an unsubscribe header, or a cookie policy.
- A sitemap (there's none today, FRONTEND.md §12).
- The Account_Page (Q3), any `backend/`, `packages/`, `legacy/` change, and the CSP.

## Must not change

- The support-address paragraph and the independence line in the footer, word for word.
- The sign-up form's fields, validation, error handling and navigation to `/confirm`.
- The Landing_Page's prerendered HTML, title and meta description.
- `frontend/package.json` dependencies and `scripts/checks/sizeBudget.ts` budgets.
- The CSP in `infrastructure/lib/constructs/webContent.ts`.
- Every `TennisProd-*` stack, `TennisAccount` and `TennisNotifierStack`.

## Architecture

No new dependency. Three small frontend pieces and one doc.

```
frontend/src/content/privacy.ts           PRIVACY: title, updated, sections[] (heading, paragraphs[], items[])
frontend/src/features/privacy/PrivacyPage.tsx
frontend/src/app/routes.tsx               { path: "privacy", lazy, handle }   (public, under PublicLayout)
frontend/src/app/publicPage.tsx           PUBLIC_PAGES += { path: "/privacy", file: "privacy.html" }
frontend/src/features/landing/PublicFooter.tsx   + Privacy notice link
frontend/src/features/auth/SignUpScreen.tsx      + Sign_Up_Link line
```

The prerender step already loops over `PUBLIC_PAGES` and writes each page's head from its route `handle`, and writes the
route manifest the routing function is generated from (`prerender.ts`). Adding one entry is the whole build change.
Task 1 checks that the manifest-to-routing-function path really needs no other edit, and records it.

**Content as data.** `PRIVACY` is a typed object, like `LANDING`: the page renders it, and a test pins its headings,
its "Last updated" date and the required phrases (R2), so the text can't drift from the Stored_Facts without a failing
test. Features don't import each other (FRONTEND.md §3), so `content/privacy.ts` holds its own `SUPPORT_ADDRESS`
string, and a test pins it equal to the footer's.

**Sign-up link.**

```tsx
<p className="text-sm text-ink-muted">
  How we use your details:{" "}
  <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-grass underline">
    Privacy notice<span className="sr-only"> (opens in a new tab)</span>
  </a>
</p>
```

A plain anchor, because a new tab is a fresh page load and the router plays no part. `/privacy` is served by the
routing function as `privacy.html` (a prerendered public page). The footer uses the router's `Link` instead, since it
stays in the same tab.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | One page at `/privacy`, not a modal or a section on the Landing_Page. | Sign-up is on its own screens, not the Landing_Page; a URL can be linked from anywhere, including future emails. |
| D2 | Prerendered, like `/`. | It shows with JS off and is readable by anyone who asks "what do they keep?". |
| D3 | A lazy route chunk. | The public pages' first load is React and the router only (route comments, S10 budgets). The text is plain, so it costs nothing to load on demand. |
| D4 | Text in `content/privacy.ts` with a test on its headings and facts. | The pattern `landing.ts` uses; it keeps copy out of the component and testable. |
| D5 | The sign-up link opens a new tab. | The form holds typed input and Back from a same-tab page may clear it (Q2). |
| D6 | No consent checkbox. | The legal basis is the service the user asked for, not consent. A "tick to agree" box would suggest consent is the basis and make withdrawal a legal matter. The line under the button is information, as UK GDPR requires. |
| D7 | Document the manual deletion and try it in dev before prod. | The notice promises it, and prod is the only copy with real users. |
| D8 | Name the processor (AWS) and the inbox forwarding (Google) but no sub-processors beyond that. | They are the only other parties that hold personal data. Buy Me a Coffee is a link the user follows, not a processor. |

## Notice text

Exact text for `PRIVACY`. Square brackets are filled in at task 2 from task 1's checks. Q1 is decided: the notice carries no personal name.

**Title (h1):** Privacy notice

**Last updated:** `<date of the edit>`

**h2 Who runs CourtPing**
CourtPing is an independent service and isn't affiliated with any court operator. For anything in this notice,
email help@courtping.net.

**h2 What we keep**
- Your email address and, if you gave one, your first name.
- Your password, which is never seen by CourtPing. Amazon Cognito keeps only a scrambled version of it.
- Your alert choices: which courts, days and times, and whether alerts are on or paused.
- A record of the alerts we emailed you: when, which slots, and whether the email was delivered.
- Anything you write to help@courtping.net.
- Your IP address, in our server logs, for one month.

**h2 Why we keep it**
We use it to email you when a court opens at a time you chose, and to answer your questions. That is the service you
signed up for, and it is our lawful basis (UK GDPR Article 6(1)(b)). We keep your support emails because answering
them is a legitimate interest (Article 6(1)(f)). We send no marketing, show no adverts and don't profile you.

**h2 Who else holds it**
- Amazon Web Services hosts CourtPing in London (eu-west-2): sign-in, the database and the email sending. It handles your data only to run the service.
- Emails to help@courtping.net are passed to the owner's mailbox, which is a Google Gmail account.
- We don't sell your data or share it with anyone else. The "Buy me a coffee" link goes to another site with its own
  policy.

**h2 Cookies and storage**
Your browser keeps a sign-in token so you stay signed in. That is all. CourtPing sets no advertising or analytics
cookies and runs no analytics.

**h2 How long we keep it**
- Your account and alert choices: until you ask us to delete them.
- The record of alerts we emailed you: [90 days, per task 1's check of the code].
- Logs: one month.
- Raw support emails: 30 days. The forwarded copy stays in the owner's mailbox until it is deleted.
- Backups of your alert choices can last [N days after deletion, per the Deletion_Runbook].

**h2 Your rights**
You can ask to see your data, correct it, delete it, restrict or object to its use, or have a copy you can move. Email
help@courtping.net. We reply within one month. To delete your account, email from the address you signed up with.
If you're unhappy with how we handle your data, you can complain to the Information Commissioner's Office at
ico.org.uk/make-a-complaint or on 0303 123 1113.

**h2 Changes**
When this notice changes, the date at the top changes too.

## Error handling

None new. A mistyped path is the existing Not Found. If the routing function's manifest is missing `/privacy`, the
route manifest test (task 4) fails at build.

## Testing strategy

- `test/content/privacy.test.ts`: `S18 R1.2, R1.3, R2.3–R2.5`. `PRIVACY`'s h2 headings equal the list above, in order;
  "Last updated" is a real date not in the future; the text holds `help@courtping.net`, `eu-west-2` or "London",
  "one month", the IP-address line, `ico.org.uk`, no personal name, and no analytics or advertising script name; the `SUPPORT_ADDRESS` equals the footer's.
- `test/features/privacy/PrivacyPage.test.tsx`: `S18 R1.1–R1.5`. One `<h1>`, each `<h2>` in order, the footer present,
  no network call, axe passes.
- `test/features/landing/PublicFooter.test.tsx`: `S18 R3.3, R3.4`. For each Public_Page plus Not Found: one link named
  `Privacy notice`, `href` `/privacy`, after the support link and before the Coffee_Line; the other paragraphs
  unchanged; axe passes.
- `test/features/auth/SignUpScreen.test.tsx`: `S18 R3.1, R3.2, R3.5`. The line and one link named `Privacy notice
  (opens in a new tab)` with `target="_blank"` and `rel="noopener noreferrer"`, after the submit button; the S10
  cases pass unedited.
- `test/build/prerender.test.ts`: `S18 R1.1, R5.1, R5.2`. `privacy.html` exists with the title, description,
  canonical and the h1; the manifest lists `/privacy`; `index.html` is unchanged by the build.
- `infrastructure/`: if a routing-function test pins the manifest, update it (R6.4).
- `npm run verify`.

No property tests: the input is static text.

## Cost

£0. One more prerendered HTML file (a few KB) in the existing bucket. No new resource.

## Deploy and evidence (gate 5)

1. The agent summarises the expected diff. You run `aws-vault exec tennis -- npx cdk diff TennisDev-App` in
   `infrastructure/`. It should change the source assets of `AssetsDeployment` and `EntryDeployment`, and the routing
   function code if it embeds the manifest (R7.2).
2. You run `aws-vault exec tennis -- npx cdk deploy TennisDev-App`.
3. Signed out on the dev site: `/privacy` loads, a reload works, the footer link on `/` and `/sign-in` opens it, and
   the sign-up link opens it in a new tab with the form's input kept. The console shows no CSP violation.
4. You run the Deletion_Runbook once against a dev test user and paste the evidence.
5. Prod gets the page with S11's first deploy.

## Not legal advice

The notice covers what the ICO's guidance asks a small operator to say, in plain words, and matches what the code
stores. It isn't legal advice. If you want certainty about the lawful bases or a named controller on the page, the ICO's
"Right to be informed" guidance and its free helpline are the places to check.
