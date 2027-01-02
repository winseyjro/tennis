# Requirements Document

## Introduction

S18 (`18-privacy-notice`) adds a public privacy notice at `/privacy` and links to it from the public footer and the
sign-up form. CourtPing stores the email addresses and first names of people who sign up, so UK GDPR Articles 13 and
14 require it to say what it keeps and why, at the point of sign-up. This is the hand-off recorded in S10's design
("Hand-off: privacy notice"). The ICO fee check is done: the self-assessment says no fee is due.

The scope comes from [design.md](./design.md) (draft 1). Criterion IDs are written `R<n>.<m>`. S18 touches no access
pattern and no backend code. This is not legal advice (design "Not legal advice").

## Glossary

- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec. It never runs `aws-vault exec` and never deploys
  `TennisProd-*`.
- **Privacy_Page**: the public page at `/privacy`.
- **Notice_Copy**: the text of `PRIVACY` in `frontend/src/content/privacy.ts`, exactly as design "Notice text" lists it.
- **Privacy_Link**: an `<a>` (or router `Link`) to `/privacy` with visible text `Privacy notice`.
- **Sign_Up_Link**: the Privacy_Link on the sign-up form, which opens in a new tab and has the accessible name
  `Privacy notice (opens in a new tab)`.
- **Public_Footer**: `PublicFooter`, the `<footer>` of every page under `PublicLayout`.
- **Public_Page**: as S15 defines it, plus `/privacy`.
- **Stored_Facts**: the list of what CourtPing stores, for how long and with whom, in design "Confirmed facts".
- **Deletion_Runbook**: `docs/development/ACCOUNT_DELETION.md`, the manual steps that remove one user's data.
- **Verify_Command**: `npm run verify`.

## Requirements

### Requirement 1: A public privacy notice

**User Story:** As someone deciding whether to sign up, I want to read what CourtPing keeps about me, so I can choose
with the facts.

#### Acceptance Criteria

1. THE Privacy_Page SHALL exist at `/privacy`, prerendered to `privacy.html`, so it shows before the JS loads and
   needs no sign-in.
2. THE Privacy_Page SHALL hold the Notice_Copy word for word, as one `<h1>` and the `<h2>` sections design "Notice
   text" lists, in that order.
   The Notice_Copy identifies the service only as "CourtPing" with `help@courtping.net`, and names no individual (gate 1
   decision; an accepted Art. 13(1)(a) risk to revisit).
3. THE Privacy_Page SHALL show a "Last updated" date that is a real date no later than today.
4. THE Privacy_Page SHALL use `PublicLayout`, so it has the banner, the Public_Footer and the skip link of every
   Public_Page.
5. THE Privacy_Page SHALL make no API call and load no third-party resource.

### Requirement 2: The notice is true

**User Story:** As the owner, I want the notice to match what the system does, so it isn't wrong the day it ships.

#### Acceptance Criteria

1. EVERY claim in the Notice_Copy about what is stored, for how long and with whom SHALL match a Stored_Fact that
   task 1 checked against the code or the docs, and each Stored_Fact SHALL name its source.
2. THE Notice_Copy SHALL state the alert-history period as the value of the `ttl` rule in the notifier code, not the
   value in the docs, if the two differ.
3. THE Notice_Copy SHALL name no hosting provider or AWS service, SHALL give no lawful basis, and SHALL say that
   forwarded support emails stay in the owner's mailbox (owner's choice after the dev review: a hobby app).
4. THE Notice_Copy SHALL say that CourtPing sets no advertising or analytics cookies and loads no analytics, and the
   frontend SHALL hold no such script (S10 D16).
5. THE Notice_Copy SHALL list the rights in design "Notice text" and the one-month reply time, and SHALL say that
   only a hash of the password is stored.
6. THE Notice_Copy SHALL list "Your IP address, in our server logs, for one month." under what is kept.
7. IF task 1 finds a Stored_Fact the design doesn't list, THEN the agent SHALL stop and ask before task 2.

### Requirement 3: The notice is found at sign-up

**User Story:** As someone about to create an account, I want a visible link to the notice on the form, so I can read
it first.

#### Acceptance Criteria

1. THE sign-up form SHALL show the Sign_Up_Link in a line under the submit button, with the text `How we use your
   details:` before it.
