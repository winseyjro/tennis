# Requirements Document

## Introduction

S15 (`15-buy-me-a-coffee`) adds a "Buy me a coffee" link to `https://buymeacoffee.com/courtping` in Home's share
card and in the public footer. It is a plain link that opens in a new tab; no Buy Me a Coffee script, widget or image
is loaded. It also updates the public copy so it no longer names Better or ClubSpark (Requirement 7), and drops the five
unsupported ClubSpark courts from the Landing_Page's list (Requirement 8).

The scope comes from [design.md](./design.md) (draft 3). Requirement 1 depends on the
open Q6 and is dropped if you choose Home only. Criterion IDs are written `R<n>.<m>`. S15 touches no access pattern.

## Glossary

- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.
- **Agent**: the Kiro task agent that implements this spec. It never runs `aws-vault exec` and never deploys
  `TennisProd-*`.
- **Coffee_URL**: `https://buymeacoffee.com/courtping`, exactly.
- **Coffee_Link**: an `<a>` element with `href` the Coffee_URL, `target="_blank"`, `rel="noopener noreferrer"`,
  visible text `Buy me a coffee` and accessible name `Buy me a coffee (opens in a new tab)`.
- **Share_Card**: the card on Home that holds "Know someone who plays?" and the share button (S10 R17.8).
- **Share_Row**: the Share_Card's first row: "Know someone who plays?" and the "Share CourtPing" or "Copy link"
  button.
- **Coffee_Row**: the Share_Card's second row: the text `Like CourtPing?` and one Coffee_Link.
- **Coffee_Line**: a footer paragraph whose text is `Like CourtPing? Buy me a coffee (opens in a new tab).`, holding
  one Coffee_Link.
- **Public_Footer**: `PublicFooter`, the `<footer>` (contentinfo landmark) of every page under `PublicLayout`.
- **Public_Page**: `/`, `/sign-in`, `/sign-up`, `/confirm`, `/forgot-password`, `/reset-password` and Not Found.
- **Provider_Name**: any of `Better`, `ClubSpark` or `GLL`, in any letter case.
- **Public_Copy**: the text of `LANDING` in `frontend/src/content/landing.ts` and `INDEPENDENCE_LINE` in
  `PublicFooter.tsx`, as shown on the Public_Pages and in the prerendered `dist/index.html`.
- **Verify_Command**: `npm run verify`.

## Requirements

### Requirement 1: The link in the public footer

**User Story:** As someone who uses CourtPing and is on a public page, I want an easy way to say thanks, so I can
support it.

#### Acceptance Criteria

1. THE Public_Footer SHALL show the Coffee_Line on every Public_Page.
2. THE Coffee_Line SHALL come after the support address paragraph in the Public_Footer.
3. THE Public_Footer SHALL keep its support address paragraph word for word, and its independence line SHALL read as
   Requirement 7.2 says.
4. THE prerendered `dist/index.html` SHALL hold the Coffee_Link inside its `<footer>`, so it shows before the JS loads.

### Requirement 2: The link in Home's share card

**User Story:** As a signed-in user who's got a court through CourtPing, I want to find the link where I already see
the share button, so I can support CourtPing in the same place I'd tell a friend about it.

#### Acceptance Criteria

1. THE Share_Card SHALL hold the Coffee_Row after the Share_Row, whether or not the browser has `navigator.share`.
2. THE Share_Card SHALL hold exactly one Coffee_Link, styled as a secondary button (`buttonClasses("secondary")`).
3. THE Share_Row's text, button and behaviour SHALL be unchanged, and the existing R17.8 tests SHALL pass unedited.
4. THE Share_Card SHALL stay the last section on Home, after the latest alert.

### Requirement 3: The link is safe and accessible

#### Acceptance Criteria

1. THE Coffee_Link SHALL open the Coffee_URL in a new tab with no `window.opener` and no Referer
   (`rel="noopener noreferrer"`).
2. THE Coffee_Link SHALL be a plain anchor, not routed through the app's router.
3. WHEN a screen-reader user reaches the Coffee_Link, THE Coffee_Link SHALL announce that it opens in a new tab.
4. THE Coffee_Link in the Public_Footer SHALL use the support link's style (`font-semibold text-grass underline`).
5. THE Public_Pages and Home SHALL pass axe with the Coffee_Link shown.

