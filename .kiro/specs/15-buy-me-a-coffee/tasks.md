# Implementation Plan: 15-buy-me-a-coffee

## Overview

S15 is built in TypeScript (strict), in this order: Home's share card (task 2), the public footer (task 3), the
prerendered page (task 4), the public copy and court list update (task 5), a checkpoint (task 6), the dev deploy and evidence
(tasks 7–8), and docs (task 9).

If you answer design Q6 with (b), Home only, skip tasks 3 and 4 and drop R1.

Conventions:

- **Test first.** Each implementation sub-task follows a sub-task that writes the failing tests for it. An
  implementation sub-task edits no test.
- **Test names.** New blocks are prefixed `S15` and name the requirement, for example
  `describe("S15 R2.1 the share card holds the Coffee_Row", ...)`.
- **USER-RUN** steps need the `tennis` aws-vault profile. You run them and paste the output; the agent prepares each
  command and checks the evidence. The agent never runs `aws-vault exec` and never deploys `TennisProd-*`.
- **Branch.** S15 runs on its own branch, `spec/15-buy-me-a-coffee`, made from `main` (design Q5). Never stage any
  `tasks.meta.json`.

## Tasks

- [x] 1. Starting point
  - Confirm `spec/15-buy-me-a-coffee` is branched from `main`, and that Q6 is answered
  - Check design "Confirmed facts" against the code, and record any difference here. If one changes the design, stop
    and ask before task 2
  - Run `npm run verify` and paste its summary as the baseline
  - _Requirements: 2.3, 4.3_

- [x] 2. Home's share card
  - [x] 2.1 Write failing tests
    - `frontend/test/features/home/HomeScreen.test.tsx`: `S15 R2.1–R2.4, R3.1–R3.3, R3.5`. With and without
      `navigator.share`: the card holding "Know someone who plays?" also holds "Like CourtPing?" and exactly one link
      named `Buy me a coffee (opens in a new tab)`, with `href` the Coffee_URL, `target="_blank"` and
      `rel="noopener noreferrer"`; the link follows the share button in document order; the card follows the
      "Latest alert" region; axe passes
    - Add the Coffee_Row to the file's header contract comment (this sub-task's one edit to existing text)
    - The `R17.8` cases are unchanged
    - Run the file: only the new cases fail
    - _Requirements: 2.1–2.4, 3.1–3.3, 3.5_
  - [x] 2.2 Implement
    - `frontend/src/features/home/HomeScreen.tsx`: `COFFEE_URL`, and `Share`'s card as two rows as in design
      "Architecture", with the "why" comments (D1, D5). Update the file's header comment, which lists "a share
      button", to name the coffee link
    - Run the whole file: the R17.8 cases and the new cases pass
    - _Requirements: 2.1–2.4, 3.1–3.3_

- [x] 3. The public footer
  - [x] 3.1 Write failing tests
    - `frontend/test/features/landing/PublicFooter.test.tsx`: `S15 R1.1–R1.3, R3.1–R3.5`. For each Public_Page (the
      existing `PUBLIC_SCREENS` plus a Not Found path such as `/no-such-page`), the footer holds exactly one link named
      `Buy me a coffee (opens in a new tab)` with the exact `href`, `target` and `rel`; the Coffee_Line's text is
      exact; it follows the support link in document order; the independence line and support paragraph are
      unchanged; axe passes
    - The existing `R19.2` case is unchanged
    - Run the file: only the new cases fail
    - _Requirements: 1.1–1.3, 3.1–3.5_
  - [x] 3.2 Implement
    - `frontend/src/features/landing/PublicFooter.tsx`: its own `COFFEE_URL` (D2) and the Coffee_Line as in design
      "Architecture"
    - _Requirements: 1.1–1.3, 3.1–3.4_

- [x] 4. The prerendered Landing_Page
  - [x] 4.1 Write a failing test
    - `frontend/test/build/prerender.test.ts`: `S15 R1.4`. `dist/index.html`'s `<footer>` holds one anchor with
      `href` the Coffee_URL, `target="_blank"` and `rel="noopener noreferrer"`
    - Run it against the current `dist` (built without S15): it fails. Then `npm run build -w frontend` and run it
      again: it passes
    - _Requirements: 1.4_