2. THE Sign_Up_Link SHALL open `/privacy` in a new tab with `rel="noopener noreferrer"`, so what the person has typed
   in the form is kept.
3. THE Public_Footer SHALL show the Privacy_Link on every Public_Page, after the support address paragraph and
   before the Coffee_Line.
4. THE Public_Footer's existing paragraphs SHALL keep their text word for word.
5. THE sign-up form's fields, validation and submit behaviour SHALL be unchanged, and the existing S10 sign-up tests
   SHALL pass unedited.
6. THE Public_Pages SHALL pass axe with the new links shown.

### Requirement 4: Deletion works as the notice says

**User Story:** As a user, I want to be able to ask for my data to be deleted and have that happen.

#### Acceptance Criteria

1. THE Deletion_Runbook SHALL list the steps that remove one user from Cognito, UserPreferences (whose stream clears
   the CourtSubscription rows) and NotificationHistory, with each command written for the User to run.
2. THE Deletion_Runbook SHALL say how to find a user's `sub` from their email, and what to do with their messages to
   `help@`.
3. THE Deletion_Runbook SHALL say how long each kind of copy lasts after the steps: point-in-time recovery, logs and
   the support-inbox bucket.
4. THE Notice_Copy's deletion wording SHALL match the Deletion_Runbook's result. The notice doesn't mention backups
   (owner's choice after the dev review); the runbook still lists their periods.
5. THE User SHALL run the Deletion_Runbook once against a dev test user and paste the evidence (task 7).

### Requirement 5: Search and crawling

#### Acceptance Criteria

1. THE Privacy_Page SHALL have a `<title>`, a meta description and a canonical URL `https://courtping.net/privacy`
   in its route's handle, and SHALL be indexable (no `noindex`).
2. THE route manifest SHALL list `/privacy` as a public page, so the routing function serves `privacy.html` for it
   and `/privacy/` redirects or 404s as S09's rules say for the other paths.
3. THE dev site's `robots.txt` SHALL stay `Disallow: /` and prod's SHALL stay `Allow: /`.
4. THE Landing_Page's prerendered HTML, title and meta description SHALL be unchanged.

### Requirement 6: Nothing else changes

#### Acceptance Criteria

1. THE Content-Security-Policy SHALL be unchanged, and `frontend/package.json` and the size budgets SHALL be
   unchanged, with the build's size check passing.
2. THE Landing_Page's and the public pages' first load SHALL stay React and the router only: the Privacy_Page is a
   lazy route chunk.
3. THE Repository SHALL have no change under `backend/`, `packages/` or `legacy/`.
4. THE only change under `infrastructure/` SHALL be tests that read the route manifest, if any pin its contents.
5. THE alert, welcome, sign-up and reset emails SHALL be unchanged.
6. Nothing SHALL be deployed to `TennisProd-*`, `TennisAccount` or `TennisNotifierStack`.

### Requirement 7: Dev deploy and evidence (gate 5)

#### Acceptance Criteria

1. BEFORE any deploy, THE Verify_Command SHALL pass.
2. THE `cdk diff` for `TennisDev-App` SHALL change only the source assets of `AssetsDeployment` and
   `EntryDeployment` and the routing function's code, if the function's code embeds the manifest.
3. AFTER the deploy, `https://dev.courtping.net/privacy` SHALL return 200 with the Notice_Copy, signed out, and a
   reload on it SHALL work (the routing function serves `privacy.html`).
4. AFTER the deploy, the footer on `/` and `/sign-in` SHALL show the Privacy_Link, and `/sign-up` SHALL show the
   Sign_Up_Link, which opens the notice in a new tab with the form's input kept.
5. AFTER the deploy, the browser console on `/privacy` SHALL show no CSP violation.
6. THE User's ICO self-assessment result (no fee due) SHALL be saved, and its date recorded in the last task.

### Requirement 8: Docs and close-out

#### Acceptance Criteria

1. THE FRONTEND.md §8 table SHALL list `/privacy`, and its hand-off list SHALL drop "the privacy notice and the ICO
   fee check".
2. THE FRONTEND.md "Known limits" line about `help@` SHALL stay as S16 leaves it.
3. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S18 done with any scope changes, and record that S11 waits for it.
4. THE Verify_Command summary SHALL be pasted into the last task.
