# Design Document: 15-buy-me-a-coffee

> **Status:** draft 2 (2026-12-30), gate 1 answered; see [Gate 1 answers](#gate-1-answers). The link moves from the
> Account_Page to Home, in the same card as the share button. One question is still open (Q6, the public footer);
> `requirements.md` and `tasks.md` use its recommended answer.

## Overview

CourtPing is free and has no way for a happy user to say thanks with money. S15 adds a "Buy me a coffee" link to
`https://buymeacoffee.com/courtping` in two places:

1. **Home's share card** (`Share` in `features/home/HomeScreen.tsx`). The card that today reads "Know someone who
   plays? [Share CourtPing]" gets a second row, "Like CourtPing? [Buy me a coffee]", so both ways of helping
   CourtPing sit together. Home is where a signed-in user lands, so it's where they'll see it.
2. **The public footer** (`features/landing/PublicFooter.tsx`), as a text line under the support address, on the
   Landing_Page, every auth screen and Not Found.

The link is an ordinary `<a>` that opens Buy Me a Coffee in a new tab with `rel="noopener noreferrer"`, as the
booking links do. On Home it's styled as a secondary button to match "Share CourtPing"; in the footer it's a text link
to match the support address. No Buy Me a Coffee script, widget or image is loaded, so the CSP, the bundle checks and
FRONTEND.md D16 ("no analytics or third-party script") don't change. There is no backend or infrastructure change; the
new build reaches dev through the existing `TennisDev-App` web content deploy.

## Gate 1 answers

| Q | Question | Your answer | What the design does |
|---|---|---|---|
| Q1 | Where does the link go? | "On the home screen, same container as share CourtPing, we could combine them maybe" | Home's share card gets a second row (D5). The Account_Page is dropped: a second signed-in place adds nothing once Home has it. The public footer stays, pending Q6. |
| Q2 | The words | "Wording is good" | `Like CourtPing?` beside the `Buy me a coffee` link, in both places. |
| Q3 | Same tab or new tab? | Recommended answer taken | New tab, `rel="noopener noreferrer"`, "(opens in a new tab)" for screen readers. |
| Q4 | Plain link or Buy Me a Coffee's button? | Recommended answer taken | A plain anchor, no Buy Me a Coffee asset (D3). |
| Q5 | Order | Recommended answer taken | Its own branch from `main`. |
| Q6 | **Open.** Keep the link in the public footer too? | (a) Yes, a text line under the support address. (b) No, Home only. | **Recommended (a).** People who already use CourtPing also land on the public pages: signed out, or opening a shared link. It costs one line. If you choose (b), drop R1 and tasks 2 and 4. |

## Scope

- **Home's share card.** `Share` keeps its card and its first row unchanged. A second row below it, divided by the
  card's line colour, holds the text `Like CourtPing?` and the link, laid out like the first row (text left, control
  right, wrapping on narrow phones). The link has the secondary button style, so the two controls look alike.
- **Public footer.** A third paragraph, after the support address: `Like CourtPing? ` then the link, then `.`, in the
  support link's text style.
- **The link, in both places.** `href` exactly `https://buymeacoffee.com/courtping`, `target="_blank"`,
  `rel="noopener noreferrer"`, visible text `Buy me a coffee`, and an `sr-only` ` (opens in a new tab)`, so its
  accessible name is `Buy me a coffee (opens in a new tab)`.
- **Tests.** Component tests for both places, and a build test that the prerendered `dist/index.html` holds the link
  in its footer, so it shows before the JS loads.
- **Dev deploy** of `TennisDev-App` (web content only) and a manual check on the dev site.
- **Docs:** FRONTEND.md §8 (the `/` and `/home` rows) and §10 ("Links"), SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- The Account_Page (Q1).
- Any Buy Me a Coffee script, widget, iframe, image or font.
- A signed-in nav item, a landing page section or a change to the FAQ.
- The alert and welcome emails; JSON-LD in `features/landing/structuredData.ts`.
- Analytics or click counting. Buy Me a Coffee's own dashboard shows visits and supporters.
- Anything under `backend/`, `infrastructure/`, `packages/` or `legacy/`.
- Setting up or changing the Buy Me a Coffee page itself (you own it).

## Must not change

- The share behaviour (S10 R17.8, D40): "Know someone who plays?", the "Share CourtPing" / "Copy link" button, the
  Web Share call, the clipboard fallback and its toasts. The existing R17.8 tests pass unedited.
- The order of Home's sections: status card, week, latest alert, then the share card last.
- The CSP (`contentSecurityPolicy` in `infrastructure/lib/constructs/webContent.ts`) and its tests.
- FRONTEND.md D16: no third-party script.
- The footer's existing two lines, word for word.
- `frontend/package.json` dependencies, and the size budgets in `scripts/checks/sizeBudget.ts`.
- The route tree, the route manifest and `frontend/src/content/landing.ts`.
- Every resource in `TennisDev-App` except the source assets of `WebHosting`'s `AssetsDeployment` (the hashed JS)
  and `EntryDeployment` (the HTML); every `TennisProd-*` stack.

## References