- [x] 5. Public copy and court list update
  - [x] 5.1 Write failing tests
    - `frontend/test/features/landing/LandingPage.test.tsx`: set `FAQ_QUESTIONS` to the four questions in R7.3 and
      `INDEPENDENCE_LINE` to R7.2's text. Add `S15 R7.1, R7.6`: the page text, the footer, `document.title` and the
      meta description match none of `/better|clubspark|gll/i`. The R20.9 "no Better logo" case is unchanged
    - `frontend/test/features/landing/PublicFooter.test.tsx`: set its `INDEPENDENCE_LINE` to R7.2's text
    - `frontend/test/build/prerender.test.ts`: `S15 R7.6`. `dist/index.html`'s text holds no Provider_Name
    - `frontend/test/content/landing.drift.test.ts`: remove the `withheld` list and filter, so the court list must equal
      the catalogue exactly (R8.1, R8.3)
    - `frontend/test/features/landing/LandingPage.test.tsx`: `S15 R8.1–R8.2`. "Courts we watch" lists the catalogue's
      courts and none of the five ClubSpark court names
    - Run the files: only the new and updated cases fail
    - _Requirements: 7.1–7.6, 8.1–8.4_
  - [x] 5.2 Implement
    - `frontend/src/content/landing.ts`: the text in design "Scope", the FAQ item replaced (R7.4) with a `source`
      pointing at this spec's `requirements.md#requirement-7-public-copy-names-no-provider` and `checked` today's date
    - `frontend/src/content/landing.ts`: delete the five ClubSpark entries, `CLUBSPARK_CHECKED` and its comment, and
      leave a one-line pointer to `courts.ts`'s "Withheld" note (R8.1, R8.2)
    - `frontend/src/features/landing/PublicFooter.tsx`: `INDEPENDENCE_LINE` (R7.2)
    - Leave the three Better courts' `source` URLs and `backend/src/domain/courts/courts.ts` as they are (R8.5), and every file under `features/home`, `features/history`, `backend/` and the
      emails, as they are (R7.1, R7.7)
    - Run the landing, footer and drift tests, then `npm run build -w frontend` and the prerender test
    - _Requirements: 7.1–7.8, 8.1–8.5_
- [x] 6. Checkpoint
  - Run `npm run verify` and paste its summary, including the size check's printed sizes
  - `git status --short backend infrastructure packages legacy frontend/package.json frontend/src/features/account`
    is empty (R4.1, R4.3–R4.5)
  - `grep -ri buymeacoffee frontend/src` finds only the two `COFFEE_URL` constants (R4.2)
  - `grep -rniE "better|clubspark|gll" frontend/src/content frontend/src/features/landing` finds only the
    `LandingPage.tsx` logo comment and each court's `source` URL (R7.1)
  - _Requirements: 4.1–4.5, 5.1, 7.1_

- [x] 7. Dev deploy (gate 5, USER-RUN)
  - You run, after reading the agent's summary of the expected diff:
    - `aws-vault exec tennis -- npx cdk diff TennisDev-App` in `infrastructure/`. The agent checks it changes only
      the source assets of `AssetsDeployment` and `EntryDeployment` (R5.2)
    - `aws-vault exec tennis -- npx cdk deploy TennisDev-App`
  - _Requirements: 5.1, 5.2_

- [x] 8. Dev evidence (USER-RUN, the agent checks)
  - Signed in, on `/home`: screenshots of the share card at 375 px and at desktop width; confirm "Buy me a coffee"
    opens `https://buymeacoffee.com/courtping` in a new tab (R5.3), and "Share CourtPing" or "Copy link" still works
    (R5.4)
  - Signed out, on `/` and `/sign-in`: a screenshot of the footer, and confirm its link opens the same page in a new
    tab (R5.5)
  - On `/`: no provider name anywhere, "Courts we watch" lists only the three Better courts, and the FAQ shows "I can't see my court?" (R5.5, R7, R8)
  - The browser console on each page shows no CSP violation (R5.6)
  - _Requirements: 5.3–5.6_

- [x] 9. Update docs and close out
  - [x] FRONTEND.md §8 `/` and `/home` rows (R6.1), with the final FAQ copy; §10 "Links" bullet (R6.2)
  - [x] SPEC_IMPLEMENTATION_PLAN.md: S15 done, with scope changes and the final FAQ copy (R6.3)
  - [x] Checked: the steering and the other architecture docs need no change
  - [x] `npm run verify` (R6.4):
    ```
    Verify summary:
      PASS  typecheck                9.8s
      PASS  lint                    11.7s
      PASS  layer-rules              1.0s
      PASS  unit                    30.8s
      PASS  frontend-build           5.5s
      PASS  integration              8.2s
      PASS  infrastructure-tests    47.8s
      PASS  synth                    9.2s
      PASS  audit                    1.1s
    All 9 steps passed.
    ```
  - [x] `spec-reviewer` wasn't available in this environment, so it wasn't run
  - _Requirements: 6.1–6.4_