### Requirement 4: Nothing else changes

#### Acceptance Criteria

1. THE Content-Security-Policy and `infrastructure/` SHALL be unchanged.
2. THE frontend SHALL load no script, image, font or frame from Buy Me a Coffee.
3. `frontend/package.json` and the size budgets SHALL be unchanged, and the build's size check SHALL pass.
4. THE Account_Page SHALL be unchanged.
5. THE Repository SHALL have no change under `backend/`, `infrastructure/`, `packages/` or `legacy/`.
6. Nothing SHALL be deployed to `TennisProd-*` or `TennisNotifierStack`.

### Requirement 7: Public copy names no provider

**User Story:** As the owner, I want the public pages to name no booking provider, so the copy stays true as CourtPing
adds courts on other sites.

#### Acceptance Criteria

1. THE Public_Copy SHALL contain no Provider_Name, apart from each court's `source` URL, which is provenance and not
   shown.
2. THE Public_Footer's independence line SHALL read `CourtPing is independent and isn't affiliated with the LTA or any
   council.`
3. THE Landing_Page's FAQ SHALL hold four items in this order: "Is it free?", "Does it book for me?", "I can't see my
   court?", "When do new slots appear?".
4. THE FAQ item "I can't see my court?" SHALL answer `More courts are coming soon. Register your interest by emailing help@courtping.net.`, replacing "Is it run by Better or
   ClubSpark?".
5. EVERY FAQ item, including the new one, SHALL keep a `source` that exists in the repository and a `checked` date that
   is a real date no later than today (S10 R20.6).
6. THE `<title>`, meta description and prerendered `dist/index.html` SHALL contain no Provider_Name in their visible
   text.
7. THE signed-in screens and the emails SHALL be unchanged.
8. THE exact new text SHALL be as design.md "Scope" lists it.

### Requirement 8: The Landing_Page lists only courts CourtPing watches

**User Story:** As a visitor, I want the page I sign up from to list only courts I can get alerts for, so I don't
sign up expecting a court that isn't covered.

#### Acceptance Criteria

1. THE Landing_Page's "Courts we watch" section SHALL list exactly the courts in the backend catalogue
   (`backend/src/domain/courts/courts.ts`), by ID and display name, in catalogue order.
2. THE Landing_Page SHALL NOT name Brockwell Park, Clapham Common, Finsbury Park, Victoria Park or Wimbledon Park
   Tennis.
3. THE Landing_Page's drift test SHALL hold the list to the catalogue with no exemption list.
4. THE court entries' `source` and `checked` rule (S10 R20.6) SHALL still hold for the remaining courts.
5. THE backend catalogue SHALL be unchanged.

### Requirement 5: Dev deploy and evidence (gate 5)

#### Acceptance Criteria

1. BEFORE any deploy, THE Verify_Command SHALL pass.
2. THE `cdk diff` for `TennisDev-App` SHALL change only the source assets of `AssetsDeployment` and
   `EntryDeployment`.
3. AFTER the deploy, on the dev site signed in, the Share_Card SHALL show both rows at 375 px and at desktop width,
   and the Coffee_Link SHALL open the Coffee_URL in a new tab.
4. AFTER the deploy, the share button SHALL still share or copy `https://courtping.net/`.
5. AFTER the deploy, on the dev site signed out, the Landing_Page SHALL show no Provider_Name and the new FAQ item,
   and the Coffee_Line SHALL show in the footer of `/` and `/sign-in`, and
   its link SHALL open the Coffee_URL in a new tab.
6. AFTER the deploy, the browser console on those pages SHALL show no CSP violation.

### Requirement 6: Docs and close-out

#### Acceptance Criteria

1. THE FRONTEND.md §8 rows for `/` and `/home` SHALL mention the Coffee_Link.
2. THE FRONTEND.md §10 "Links" bullet SHALL describe the Coffee_Link's `target` and `rel`.
3. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S15 done with any scope changes.
4. THE Verify_Command summary SHALL be pasted into the last task.
