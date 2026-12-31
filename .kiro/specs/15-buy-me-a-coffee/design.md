# Design Document: 15-buy-me-a-coffee

> **Status:** draft 3, gate 1 answered; see [Gate 1 answers](#gate-1-answers). The link moves from the
> Account_Page to Home, in the same card as the share button. Draft 3 adds a copy update (Q7): the public pages stop
> naming Better and ClubSpark, and the affiliation FAQ item becomes "I can't see my court?". Q6 (the public footer) is answered (a). Q8 also removes the five unsupported LTA courts from the Landing_Page.

## Overview

CourtPing is free and has no way for a happy user to say thanks with money. S15 adds a "Buy me a coffee" link to
`https://buymeacoffee.com/courtping` in two places (the copy update in item 3 is separate from the link):

1. **Home's share card** (`Share` in `features/home/HomeScreen.tsx`). The card that today reads "Know someone who
   plays? [Share CourtPing]" gets a second row, "Like CourtPing? [Buy me a coffee]", so both ways of helping
   CourtPing sit together. Home is where a signed-in user lands, so it's where they'll see it.
2. **The public footer** (`features/landing/PublicFooter.tsx`), as a text line under the support address, on the
   Landing_Page, every auth screen and Not Found.

3. **Public copy.** The Landing_Page and the public footer stop naming Better and ClubSpark, and the FAQ item "Is it
   run by Better or ClubSpark?" becomes "I can't see my court?" with the answer "More courts are coming soon. Register your interest by emailing help@courtping.net." (D7, D8).
   CourtPing will add more courts, so the page shouldn't name the two booking sites it uses today.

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
| Q6 | **Answered (a), 2026-12-31.** Keep the link in the public footer too? | (a) Yes, a text line under the support address. (b) No, Home only. | **Answered (a).** People who already use CourtPing also land on the public pages: signed out, or opening a shared link. It costs one line. If you choose (b), drop R1 and tasks 2 and 4. |

| Q7 | Public copy: what changes? | "Update spec 15 to do other copy updates. I want to remove references to the providers Better and ClubSpark and have the affiliation FAQ item changed to something like, I can't see my court. More courts coming soon" | Every provider name leaves the Landing_Page copy and the footer's independence line (D7). The affiliation FAQ item is replaced (D8). Q7a below is the one point I assumed. |

| Q8 | Unsupported LTA courts on the page people sign up from | "There's copy on the sign up that still includes the LTA courts we're not currently supporting, can you add to spec 15 to remove that" | The five ClubSpark courts leave the Landing_Page's "Courts we watch" list (D9). Q8a below is the one point I assumed. |

**Q8a (assumed, say if you disagree).** The auth screens (`SignUpScreen` and the others) hold no court names. The only
place the five withheld courts (Brockwell Park, Clapham Common, Finsbury Park, Victoria Park, Wimbledon Park) are
named is `LANDING.courts`, the list on `/` that the sign-up button sits under, so I took that to be the copy you mean.
The backend already withholds them (`courts.ts`, 2026-12-31: Cloudflare challenges AWS IPs), so the list promises
alerts nobody can get. If you meant somewhere else, tell me where.

**Q7a (assumed, say if you disagree).** The footer's independence line also names GLL (Better's operator). I drop all
three names and keep "the LTA or any council": `CourtPing is independent and isn't affiliated with the LTA or any council.`
The courts' per-court `source` URLs in `landing.ts` (better.org.uk, lta.org.uk) are provenance data, not shown copy, so
they stay. The signed-in screens (the "Book on Better" button on Home and History) are out of scope; say if you want
those reworded too.

## Scope

- **Home's share card.** `Share` keeps its card and its first row unchanged. A second row below it, divided by the
  card's line colour, holds the text `Like CourtPing?` and the link, laid out like the first row (text left, control
  right, wrapping on narrow phones). The link has the secondary button style, so the two controls look alike.
- **Public footer.** A third paragraph, after the support address: `Like CourtPing? ` then the link, then `.`, in the
  support link's text style.
- **The link, in both places.** `href` exactly `https://buymeacoffee.com/courtping`, `target="_blank"`,
  `rel="noopener noreferrer"`, visible text `Buy me a coffee`, and an `sr-only` ` (opens in a new tab)`, so its
  accessible name is `Buy me a coffee (opens in a new tab)`.
