# Implementation Plan: 15-buy-me-a-coffee

## Overview

S15 is built in TypeScript (strict), in this order: Home's share card (task 2), the public footer (task 3), the
prerendered page (task 4), a checkpoint (task 5), the dev deploy and evidence (tasks 6–7), and docs (task 8).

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

- [ ] 1. Starting point
  - Confirm `spec/15-buy-me-a-coffee` is branched from `main`, and that Q6 is answered
  - Check design "Confirmed facts" against the code, and record any difference here. If one changes the design, stop
    and ask before task 2
  - Run `npm run verify` and paste its summary as the baseline
  - _Requirements: 2.3, 4.3_

- [ ] 2. Home's share card
  - [ ] 2.1 Write failing tests
    - `frontend/test/features/home/HomeScreen.test.tsx`: `S15 R2.1–R2.4, R3.1–R3.3, R3.5`. With and without
      `navigator.share`: the card holding "Know someone who plays?" also holds "Like CourtPing?" and exactly one link
      named `Buy me a coffee (opens in a new tab)`, with `href` the Coffee_URL, `target="_blank"` and
      `rel="noopener noreferrer"`; the link follows the share button in document order; the card follows the
      "Latest alert" region; axe passes
    - Add the Coffee_Row to the file's header contract comment (this sub-task's one edit to existing text)
    - The `R17.8` cases are unchanged
    - Run the file: only the new cases fail
    - _Requirements: 2.1–2.4, 3.1–3.3, 3.5_
  - [ ] 2.2 Implement
    - `frontend/src/features/home/HomeScreen.tsx`: `COFFEE_URL`, and `Share`'s card as two rows as in design
      "Architecture", with the "why" comments (D1, D5). Update the file's header comment, which lists "a share
      button", to name the coffee link
    - Run the whole file: the R17.8 cases and the new cases pass
    - _Requirements: 2.1–2.4, 3.1–3.3_

- [ ] 3. The public footer
  - [ ] 3.1 Write failing tests
    - `frontend/test/features/landing/PublicFooter.test.tsx`: `S15 R1.1–R1.3, R3.1–R3.5`. For each Public_Page (the
      existing `PUBLIC_SCREENS` plus a Not Found path such as `/no-such-page`), the footer holds exactly one link named
      `Buy me a coffee (opens in a new tab)` with the exact `href`, `target` and `rel`; the Coffee_Line's text is
      exact; it follows the support link in document order; the independence line and support paragraph are
      unchanged; axe passes
    - The existing `R19.2` case is unchanged
    - Run the file: only the new cases fail
    - _Requirements: 1.1–1.3, 3.1–3.5_
  - [ ] 3.2 Implement
    - `frontend/src/features/landing/PublicFooter.tsx`: its own `COFFEE_URL` (D2) and the Coffee_Line as in design
      "Architecture"
    - _Requirements: 1.1–1.3, 3.1–3.4_

- [ ] 4. The prerendered Landing_Page
  - [ ] 4.1 Write a failing test
    - `frontend/test/build/prerender.test.ts`: `S15 R1.4`. `dist/index.html`'s `<footer>` holds one anchor with
      `href` the Coffee_URL, `target="_blank"` and `rel="noopener noreferrer"`
    - Run it against the current `dist` (built without S15): it fails. Then `npm run build -w frontend` and run it
      again: it passes
    - _Requirements: 1.4_

- [ ] 5. Checkpoint
  - Run `npm run verify` and paste its summary, including the size check's printed sizes
  - `git status --short backend infrastructure packages legacy frontend/package.json frontend/src/features/account`
    is empty (R4.1, R4.3–R4.5)
  - `grep -ri buymeacoffee frontend/src` finds only the two `COFFEE_URL` constants (R4.2)
  - _Requirements: 4.1–4.5, 5.1_

- [ ] 6. Dev deploy (gate 5, USER-RUN)
  - You run, after reading the agent's summary of the expected diff:
    - `aws-vault exec tennis -- npx cdk diff TennisDev-App` in `infrastructure/`. The agent checks it changes only
      the source assets of `AssetsDeployment` and `EntryDeployment` (R5.2)
    - `aws-vault exec tennis -- npx cdk deploy TennisDev-App`
  - _Requirements: 5.1, 5.2_

- [ ] 7. Dev evidence (USER-RUN, the agent checks)
  - Signed in, on `/home`: screenshots of the share card at 375 px and at desktop width; confirm "Buy me a coffee"
    opens `https://buymeacoffee.com/courtping` in a new tab (R5.3), and "Share CourtPing" or "Copy link" still works
    (R5.4)
  - Signed out, on `/` and `/sign-in`: a screenshot of the footer, and confirm its link opens the same page in a new
    tab (R5.5)
  - The browser console on each page shows no CSP violation (R5.6)
  - _Requirements: 5.3–5.6_

- [ ] 8. Update docs and close out
  - FRONTEND.md §8 `/` and `/home` rows (R6.1); §10 "Links" bullet (R6.2)
  - SPEC_IMPLEMENTATION_PLAN.md: S15 done, with any scope changes (R6.3)
  - Check the steering and the other architecture docs need no change
  - Run `npm run verify` and paste its summary here (R6.4)
  - Run `spec-reviewer` over the S15 branch and record its verdict
  - _Requirements: 6.1–6.4_