- S10 R17.8 and design D40 (`.kiro/specs/10-frontend-app/`): the share button this card already holds.
- S10 R19.2: the footer's support address, which the footer line sits under.
- FRONTEND.md §8 Screens, §10 Security ("Links", "Other"), §3 layer rules (features don't import each other).
- `HomeScreen.tsx`'s "Book on Better" anchor: the existing new-tab link styled with `buttonClasses("secondary", …)`.

## Confirmed facts

Checked against the code on 2026-12-30:

- `Share` renders one `Card` (`flex flex-wrap items-center justify-between gap-3`) holding a `<p>` and a secondary
  `Button`, and is the last section in `HomeScreen`.
- The R17.8 tests find the card by the text "Know someone who plays?" and the button by its name, so a second row in
  the card doesn't affect them.
- `HomeScreen.tsx` already imports `buttonClasses` and renders new-tab anchors with `rel="noopener noreferrer"`.
- `PublicFooter` renders inside `PublicLayout`, after `<main>`, for `/`, the five auth routes and `*` (Not Found).
- The CSP has no `navigate-to` (browsers dropped it), so a link to another origin isn't restricted by it.
- `test/build/publicPages.property.test.ts` checks only links on the Prod_Origin, so an external link doesn't trip it.
- `test/build/prerender.test.ts` looks for `/sign-up` and `/sign-in` inside `main a[href]`; the footer is outside
  `<main>`, so that check is unaffected.

## Architecture

No new module, component or dependency.

**Home** (`features/home/HomeScreen.tsx`):

```tsx
const COFFEE_URL = "https://buymeacoffee.com/courtping";

// The card's two ways to help CourtPing: tell a friend, or buy a coffee (S15 D5).
<Card className="flex flex-col gap-3">
  <div className="flex flex-wrap items-center justify-between gap-3">
    <p className="font-semibold text-ink">Know someone who plays?</p>
    <Button variant="secondary" onPress={() => void share()}>
      {canShare ? "Share CourtPing" : "Copy link"}
    </Button>
  </div>
  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
    <p className="font-semibold text-ink">Like CourtPing?</p>
    {/* A plain anchor, as the booking links: another origin, so the router has no part in it. A new tab gets no
        window.opener and no Referer. */}
    <a href={COFFEE_URL} target="_blank" rel="noopener noreferrer" className={buttonClasses("secondary")}>
      Buy me a coffee<span className="sr-only"> (opens in a new tab)</span>
    </a>
  </div>
</Card>
```

**Public footer** (`features/landing/PublicFooter.tsx`):

```tsx
export const COFFEE_URL: string = "https://buymeacoffee.com/courtping";

<p>
  Like CourtPing?{" "}
  <a href={COFFEE_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-grass underline">
    Buy me a coffee<span className="sr-only"> (opens in a new tab)</span>
  </a>
  .
</p>
```

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | A plain anchor, not React Aria's `Link` or `LinkButton`. | The booking links and the support `mailto:` link are plain anchors for the same reason: the router plays no part in another origin. |
| D2 | The URL is a constant in each of the two features, and both tests pin the exact string. | FRONTEND.md §3: features don't import each other (as with `SUPPORT_ADDRESS`). The tests catch the two drifting apart. |
| D3 | No Buy Me a Coffee asset of any kind. | Keeps D16 and the CSP as they are (Q4). |
| D4 | No smoke-suite case. | The jsdom and build tests cover the markup, and the manual dev check covers the real page; one link doesn't justify a Playwright case. |
| D5 | One card with two rows, rather than two cards or one row with two buttons. | Your Q1 answer. Two rows keep each prompt beside its own control; one row with two buttons would leave "Know someone who plays?" labelling both. The card stays last on Home, so nothing above it moves. |
| D6 | On Home the link looks like a secondary button; in the footer it's a text link. | Each matches its neighbour: the share button on Home, the support address in the footer. |

## Error Handling

None needed. The link makes no request from the app. If Buy Me a Coffee is down, the new tab shows their error and
CourtPing is unaffected.

## Testing Strategy

- `test/features/home/HomeScreen.test.tsx`: the card holding "Know someone who plays?" also holds "Like CourtPing?"
  and exactly one link named `Buy me a coffee (opens in a new tab)`, with the exact `href`, `target` and `rel`, after
  the share button; both with and without `navigator.share`; axe passes. The R17.8 cases are unchanged and still
  pass. Update the file's header contract comment to name the new row.
- `test/features/landing/PublicFooter.test.tsx`: for each public path (the existing list plus a Not Found path), the
  footer holds the same link after the support link; axe passes. The R19.2 case is unchanged.
- `test/build/prerender.test.ts`: `dist/index.html`'s `<footer>` holds an anchor with the exact `href`, `target` and
  `rel`.
- `npm run verify` covers lint, types, the size budgets and the build checks.

No property tests: there's no input space.

## Cost

£0. No AWS resource changes. The deploy uploads a few hundred bytes more of HTML and JS to the existing bucket.

## Deploy and evidence (gate 5)

1. You run `aws-vault exec tennis -- npx cdk diff TennisDev-App` in `infrastructure/`. It should change only the source
   assets of `AssetsDeployment` and `EntryDeployment`.
2. You run `aws-vault exec tennis -- npx cdk deploy TennisDev-App`.
3. On the dev site, signed in, on a phone (375 px) and a desktop width: `/home`'s share card shows both rows, and
   "Buy me a coffee" opens `https://buymeacoffee.com/courtping` in a new tab. "Share CourtPing" still works.
4. Signed out: the footer line shows on `/` and `/sign-in` and opens the same page in a new tab.
5. In the browser console on each page: no CSP violation.