- **Landing copy** (`frontend/src/content/landing.ts`), exact new text:
  - `description`: `Free email alerts when a tennis court opens up across London. Pick your times; we watch the bookings.`
  - `lede`: `Pick your courts and times. CourtPing watches the bookings and emails you when a court comes free.`
  - step 3 `text`: `When a court opens up at one of your times, we email you a link to book it.`
  - `courtsIntro`: `CourtPing watches these courts.`
  - `sampleAlert.bookLabel`: `Book now`
  - FAQ "Is it free?" answer: `Yes. CourtPing costs nothing to use. You pay only for a court you book.`
  - FAQ "Does it book for me?" answer: `No. The email links to the court's booking page, and you book it there yourself.`
  - FAQ "Is it run by Better or ClubSpark?" is replaced by question `I can't see my court?`, answer
    `More courts are coming soon. Register your interest by emailing help@courtping.net.`, with `source` this spec's requirements (R7) and `checked` the date of the edit.
  - FAQ "When do new slots appear?" answer: `Courts often release the next day's slots at 10pm, and they also come free when someone cancels. CourtPing checks every 15 minutes from 7am to midnight, and more often just after 10pm.`
  - The FAQ stays four items, in the same order.
- **Landing courts** (`landing.ts`): remove the five ClubSpark entries (`brockwell-park-tennis`,
  `clapham-common-tennis`, `finsbury-park-tennis`, `victoria-park-tennis`, `wimbledon-park-tennis`) from `COURTS`, and
  the `CLUBSPARK_CHECKED` constant and its "nobody has checked them" comment that go with them. The list is the three
  Better courts, as the backend catalogue is. Leave a one-line comment pointing at `courts.ts`'s "Withheld" note, so
  whoever restores the backend courts restores these (their LTA Play `source` URLs are in git history and in
  `docs/reference/CLUBSPARK_EXPANSION_NOTES.md`).
- **Footer independence line** (`INDEPENDENCE_LINE` in `PublicFooter.tsx`): `CourtPing is independent and isn't affiliated with the LTA or any council.`
- **Tests.** Component tests for both places, and a build test that the prerendered `dist/index.html` holds the link
  in its footer, so it shows before the JS loads.
- **Dev deploy** of `TennisDev-App` (web content only) and a manual check on the dev site.
- **Docs:** FRONTEND.md §8 (the `/` and `/home` rows) and §10 ("Links"), SPEC_IMPLEMENTATION_PLAN.md.

## Out of scope

- The Account_Page (Q1).
- Any Buy Me a Coffee script, widget, iframe, image or font.
- A signed-in nav item or a landing page section. (The FAQ changes only as listed under Scope.)
- Restoring the five ClubSpark courts on the backend or the page. That waits for Clubspark's Cloudflare rule.
- Provider names on signed-in screens (Home's and History's "Book on Better" button) and in the alert and welcome emails.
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
- The footer's support-address paragraph, word for word. The independence line changes only as listed under Scope.
- `frontend/package.json` dependencies, and the size budgets in `scripts/checks/sizeBudget.ts`.
- The route tree and the route manifest.
- `landing.ts`'s shape, its court list, each court's `source`, and the rule that every FAQ item has a `source` and `checked` (S10 R20.6).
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
| D7 | Remove provider names from the copy rather than reword them to "the booking site". | More courts are coming, and they may use other booking sites. A page that names none stays true as courts are added. |
| D8 | Replace the affiliation FAQ item instead of rewording it. | Your Q7 answer. With no provider named, "Is it run by …?" has nothing to ask. "I can't see my court?" answers a question visitors will have while the list is partial. The independence statement stays in the footer, so S10 R20.9 still holds. |
| D9 | Delete the five landing entries rather than comment them out, and drop the drift test's `withheld` filter. | The landing list must match the backend catalogue exactly (S10 R20.7). The test's `withheld` list exists only to excuse these five, so with them gone the plain "exactly the catalogue's courts" check applies again. When the courts return, the same test makes the backend and the page change together. |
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
- `test/features/landing/LandingPage.test.tsx`: update `FAQ_QUESTIONS` and `INDEPENDENCE_LINE` to the new text, and add
  `S15 R7`: the page's visible text, the footer, `<title>` and meta description match none of `/better|clubspark|gll/i`.
  The existing R20.9 "no Better logo" case is unchanged. `PublicFooter.test.tsx` gets the same new
  `INDEPENDENCE_LINE`.
- `test/content/landing.drift.test.ts`: remove the `withheld` list and its filter, so `LANDING.courts` must equal the
  backend catalogue's courts exactly (ID and name, in order), and update the comment above it. Its provenance checks
  stay, and the new FAQ item needs a `source` that exists in the repository and a `checked` date that isn't in the
  future.
- `test/features/landing/LandingPage.test.tsx`: `S15 R8`: the "Courts we watch" section lists exactly the backend
  catalogue's courts and none of the five names above.
- `test/build/prerender.test.ts`: `dist/index.html` holds no `better`, `clubspark` or `gll` in its visible text.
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
   On `/`, "Courts we watch" lists only the three Better courts, no provider name appears, and the FAQ shows "I can't see my court?" with its answer.
5. In the browser console on each page: no CSP violation.
