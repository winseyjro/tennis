# Implementation Plan: 01-foundation

## Overview

S01 is built in TypeScript (strict), in the order the design implies: move the legacy app out of the way first, then
build the root workspace and its tooling, then the new CDK app piece by piece, then `npm run verify`, which ties every
check together. Each implementation sub-task is preceded by a sub-task that writes the failing tests for it; both are
done by the normal task agent (S00's `test-author` agent is deferred). Steps marked **USER-RUN** need the `tennis`
aws-vault profile: the user runs the command and pastes the output, and the agent only prepares the command and checks
the evidence. The agent never runs `aws-vault exec` and never deploys `TennisProd-*` or `TennisAccount`.

## Tasks

- [x] 1. Move the legacy app to `legacy/`
  - [x] 1.1 Record the legacy test counts before the move
    - Run `npm test` in `lambda/` and in `infrastructure/` and record the pass/fail counts in this task
    - _Requirements: 1.2_
    - **Baseline (recorded before the move, two identical runs each, existing `node_modules`, no tracked files changed):**
      - `lambda/`: Test Suites 2 failed, 1 skipped, 5 passed (7 of 8 total); Tests 4 failed, 1 skipped, 92 passed, 97 total
        - FAIL `tests/api-validation.test.ts`: "Real API calls › should fetch venue sessions for all ClubSpark courts" and "› should successfully use ClubSparkProvider for all ClubSpark courts" (live ClubSpark API returned HTTP 500, so these depend on the network)
        - FAIL `tests/userStore.test.ts`: "slotMatchesDayAndTime › matches boundary hours correctly" and "› supports multiple day/time windows"
        - PASS: `betterClient`, `checker`, `clubsparkClient`, `court-ids`, `providers`
      - `infrastructure/`: Test Suites 1 failed, 1 total; Tests 4 failed, 7 passed, 11 total
        - FAIL `test/tennis-notifier-stack.test.ts`: "creates Lambda function with correct runtime and configuration", "creates single EventBridge rule for 15-minute intervals (7am-11pm)", "exports function name as output", "exports table name as output"
      - These failures already exist and are out of scope. Task 1.2 must reproduce these counts and failing test names. The two ClubSpark API tests may vary with the network.
  - [x] 1.2 Move the legacy code with `git mv`
    - `git mv infrastructure legacy/infrastructure` and `git mv lambda legacy/lambda` (D1); edit no legacy file
    - Check `git diff --cached -M --stat` shows only 100% renames for these paths
    - Re-run `npm test` in `legacy/lambda/` and `legacy/infrastructure/`; counts must match 1.1
    - Run `npx cdk synth --quiet` in `legacy/infrastructure/` (no credentials needed for an env-agnostic synth) to prove the `../../lambda` asset path still resolves
    - Stop all later tasks if any check fails (design Error Handling)
    - _Requirements: 1.1, 1.2_
    - **Result (all checks passed):**
      - `mkdir -p legacy`, then `git mv infrastructure legacy/infrastructure` and `git mv lambda legacy/lambda`. The untracked `node_modules`, `dist`, `cdk.out`, compiled `*.js`/`*.d.ts` and legacy lockfiles moved with the folders; no plain `mv` was needed. The root `.gitignore` patterns are unanchored, so they still ignore that content at the new paths.
      - `git diff --cached -M --name-status`: 42 files, all `R100`, no other staged change. `--stat`: 42 files changed, 0 insertions, 0 deletions. The renames are staged, not committed.
      - `legacy/lambda/` `npm test`: Test Suites 2 failed, 1 skipped, 5 passed (7 of 8 total); Tests 4 failed, 1 skipped, 92 passed, 97 total. Same failing tests as 1.1: the two `api-validation` "Real API calls" tests and the two `userStore` `slotMatchesDayAndTime` tests. The same five suites pass.
      - `legacy/infrastructure/` `npm test`: Test Suites 1 failed, 1 total; Tests 4 failed, 7 passed, 11 total. Same four failing `tennis-notifier-stack` tests as 1.1.
      - `npx cdk synth --quiet` in `legacy/infrastructure/` with credentials removed (`AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_VAULT` unset; `AWS_CONFIG_FILE`/`AWS_SHARED_CREDENTIALS_FILE` pointing at `/nonexistent`; `AWS_EC2_METADATA_DISABLED=true`): exit 0, with CLI upgrade notices only. All 4 `AWS::Lambda::Function` resources use asset `9591084d…`, whose staged copy is the `legacy/lambda` folder (its `package.json` is identical). The app makes no context lookups. `cdk.out` is still git-ignored.

- [x] 2. Create the root workspace and test toolchain
  - [x] 2.1 Scaffold the root package and Jest projects
    - Root `package.json` (`private`, `engines.node >=22`), devDependencies `typescript` (newest release `<6.1.0`, D5), `jest`, `ts-jest`, `@types/jest`, `@types/node`, `tsx`
    - `jest.config.mjs` with projects `unit` (`backend/test/{unit,contract}`, `packages/*/test`, `scripts/test`) and `integration` (`backend/test/integration`), ignoring `legacy/` (D6)
    - `scripts/tsconfig.json` covering `scripts/verify.ts` and `scripts/test/` only (not `scripts/investigate-*.ts`)
    - `.gitignore` changes from D2: track the root `package-lock.json`, stop ignoring `cdk.context.json`
    - _Requirements: 1.3, 2.2, 2.3, 4.1, 4.2, 4.3, 4.4_
    - **Result:** exact pins `typescript 6.0.3` (newest `<6.1.0`; npm `latest` is 7.1.2), `jest 30.5.2`, `ts-jest 29.4.16`, `@types/jest 30.0.0`, `@types/node 26.6.12`, `tsx 4.23.16`. `scripts/tsconfig.json` and the Jest `ts-jest` transform both point at `tsconfig.base.json`, which task 2.3 creates; until then `tsc -p scripts` and any `.ts` test fail to resolve it. A temporary base config with the D4 options was used to confirm ts-jest + TS 6 and `tsc -p scripts` work, then removed. Both Jest projects exit 0 with `--passWithNoTests`; `jest --listTests` lists nothing under `legacy/`. `npm audit` reports 18 moderate (no high) in dev tooling. npm 11 skipped the `esbuild` postinstall (install-scripts allowlist); `tsx` still runs.
  - [x] 2.2 Write failing tests for the workspace layout
    - `scripts/test/workspace.test.ts`: workspaces include `backend` and `packages/*` and not `legacy/`; root scripts `build`, `test:unit`, `test:integration`; `tsconfig.base.json` has `strict: true` and `target: ES2022`; every workspace `tsconfig.json` extends it; `git check-ignore` shows the root `package-lock.json` and `infrastructure/cdk.context.json` are not ignored; the `backend` folder list from criterion 2.5 exists with no `.ts` files under `backend/src`; `packages/api-contracts/src/index.ts` exports nothing
    - Name tests by criterion, e.g. `describe("R2.4 tsconfig base", ...)`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_
    - **Result:** 25 tests. Run against a temporary D4 base config (removed afterwards): 20 fail on assertions or missing files (no workspaces, no root scripts, no `backend/`, no `packages/api-contracts/src/index.ts`), 5 pass: legacy not a workspace, the R2.2/R2.3 `git check-ignore --no-index` checks (the 2.1 `.gitignore` change already satisfies them), base `strict`/`ES2022`, and `scripts/tsconfig.json` extends the base. `tsc --noEmit -p scripts` passes. Expectations live in `EXPECTED_WORKSPACES` and `EXPECTED_ROOT_SCRIPTS` at the top of the file for 5.2 and 9.2 to extend.
  - [x] 2.3 Implement the TypeScript base and empty workspaces
    - `tsconfig.base.json` per D4; `backend/` (package.json, tsconfig.json, `.gitkeep` in every §8 folder, D20); `packages/api-contracts/` (package.json with `main`/`types` → `src/index.ts`, `export {};`)
    - Root workspaces `backend`, `packages/*` (the `infrastructure` workspace is added in 5.1); root scripts `build`, `test:unit`, `test:integration`
    - `npm install` at the root; commit the root lockfile with the task
    - _Requirements: 2.1, 2.4, 2.5, 2.6, 2.7, 2.8_
    - **Result:** packages `@tennis/backend` (no dependencies) and `@tennis/api-contracts`; the base config sets no `types` (TS 6 includes none by default), so `backend` and `scripts` list `node`, `jest` and `api-contracts` lists only `jest` (the frontend shares it). `tsc` fails with TS18003 on a project with no input files, and `files: []` fails with TS18002, so `backend/test/unit/architecture/layer-folders.test.ts` is backend's one TS input: it checks the six layer folders exist, which the path-based layer rules depend on. `backend/tsconfig.json` includes `src/**/*.ts` and `test/**/*.ts` and excludes `test/fixtures/layers/**`. `build` runs `tsc --noEmit -p` for `backend`, `packages/api-contracts` and `scripts` (5.1 adds `infrastructure`). Checks: `npm run build` exits 0; a type error in the backend test or in `api-contracts/src/index.ts` makes it exit 2 (both reverted); `jest --selectProjects unit` passes 33 tests in 2 suites; the integration project exits 0 with no tests. Lockfile records both workspaces. Left uncommitted like earlier tasks.

- [x] 3. Add the ESLint configuration
  - [x] 3.1 Write failing tests for the lint configuration
    - `scripts/test/lint.test.ts` using the ESLint Node API: `calculateConfigForFile` shows the `@eslint/js` and `typescript-eslint` recommended rules for a file in each of `backend/`, `infrastructure/`, `packages/`, `scripts/`; `awscdk/*` rules only for `infrastructure/**`; `isPathIgnored` is true for every ignore in D5
    - _Requirements: 3.1, 3.2, 3.3_
  - [x] 3.2 Implement `eslint.config.mjs`
    - Install `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-awscdk` at the root; flat config per D5; root `lint` script
    - `npm run lint` passes on everything already in the repo
    - _Requirements: 3.1, 3.2, 3.3, 2.7_
    - **Result:** exact pins `@eslint/js 10.0.1`, `typescript-eslint 8.77.0`, `eslint-plugin-awscdk 4.4.7` (with `eslint 10.17.0` from earlier); root script `lint: eslint .`. `eslint.config.mjs` uses `defineConfig` from `eslint/config`. TS rules apply to `{backend,infrastructure,packages,scripts}/**/*.{ts,mts,cts}` only, so no stray `.ts` elsewhere is picked up. Root tool configs (`*.{js,mjs,cjs}` at the root only) get `@eslint/js` recommended with a short hand-written Node globals list (plus CommonJS globals for `*.cjs`, ready for 4.2's `.dependency-cruiser.cjs`), so no `globals` dependency was added. **Type-aware decision:** every `eslint-plugin-awscdk` rule calls `getParserServices(context).program.getTypeChecker()` (the rules recognise constructs by type), so the plugin's `projectService: true` stays on for `infrastructure/**` only, with `tsconfigRootDir` set to the repo root. The rest of the repo uses syntax-only rules (D5). Consequence for 5.1: `infrastructure/tsconfig.json` must include every linted file (`bin`, `lib`, `test`); a throwaway check showed a file outside it fails with "was not found by the project service", and a covered file lints cleanly (scratch files deleted). With no `infrastructure/` folder, the config doesn't error. Checks: `npm run lint` exits 0 (8 files linted, 0 problems: the 3 backend architecture files, `packages/api-contracts/src/index.ts`, the 2 `scripts/test` files, `jest.config.mjs`, `eslint.config.mjs`); `jest --testPathPatterns scripts/test/lint --selectProjects unit` passes 47/47; `npm run build` exits 0. `npm audit` is unchanged at 18 moderate.

- [x] 4. Enforce the layer rules with dependency-cruiser
  - [x] 4.1 Write failing tests and fixtures for the layer rules
    - Fixture tree `backend/test/fixtures/layers/src/` with one file per forbidden pair in the design's rules table, a circular pair, a clean set and the allowed `entrypoints → adapters/dynamodb/streams` import (include a bare `@aws-sdk/client-dynamodb` import that isn't installed)
    - `backend/test/unit/architecture/layer-rules.test.ts` calls `cruise()` with `layerRules("^backend/test/fixtures/layers/src/")` and asserts the exact rule names per fixture
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_
    - **Result:** installed `dependency-cruiser 18.9.1` (exact) as a root devDependency. It is ESM-only (its exports have only an `import` condition), and Jest's CommonJS runtime throws "A dynamic import callback was invoked without --experimental-vm-modules", so `cruise()` runs in a child process: `backend/test/unit/architecture/cruise-layers.mts` (run with `tsx`, loads `layerRules` from the root `.dependency-cruiser.cjs` via `createRequire`, cruises from the repo root with `baseDir`, `tsPreCompilationDeps: true`, and prints JSON). `backend/tsconfig.json` now includes `test/**/*.mts` so the runner is type-checked. The fixtures use `.js` import specifiers (as NodeNext code will), and dependency-cruiser resolves them to the `.ts` files. The 32 fixtures are 7 `leaf.ts` targets, 14 forbidden-pair files with one import each (`imports-<target>.ts`), the `domain/cycle/{a,b}.ts` pair, and 6 `allowed.ts` files plus `entrypoints/imports-streams.ts`. Bare `@aws-sdk/client-dynamodb` and `@aws-lambda-powertools/logger` are uninstalled. dependency-cruiser reports a 2-file cycle once, not once per edge, so the cycle check doesn't depend on direction. The test also checks that every fixture on disk is in exactly one table, that every relative import resolves, and that the total violation count is 15. Current state: all 33 tests fail with `Cannot find module '.../.dependency-cruiser.cjs'`. The harness was checked against a throwaway candidate rule set outside the repo (redirected by a `--require` hook, then deleted): 33/33 pass. `tsc --noEmit -p backend` passes. Note: `jest --selectProjects unit <file>` treats the file as a second project name; put the path first.
  - [x] 4.2 Implement `.dependency-cruiser.cjs`
    - Install `dependency-cruiser`; export `layerRules(srcRoot)` and the config for `^backend/src/`, all rules severity `error` (D7)
    - Check `npx depcruise backend/src --config .dependency-cruiser.cjs` exits 0 on the empty tree
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_
    - **Result:** `.dependency-cruiser.cjs` exports `{ forbidden: layerRules("^backend/src/"), options }` with the five D7 rules, all `error`. Package targets match `^<scope>/` and `(^|/)node_modules/<scope>/`; the streams exception is a `pathNot`. Options: `doNotFollow` `(^|/)node_modules/`, `tsPreCompilationDeps: true`, `tsConfig: backend/tsconfig.json`. **Gotcha:** the `depcruise` CLI structured-clones its config and fails with "could not be cloned" on a function property, so `layerRules` is attached with `Object.defineProperty(..., { enumerable: false })`; `require()` callers still see it. Checks: layer-rules tests 33/33 pass; `npx depcruise backend/src --config .dependency-cruiser.cjs` exits 0 (0 modules); a throwaway config in a temp dir outside the repo (`layerRules("^backend/test/fixtures/layers/src/")` plus the same `options`) cruising the fixtures reports 15 errors and exits 15, so the main options resolve the `.js` specifiers (temp dir deleted); `npm run lint`, `npm run build` and `npm run test:unit` (113 tests, 4 suites) all exit 0.
  - [x] 4.3 Write the property test for layer rules
    - Extend 4.1 into a generated table: for every (from-layer, target) pair, a fixture import produces exactly that rule's violation or none
    - **Property 4: Each layer rule fires on its own violation and nowhere else**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.6**
    - **Result:** sibling file `backend/test/unit/architecture/layer-rules.property.test.ts`; 4.1's test is unchanged. The table is 7 from-layers (`domain`, `application`, `adapters`, `adapters/dynamodb/streams`, `entrypoints`, `composition`, `config`) × 9 targets (each layer's `leaf.ts` plus `@aws-sdk/client-dynamodb` and `@aws-lambda-powertools/logger`), giving 63 pairs. 18 of them are forbidden and 45 are allowed, including same-layer imports. The expected rule comes from `expectedRule()`, a pure oracle written from the design's rules table, not from `.dependency-cruiser.cjs`. In `beforeAll`, the test writes one single-import file per pair into an `mkdtemp` folder `backend/test/fixtures/layers/generated-XXXXXX/src/`. That folder is already excluded from tsc and ESLint. The test cruises the folder once through `cruise-layers.mts` with `srcRoot` `^<that path>/` and deletes it in `afterAll`. Assertions: each pair gives exactly the oracle's violation or none; the total is 18, so there is no stray `no-circular`; every rule except `no-circular` appears in the table; every relative import resolves. Checks: 66/66 new tests pass; the architecture suites pass 105/105; `npm run lint` and `npm run build` exit 0; no generated folder is left behind.

- [x] 5. Create the infrastructure workspace and stage configuration
  - [x] 5.1 Scaffold the `infrastructure` workspace
    - `infrastructure/package.json`: `aws-cdk-lib ^2.279.0`, `constructs ^10.5.1`; devDependencies `aws-cdk` exact version, `cdk-nag ^3`, `tsx`, `esbuild`; `test` script; `tsconfig.json` extending the base; `jest.config.mjs` (ts-jest)
    - Add `infrastructure` to the root workspaces; `npm install`
    - Run the pinned CLI's `cdk init app --language typescript` in a temp directory and keep its `cdk.json` context for 5.3 (D9)
    - _Requirements: 2.1, 6.1, 6.2, 6.3_
    - **Result:** `@tennis/infrastructure` with `aws-cdk-lib ^2.279.0` and `constructs ^10.5.1` (resolved 2.279.0 / 10.8.1); devDependencies `aws-cdk 2.1152.0` (exact, current npm latest), `cdk-nag ^3.1.0`, `esbuild 0.28.2` and `tsx 4.23.16` (exact, same versions as the root's, so they dedupe). Everything hoists to the root `node_modules`; `typescript`, `jest`, `ts-jest` and `@types/*` come from the root devDependencies. `test` script is plain `jest` (no `--passWithNoTests`, so a workspace that loses its tests fails); `npm test -w infrastructure -- --passWithNoTests` exits 0 today. `jest.config.mjs` uses ts-jest with `infrastructure/tsconfig.json`, ignores `cdk.out`, and keeps the init template's `setupFilesAfterEnv: aws-cdk-lib/testhelpers/jest-autoclean`. Root `jest --listTests` lists nothing under `infrastructure/`. `tsconfig.json` extends the base, `types: [node, jest]`, includes `bin`, `lib` and `test` `**/*.ts` (the ESLint project service needs every linted file covered).
      - **cdk init context:** `npx aws-cdk@2.1152.0 init app --language typescript --generate-only` in a `mktemp -d` dir (deleted afterwards). Its `app`, `cliVersion` and 91-key `context` are saved in `infrastructure/test/fixtures/cdk-init-context.json` (tracked), so 5.2's toolchain test can assert that `cdk.json` contains every init flag and that `cliVersion` equals the pinned `aws-cdk` version (a CLI bump then forces regenerating the fixture). The template **already sets `@aws-cdk/core:defaultCrossStackReferences: "weak"`**, which answers the flag-name half of Q4; it also sets `@aws-cdk/core:explicitStackTags`, `aws-lambda:useCdkManagedLogGroup` and `aws-lambda-nodejs:useLatestRuntimeVersion`. The template's `app` is `npx tsc && npx tsx bin/app.ts`; D9's `npx tsc --noEmit && …` still applies. `Runtime.NODEJS_26_X` exists in aws-cdk-lib 2.279.0 (`nodejs26.x`), the other half of Q4.
      - **Typecheck deferred:** `tsc --noEmit -p infrastructure` fails with TS18003 until the workspace has a `.ts` file, so `infrastructure` is **not yet in the root `build` script**. 5.3 adds `&& tsc --noEmit -p infrastructure` once `lib/config.ts` exists (5.2's tests import it, so the project can't type-check before 5.3). No stub file was added.
      - **esbuild:** npm 11 still skips esbuild's postinstall (install-scripts allowlist warning), but `node_modules/esbuild/bin/esbuild` is already the native Mach-O arm64 binary; `npx esbuild --version` gives 0.28.2 and a TS→minified ESM transform works from `infrastructure/`. No allowlist change made.
      - Checks: `npm run lint` exits 0 (`infrastructure/jest.config.mjs` matches no config's `files`, so ESLint lints it with no rules: 0 problems); `npm run build` exits 0; `npx cdk --version` is 2.1152.0; no new file is git-ignored. `jest --selectProjects unit`: 179/180 pass; the one failure is the expected `R2.1 npm workspaces › declares exactly the expected workspaces` (now includes `infrastructure`), fixed when 5.2 extends `EXPECTED_WORKSPACES`. `npm audit` unchanged at 18 moderate.
  - [x] 5.2 Write failing tests for toolchain and config
    - `infrastructure/test/toolchain.test.ts`: version ranges and exact CLI pin (6.1–6.3); `cdk.json` `app` command; every flag from the temp `cdk init` output plus `@aws-cdk/core:defaultCrossStackReferences: "weak"`
    - `infrastructure/test/config.test.ts`: exactly `prod` and `dev`, account `711801599713`, `eu-west-2`, `alarms`/`retainData` per D11
    - Extend `scripts/test/workspace.test.ts` to expect the `infrastructure` workspace
    - _Requirements: 2.1, 6.1, 6.2, 6.3, 6.4, 6.5, 7.1, 7.2_
    - **Result:** `infrastructure/test/toolchain.test.ts` (103 tests) and `infrastructure/test/config.test.ts`; `EXPECTED_WORKSPACES` in `scripts/test/workspace.test.ts` now includes `infrastructure` (its "resolves to" check too). Version ranges are parsed by a small local helper (single comparator `^`/`~`/`>=`/exact only); the root `semver` is a transitive 6.x with no types, so it isn't used. Besides the listed checks, R6.2 also asserts the installed `aws-cdk` equals the pin, and R6.5 asserts the fixture's `cliVersion` equals the pin and the fixture isn't empty. Flags are compared with `toEqual`, so `@aws-cdk/core:target-partitions` (an array) is checked by value. Current state: `npm test -w infrastructure` gives 94 failed, 9 passed: every R6.4/R6.5 `cdk.json` test fails (93 with `ENOENT … infrastructure/cdk.json`, plus the `exists` check); the 9 R6.1–R6.3 and fixture tests pass on 5.1's `package.json`. `config.test.ts` fails to run with TS2307 `Cannot find module '../lib/config'` (ts-jest diagnostics), as does `tsc --noEmit -p infrastructure`. Root unit project 180/180 passes; `npm run lint` and `npm run build` exit 0 (lint doesn't flag the missing module).
  - [x] 5.3 Implement `cdk.json` and `lib/config.ts`
    - `cdk.json` per D9; confirm the weak-reference flag name against the installed `aws-cdk-lib` (Q4) and record the result here
    - `lib/config.ts` per the design interface and D11
    - _Requirements: 6.4, 6.5, 7.1, 7.2_
    - **Result:** `infrastructure/cdk.json` was generated from `test/fixtures/cdk-init-context.json` (not hand-typed), so all 91 context flags carry the init template's values; `app` is `npx tsc --noEmit && npx tsx bin/app.ts` (D9). It also keeps the init template's standard `watch` block (unused until someone runs `cdk watch`; nothing tests it). `infrastructure/lib/config.ts` follows the design interface: `ACCOUNT_ID`, `REGION`, and `stages` = prod (`alarms`/`retainData` true) and dev (both false), with the env built from the two constants. The root `build` script now ends with `&& tsc --noEmit -p infrastructure` (deferred from 5.1).
      - **Q4 flag name confirmed against the library:** `aws-cdk-lib` 2.279.0 `cx-api/lib/features.d.ts` declares `DEFAULT_CROSS_STACK_REFERENCES = "@aws-cdk/core:defaultCrossStackReferences"`, and `FLAGS[DEFAULT_CROSS_STACK_REFERENCES]` has `recommendedValue: "weak"`, introduced in v2.254.0, summary "Controls whether cross-stack references are strong, weak, or both". The design's flag name and value are correct.
      - Checks: `npm test -w infrastructure` 110/110 pass (toolchain + config); `npm run build`, `npm run lint` exit 0; `npm run test:unit` 180/180 pass; `git check-ignore --no-index` confirms neither new file is ignored. `cdk synth` isn't expected to work until `bin/app.ts` exists (7.2).

- [x] 6. Implement the `RequireRetention` aspect
  - [x] 6.1 Write failing tests for `RequireRetention`
    - `infrastructure/test/RequireRetention.test.ts`: table-driven over every combination of log group with/without retention × table Retain/Destroy × `CfnTable`/`CfnGlobalTable` × `requireRetainedTables` true/false, asserting the exact set of error annotations by path (`Annotations.fromStack`) and that no construct property changes
    - **Property 1: Retention violations are reported exactly**
    - _Requirements: 9.1, 9.2, 9.3_
    - **Result:** `infrastructure/test/RequireRetention.test.ts`, 237 tests. The cross product is wider than the minimum: deletion and update-replace policies each vary over Retain / Delete / unset, giving 2 modes × 2 log groups × 2 table kinds × 3 × 3 = 72 single-resource stacks, plus a mixed stack per mode holding every table variant and both log group variants. For each case: the sorted error paths equal an oracle written from the design's rules table (duplicates would fail), no warnings are added, and the template is identical to a twin stack synthesised without the aspect. Extra checks: L2 `LogGroup` with `RetentionDays.INFINITE` inside a nested construct is reported at `.../Forever/Resource`, while `ONE_MONTH` and the L2 default are not reported; the tree after synth has the same construct paths as the twin. Each check builds a fresh `App`, because `Annotations.fromStack` and `Template.fromStack` each force a synth. The aspect is registered as D14 says (`AspectPriority.READONLY`). Current state: the suite fails with `Cannot find module '../lib/aspects/RequireRetention'` (TS2307 under `tsc`); toolchain and config still pass 110/110; `eslint infrastructure` is clean. The harness was checked against a throwaway candidate implementation (deleted afterwards): 237/237 pass. **Noise to expect in 6.2:** aws-cdk-lib's built-in CloudFormation validation prints `console.error` warnings `CloudFormation-Validate::W3011` ("Both 'UpdateReplacePolicy' and 'DeletionPolicy' are needed…") for tables that set only one policy. These are not construct annotations (`findWarning` is empty) and don't fail tests.
  - [x] 6.2 Implement `lib/aspects/RequireRetention.ts`
    - Per the design interface and rules table; error annotations only, no mutation (D14)
    - _Requirements: 9.1, 9.2, 9.3_
    - **Result:** `infrastructure/lib/aspects/RequireRetention.ts` matches the design interface. It recognises nodes with the generated static guards `CfnLogGroup.isCfnLogGroup`, `CfnTable.isCfnTable` and `CfnGlobalTable.isCfnGlobalTable` rather than `instanceof`, so the check still works if a second copy of aws-cdk-lib is ever loaded. Errors go through `Annotations.of(node).addError` only. The log group message says to set `retentionInDays` or give the L2 a finite `RetentionDays`. The table message shows the current DeletionPolicy and UpdateReplacePolicy (or "unset") and says to use `removalPolicy: RemovalPolicy.RETAIN`. Test files were not edited. Checks: `npm test -w infrastructure` passes 347/347 (RequireRetention 237, toolchain and config 110); `npm run build` and `npm run lint` exit 0, with the awscdk rules applying to the new file; `npm run test:unit` passes 180/180. The W3011 `console.error` noise from 6.1 shows up as expected and doesn't fail anything.

- [x] 7. Build the empty stacks, `buildApp` and cdk-nag
  - [x] 7.1 Write failing tests for the app
    - `infrastructure/test/app.test.ts`: iterate every stack from `buildApp(new App(), stages)`: the five stack IDs, env per stack, termination protection per D10, tags per D13, `RequireRetention` registered with read-only priority and the right mode, no resources other than `AWS::CDK::Metadata`, no error annotations; source scan that only `bin/app.ts` imports `config.ts` and nothing in `lib/` references `process.env`
    - `infrastructure/test/nag.test.ts`: a test app with an SQS queue lacking SSL enforcement fails cdk-nag validation; the real `buildApp` output passes
    - **Property 2: Every stack is credential-free, tagged and protected per stage**
    - **Property 3: Empty stacks contain no billable resources**
    - _Requirements: 7.3, 8.1, 8.2, 8.3, 8.4, 9.4, 9.5_
    - **Result:** `infrastructure/test/app.test.ts` (96 tests), `infrastructure/test/nag.test.ts` (4 tests), shared helper `infrastructure/test/helpers/cdkApp.ts`. Current state: both suites fail with `Cannot find module '../lib/app'` (TS2307 for `lib/app`, `lib/stacks/{StatefulStack,AppStack,AccountStack}` under `tsc`); the other 347 infrastructure tests and the 180 root unit tests pass; `eslint infrastructure` is clean.
      - **Test app must look like the CLI's.** `new App()` in Jest doesn't see cdk.json, so `newCliLikeApp()` passes the cdk.json context and `analyticsReporting: true` (the CLI default, D19). Both change outcomes: with `@aws-cdk/core:explicitStackTags` only the `tags` prop yields stack tags (a `Tags.of(stack)` implementation fails R8.3), and with `@aws-cdk/core:validateAgainstDefaultRules` an empty stack **without** `AWS::CDK::Metadata` fails synth on CloudFormation Validate `F0001` ("Resources section must exist and be non-empty"). **For 7.2/11.2: never disable version reporting** (`--no-version-reporting` or `analyticsReporting: false`) while the stacks are empty, or synth fails.
      - **cdk-nag 3.1.0 failure mode:** an unacknowledged finding makes `app.synth()` throw `ValidationFailed` ("Validation failed. A copy of this report can be found in: …/validation-report.json"). The message names only the report, so `synthViolations()` reads `pluginReports[].violations[].{ruleName, severity, violatingConstructs[].constructPath}` from `app.outdir`. A passing app writes `pluginReports: []` for nag, so a pass alone can't prove nag ran; registration is proved by adding an SQS queue (no `enforceSSL`) to buildApp's `TennisDev-App`, `TennisProd-Stateful` and `TennisAccount` and expecting `AwsSolutions-SQS4` at each `…/Queue/Resource`. A control test registers the plugin directly to pin the behaviour. RequireRetention errors also land in the same report (plugin "Construct Annotations") because of `@aws-cdk/core:annotationsInValidationReport`.
      - **Property 2/3 inputs:** every check runs for the real `stages` and for a variant (accounts `111111111111`/`222222222222`, flags swapped), against an oracle built from the design's stack table, so hard-coded env or flags in `lib/` fail. RequireRetention mode is read behaviourally: the registered instance from `Aspects.of(stack).applied` (aws-cdk-lib 2.279 gives `.aspect`, `.priority`, `.construct`) visits a scratch `CfnTable` with no policies, and the test checks for an `aws:cdk:error` metadata entry. Termination protection is checked on `stack.terminationProtection` and the artifact (`undefined` when off). Credential-free is `assembly.manifest.missing` empty plus non-token `account`/`region`.
      - **R7.3 interpretation:** the scan forbids value imports (named, namespace, side-effect, re-export, `require`, dynamic `import()`) of `lib/config` from any `bin/`/`lib/` file except `bin/app.ts`, and allows `import type` / all-`type` named imports, since the design's stack props need `StageConfig` and `buildApp` needs `StageName`. It also requires `bin/app.ts` to value-import config. `process.env` (also `process["env"]`, `globalThis.process.env`) is found with the TypeScript AST, so comments don't count. The scanner has its own sample checks.
      - **Harness check:** a throwaway candidate (`lib/app.ts`, three stacks, `bin/app.ts`, deleted afterwards) passed 100/100. Each of 8 mutations failed at least one test: no nag plugin, `MUTATING` priority, `TennisAccount` mode false, `Tags.of` instead of the `tags` prop, hard-coded env, a value import of config in `lib/`, `process.env` in `lib/`, and an extra SNS topic.
      - **Note for 7.2:** `eslint-plugin-awscdk` `no-construct-in-interface` (error) may flag the design's `StageStacks`/`BuiltApp` interfaces, which hold stacks; check when implementing.
  - [x] 7.2 Implement stacks, `buildApp` and `bin/app.ts`
    - `lib/stacks/{StatefulStack,AppStack,AccountStack}.ts`, `lib/app.ts` (`buildApp`, `stackPrefix`), `bin/app.ts` (D10–D15)
    - Check `npx cdk synth --strict --quiet` succeeds from `infrastructure/` with the D8 credential variables removed
    - _Requirements: 7.3, 8.1, 8.2, 8.3, 8.4, 8.5, 9.4, 9.5, 9.6_
    - **Result:** `lib/stacks/StatefulStack.ts` (strips `config` from props and sets `terminationProtection: config.retainData`), `lib/stacks/AppStack.ts` (passes props through to `Stack`, which ignores `config`), `lib/stacks/AccountStack.ts` (plain `Stack` subclass), `lib/app.ts`, `bin/app.ts`. `buildApp` registers `AwsSolutionsChecks({ verbose: true })` once on the app. It then creates `<prefix>-Stateful` and `<prefix>-App` for each stage with `env`, `tags` (Project/Stage/ManagedBy) and `config`, and `TennisAccount` with the prod env and `Stage=account`. It adds `RequireRetention` at `AspectPriority.READONLY` to each stack (`retainData` for stage stacks, `true` for `TennisAccount`). It throws on a duplicate stage or when prod or dev is missing, because `BuiltApp.stages` needs both. `lib/` imports config only with `import type`. No cdk-nag acknowledgements were needed (R9.6 has nothing to acknowledge yet): the empty stacks produce no findings, and the validation report has `pluginReports: []`. `awscdk/no-construct-in-interface` did not flag `StageStacks`/`BuiltApp`, so no eslint-disable was added. Checks: `npm test -w infrastructure` 447/447; credential-free `npx cdk synth --strict --quiet` (D8 variables unset, config and credentials files at `/nonexistent/...`, `AWS_EC2_METADATA_DISABLED=true`) exits 0 and synthesises all five stacks. Each template has only `AWS::CDK::Metadata` plus the standard `BootstrapVersion` SSM parameter. `cdk.out/` is git-ignored, and no `cdk.context.json` was created (no lookups). `npm run build` and `npm run lint` exit 0, and `npm run test:unit` passes 180/180.
  - [x] 7.3 Add one snapshot test per stack
    - Safety net only; the assertions in 7.1 remain the real checks
    - _Requirements: 8.4_
    - **Result:** `infrastructure/test/snapshot.test.ts` with 5 snapshots in `infrastructure/test/__snapshots__/snapshot.test.ts.snap` (not git-ignored). Each test builds a fresh `buildApp(newCliLikeApp(), stages)`, checks the stack name, and snapshots `Template.fromStack(stack).toJSON()`. Only `Resources.CDKMetadata.Properties.Analytics` is masked: it is an opaque `v2:deflate64:` string encoding the aws-cdk-lib version and construct types, so it changes on every library bump. The mask throws if the value stops matching that prefix. The `BootstrapVersion` parameter and `CheckBootstrapVersion` rule stay in the snapshot. Stack tags don't appear (they live in the manifest, not the template). Checks: two `--ci` runs pass 5/5 with no snapshot writes; `npm test -w infrastructure` 452/452; `npm run lint` and `npm run build` exit 0.

- [x] 8. Implement the `TennisFunction` construct
  - [x] 8.1 Write failing tests for `TennisFunction`
    - `infrastructure/test/fixtures/handler.ts` (explicitly typed handler) and `infrastructure/test/TennisFunction.test.ts`: every INFRASTRUCTURE.md §5 default (runtime `nodejs26.x`, `arm64`, memory 256 and override, timeout, JSON logging INFO/WARN, dedicated log group with 30-day retention and `DeletionPolicy: Delete` attached to the function, tracing `Active`, environment, no `FunctionName`, no reserved concurrency); bundling succeeds with local esbuild; a stack with one `TennisFunction` passes cdk-nag with only the two D16 acknowledgements and passes `RequireRetention`
    - Two prop sets: defaults only, and every optional prop overridden
    - **Property 6: TennisFunction always applies the shared defaults**
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_
  - [x] 8.2 Implement `lib/constructs/TennisFunction.ts`
    - Per the design interface and INFRASTRUCTURE.md §5, with `REPO_ROOT`, child IDs `Function` and `Logs`, and the D16 acknowledgements using the exact finding IDs from the first cdk-nag run
    - Record answers to Q4 (`Runtime.NODEJS_26_X` exists; cdk-nag L1 accepts it) and Q6 (Docker fallback, `createRequire` banner, `NODE_OPTIONS` with `sourceMap`) in this task for close-out
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_
    - **Result:** `infrastructure/lib/constructs/TennisFunction.ts` follows the design interface and the INFRASTRUCTURE.md §5 table, including `bundleAwsSDK: true` (aws-cdk-lib then defaults the externals to `[]`, so no `externalModules` is set). `REPO_ROOT` is `path.resolve(__dirname, "../../..")`. The `Logs` group is created first and passed through `logGroup`. The D16 acknowledgements use the bare finding IDs shown in the cdk-nag 3.1.0 README: `AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]` on `fn.role`, and `AwsSolutions-IAM5[Resource::*]` on the role's `DefaultPolicy` child, each with a reason. Test files were not edited.
      - **Lint:** `eslint-plugin-awscdk` `no-construct-in-public-property-of-construct` flags `fn: NodejsFunction` and `logGroup: LogGroup`. The design makes these types binding, and callers need concrete members (for example `addEnvironment`) that `IFunction`/`ILogGroup` lack, so each line has an `eslint-disable-next-line` with the reason. The rule protects jsii-published libraries, which this isn't.
      - **Q4:** `Runtime.NODEJS_26_X` is `nodejs26.x` in aws-cdk-lib 2.279.0, and `AwsSolutions-L1` reports nothing for it (R10.10 tests show no violation).
      - **Q6 Docker fallback:** aws-cdk-lib's `bundling.js` builds a Docker image only when `forceDockerBundling` is set or no local esbuild is detected. With the `esbuild` devDependency it bundles locally; the tests point `CDK_DOCKER` at a missing binary and still pass.
      - **Q6 `NODE_OPTIONS`:** `sourceMap: true` only adds `--sourcemap` to esbuild. It doesn't set `NODE_OPTIONS`, so the construct sets `--enable-source-maps` itself.
      - **Q6 `createRequire` banner:** left out. §5 marks it "(verify)" without requiring it, and S01 bundles no CommonJS dependency, so there is nothing to verify against yet. Trade-off: without the banner, a bundled CJS dependency that calls `require()` on a Node built-in fails at runtime with esbuild's "Dynamic require of … is not supported". The first spec that adds a runtime dependency (S02 onwards) should check its bundle with the "Node can import and run" style test and add `banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);"` if needed. A comment in the construct says the same.
      - Checks: `npm test -w infrastructure` 492/492 (7 suites, TennisFunction 40/40); `tsc --noEmit -p infrastructure` and `npm run lint` exit 0; credential-free `npx cdk synth --strict --quiet` (D8 environment) exits 0 for all five stacks. `npm run build` still fails only because `scripts/verify.ts` doesn't exist yet (task 9.2).

- [x] 9. Implement `npm run verify`
  - [x] 9.1 Write failing tests for the verify runner
    - `scripts/test/verify.test.ts`: `steps` lists the eight names in order; the synth step's env removes the D8 credential variables and sets the non-existent config paths; the audit step uses `--audit-level=high`; the typecheck step covers the four projects
    - Exhaustive `runSteps` test with a fake `Exec` over every pass / non-zero exit / failed precheck combination (3⁸ cases): later steps still run, overall pass only when all pass, `formatSummary` names every failed step with its reason, a failed Docker precheck gives "Docker is not available" without calling `exec`
    - **Property 5: Verify fails if and only if some step fails, and names every failed step**
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9_
    - **Result:** `scripts/test/verify.test.ts`, 30 tests. Current state: the suite fails with `Cannot find module '../verify'` (TS2307, plus 8 TS7006 errors that follow from it), so **`tsc --noEmit -p scripts` and `npm run build` fail until 9.2**. The other 180 root unit tests pass and `eslint .` is clean.
      - **Real steps are checked by intent, not spelling.** `commandSegments()` reads a step's `command` + `args`, follows `sh -c "a && b"` chains and root `npm run <script>` delegation (so typecheck may be `npm run build`), and splits on `&&`. Typecheck must have a `tsc … --noEmit … -p <project>` segment for each of the four projects. Synth must run `cdk synth --strict --quiet` and run in `infrastructure/` through `-w`/`--workspace`/`--prefix infrastructure`, a preceding `cd infrastructure`, or a `cwd` property. **Interface gap:** `VerifyStep` has no `cwd`, so with the binding interface the synth step must use a workspace flag, e.g. `npm exec -w infrastructure -- cdk synth --strict --quiet` (npm runs workspace commands in the workspace folder). The env check requires each D8 credential variable to be present as a key with value `undefined`, the two file variables to be non-empty paths that don't exist, and `AWS_EC2_METADATA_DISABLED: "true"`. Only `integration` may have a precheck.
      - **Docker precheck:** one test runs the real precheck in a separate Node process (`node --import tsx -e`) with `PATH` set to an empty folder and expects "Docker is not available". It can't change `process.env.PATH` in-process, because Jest gives each test file its own copy of `process.env` that `child_process` never sees. A second test checks that the precheck agrees with `docker info` on this machine. 9.2 must therefore treat a spawn error (`ENOENT`) as Docker unavailable and find `docker` through `PATH`.
      - **Property 5:** one test loops over all 6,561 combinations with synthetic steps (odd-indexed steps get a passing precheck, so "precheck passed, exec ran" is covered) and a fake `Exec`. It checks the exact call order, so the steps must run one after another and every step's exec must be awaited. It also checks that exec receives the step object that was passed in, a result name and a finite `durationMs >= 0` per step, `reason` undefined when passed, `reason` containing `exit code <n>` for a non-zero exit and equal to the precheck's reason when the precheck fails, and overall pass only when every step passes. **Summary format constraint:** each step needs a line with its name and "pass" (no "fail"), or, for a failed step, a line with its name, "fail" (any case) and its reason. A table row per step meets this. The test reports the first 10 failing cases. Examples cover the Docker-down precheck (exec not called), exit code 2 followed by a later step, an empty step list and an all-passed summary.
      - **Not covered:** the exit code of `npm run verify` itself (R11.2/R11.3). The binding interface exports no entry function, so the "exit 1 if any step failed" logic is left to the checkpoint dry runs in task 10.
      - **Harness check:** a throwaway `scripts/verify.ts` (deleted afterwards) passed 30/30. Each of 9 mutations failed at least one test: stop after the first failure, exec called after a failed precheck, summary without the reason, a reason on a passed step, `--audit-level=moderate`, `AWS_VAULT` kept, synth outside `infrastructure/`, an inverted Docker precheck, and steps run concurrently.
  - [x] 9.2 Implement `scripts/verify.ts` and the remaining root scripts
    - `scripts/verify.ts` per the design interface and D8; root scripts `verify`, `test`, `synth` per D22 (`synth` reuses the synth step's credential-free env)
    - Extend `scripts/test/workspace.test.ts` to expect all seven root scripts
    - _Requirements: 2.7, 2.9, 8.5, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9_
    - **Result:** `scripts/verify.ts` follows the binding interface. It also exports `REPO_ROOT`, `DOCKER_UNAVAILABLE`, `CREDENTIAL_FREE_ENV`, `dockerPrecheck` and `spawnExec` (the real `Exec`: spawn from the repo root, inherited stdio, `env` merged over `process.env` with `undefined` deleting a key, a signal-killed child counts as exit 1). Steps: `typecheck` = `npm run build` (so `build` stays the single list of `tsc --noEmit -p` projects); `lint`, `layer-rules`, `unit`, `integration` through `npx`; `infrastructure-tests` = `npm test -w infrastructure`; `synth` = `npm exec -w infrastructure -- cdk synth --strict --quiet` with `CREDENTIAL_FREE_ENV` (config and credentials files at `/nonexistent/tennis-verify/{config,credentials}`); `audit` = `npm audit --audit-level=high`. The Docker precheck spawns `docker info` through `PATH` with a 30 s timeout; a spawn error (ENOENT), a non-zero exit or a timeout gives "Docker is not available". `runSteps` also turns a thrown precheck or exec into a failed step (`could not run: …`) instead of aborting the run. `formatSummary` prints one `PASS`/`FAIL` row per step with its duration and, for failures, the reason, then "All N steps passed." or "N of M steps failed.". `main()` sets `process.exitCode` to 1 when any step failed and runs only under `require.main === module` (works under `tsx`, which loads these CommonJS packages through Node's CJS loader). Root scripts added: `test` (`jest --selectProjects unit && npm test -w infrastructure`), `synth` (`tsx scripts/synth.ts`), `verify` (`tsx scripts/verify.ts`). `scripts/synth.ts` is new: it runs `cdk synth --strict` in `infrastructure/` through `spawnExec` with `CREDENTIAL_FREE_ENV` and forwards extra arguments (`npm run synth -- TennisDev-App`); it is added to `scripts/tsconfig.json` `include`. `EXPECTED_ROOT_SCRIPTS` now lists all seven scripts.
      - Checks: `jest --selectProjects unit` 214/214 (verify 30/30); `npm run build`, `npm run lint`, `npm run test` (214 + 492) exit 0; `npm run synth` and `npm run synth -- --quiet` exit 0 for all five stacks; with `AWS_PROFILE`, `AWS_VAULT` and `AWS_ACCESS_KEY_ID` set in the parent shell, a child run through `spawnExec` with `CREDENTIAL_FREE_ENV` sees none of them. `npm run verify` exits 0: typecheck 3.5s, lint 6.8s, layer-rules 0.7s, unit 2.6s, integration 0.6s, infrastructure-tests 5.4s, synth 4.3s, audit 1.9s, "All 8 steps passed." `npm audit` still reports 18 moderate, 0 high. The failing-run exit code (R11.3) is left to the task 10 dry runs.

- [x] 10. Checkpoint: verify passes and the acceptance dry runs behave
  - Run `npm run verify` and paste the summary here
  - Dry runs from the design's Testing Strategy, each reverted afterwards: a domain → adapters import fails at `layer-rules`; Docker stopped fails `integration` with "Docker is not available"; a `LogGroup` without retention in `AppStack` makes `npx cdk synth` fail naming it; a type error in `backend/src` makes `npm run build` and the `typecheck` step fail
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 2.8, 5.7, 8.5, 9.1, 11.2, 11.3, 11.4_
  - **Result (all dry runs behaved as expected):**
    - **Initial `npm run verify`:** exit 0.
      ```
      Verify summary:
        PASS  typecheck                3.6s
        PASS  lint                     6.5s
        PASS  layer-rules              0.7s
        PASS  unit                     2.0s
        PASS  integration              0.5s
        PASS  infrastructure-tests     5.3s
        PASS  synth                    4.3s
        PASS  audit                    0.7s
      All 8 steps passed.
      ```
    - **Dry run 1, layer rule (R5.7):** added `backend/src/adapters/x.ts` and `backend/src/domain/y.ts` importing `../adapters/x.js`. `npm run verify` exited 1. depcruise reported `error domain-is-pure: backend/src/domain/y.ts → backend/src/adapters/x.ts` (1 error), and `layer-rules` was marked failed. `unit` failed as well, which is expected: the R2.5 test `has no production source files under backend/src` fails on any `.ts` file there. Every later step still ran (R11.6). Failure summary:
      ```
      Verify summary:
        PASS  typecheck                3.4s
        PASS  lint                     6.0s
        FAIL  layer-rules              0.6s  exit code 1
        FAIL  unit                     2.7s  exit code 1
        PASS  integration              0.6s
        PASS  infrastructure-tests     6.8s
        PASS  synth                    5.0s
        PASS  audit                    0.8s
      2 of 8 steps failed.
      ```
    - **Dry run 2, Docker down (R11.4):** simulated, without stopping the Docker daemon, by running `DOCKER_HOST=unix:///nonexistent.sock npm run verify`. With that variable `docker info` exits 1, and without it exits 0. Verify exited 1 with `FAIL  integration  0.1s  Docker is not available`. The other 7 steps passed, including `infrastructure-tests` and `synth`, which bundle with local esbuild and don't need Docker.
    - **Dry run 3, log group without retention (R9.1):** added `new CfnLogGroup(this, "NoRetention")` to `AppStack`. `npm run synth -- --quiet` (credential-free) exited 1 with `ERROR Log group has no retention (logs are kept forever). …` at `TennisProd-App/NoRetention` and at `TennisDev-App/NoRetention` (`aws-cdk-lib.aws_logs.CfnLogGroup`, rule `Annotation::error-annotation`, source `lib/stacks/AppStack.ts:16:5`). cdk-nag reported nothing else for the L1 log group.
    - **Dry run 4, type error (R2.8, R11.8):** added `backend/src/domain/typeError.ts` with `export const broken: number = "not a number";`. `npm run build` exited 2 with `backend/src/domain/typeError.ts(1,14): error TS2322`. `npm run verify` exited 1 with `FAIL  typecheck  exit code 2`. `unit` also failed on the R2.5 check, as in dry run 1. The remaining steps ran and passed.
    - **Reverts:** each change was removed right after its run. `backend/src` holds only the six `.gitkeep` files. `AppStack.ts` was restored from a saved copy and is byte-identical (`cmp`, sha1 `0e11a1b0…` before and after). `git status --porcelain` matches the pre-dry-run snapshot exactly. Snapshots were never updated (`5 passed, 5 total`).
    - **Final `npm run verify`:** exit 0.
      ```
      Verify summary:
        PASS  typecheck                3.1s
        PASS  lint                     6.1s
        PASS  layer-rules              0.7s
        PASS  unit                     1.9s
        PASS  integration              0.5s
        PASS  infrastructure-tests     5.0s
        PASS  synth                    4.2s
        PASS  audit                    0.6s
      All 8 steps passed.
      ```

- [x] 11. Bootstrap upgrade and dev deploy (USER-RUN)
  - [x] 11.1 Upgrade the CDK bootstrap in eu-west-2
    - Agent first runs `npm run build` and `npm run verify` (both must pass)
    - **USER-RUN:** from `infrastructure/`, `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/eu-west-2 --termination-protection` (no `--bootstrap-customer-key`; that adds a ~$1/month KMS key)
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-2`; paste the `BootstrapVersion` output and `EnableTerminationProtection`
    - _Requirements: 12.1_
    - **Agent-side result (pre-checks done; USER-RUN steps pending):**
      - `npm run build` exit 0. `npm run verify` exit 0:
        ```
        Verify summary:
          PASS  typecheck                3.3s
          PASS  lint                     6.3s
          PASS  layer-rules              0.8s
          PASS  unit                     2.7s
          PASS  integration              0.6s
          PASS  infrastructure-tests     5.4s
          PASS  synth                    4.7s
          PASS  audit                    0.9s
        All 8 steps passed.
        ```
      - **Expected bootstrap version: 34.** `npx cdk bootstrap --show-template` from `infrastructure/` (CLI `2.1152.0 (build 814789a)`, D8 credential-free env, exit 0, nothing deployed) prints a template with `Outputs.BootstrapVersion.Value: "34"` and SSM parameter `CdkBootstrapVersion` (`/cdk-bootstrap/${Qualifier}/version`) `Value: "34"`. The user's `describe-stacks` output must show `BootstrapVersion` = `34` and `EnableTerminationProtection: true`.
      - **KMS key (cost check):** on an existing bootstrap stack, the pinned CLI sets `FileAssetsBucketKmsKeyId` to `params.kmsKeyId ?? (createCustomerMasterKey === true ? new key : createCustomerMasterKey === false || no current value ? AWS_MANAGED_KEY : previous value)` (read from `node_modules/aws-cdk/lib/index.js`). Without `--bootstrap-customer-key` the upgrade keeps the current setting, so it can't add a KMS key. If the pasted `Parameters` show `FileAssetsBucketKmsKeyId` = `""` (empty), the existing bootstrap already has a customer key that predates S01; otherwise expect `AWS_MANAGED_KEY`.
    - **User-run evidence (R12.1 satisfied):**
      - `cdk bootstrap` output: `CDKToolkit: creating CloudFormation changeset...`, `CDKToolkit: termination protection enabled ✅`, `Environment aws://711801599713/eu-west-2 bootstrapped.`
      - `describe-stacks --stack-name CDKToolkit --region eu-west-2`: `StackStatus` `UPDATE_COMPLETE`, `LastUpdatedTime` `2026-12-26T16:59:39Z`, `Outputs.BootstrapVersion` `34` (matches the expected 34), `EnableTerminationProtection` `true`.
      - Parameters: `FileAssetsBucketKmsKeyId` `AWS_MANAGED_KEY` (no customer KMS key, so no added cost), `Qualifier` `hnb659fds`, `TrustedAccounts` empty, `CloudFormationExecutionPolicies` empty (the default, AdministratorAccess).
  - [x] 11.2 Deploy the empty dev stacks
    - Agent re-runs `npm run verify` immediately before (never deploy without building first)
    - **USER-RUN:** from `infrastructure/`, `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`
    - **USER-RUN:** `aws-vault exec tennis -- aws cloudformation describe-stacks --stack-name TennisDev-Stateful --region eu-west-2` and the same for `TennisDev-App`; paste status and tags
    - Record the answer to Q3 (whether a metadata-only stack deploys) from the CLI output
    - _Requirements: 12.2_
    - **Agent-side result (pre-checks done; USER-RUN steps pending):**
      - `npm run build` exit 0. `npm run verify` exit 0:
        ```
        Verify summary:
          PASS  typecheck                3.9s
          PASS  lint                     7.1s
          PASS  layer-rules              0.7s
          PASS  unit                     2.4s
          PASS  integration              0.6s
          PASS  infrastructure-tests     5.9s
          PASS  synth                    4.6s
          PASS  audit                   11.6s
        All 8 steps passed.
        ```
      - **Synthesised dev stacks** (`npm run synth -- TennisDev-Stateful TennisDev-App --quiet`, credential-free, exit 0), read from `infrastructure/cdk.out`. Both `TennisDev-Stateful` and `TennisDev-App` have:
        - Resources: only `CDKMetadata` (`AWS::CDK::Metadata`). Parameter `BootstrapVersion` and rule `CheckBootstrapVersion` only; no outputs or conditions.
        - Manifest: environment `aws://711801599713/eu-west-2`, `terminationProtection: false`, tags `ManagedBy=cdk`, `Project=tennis-notifier`, `Stage=dev`, deploy role `cdk-hnb659fds-deploy-role-711801599713-eu-west-2`, `requiresBootstrapStackVersion: 6` (bootstrap is 34).
        - Assets: one file asset each (the stack's own template), no Docker images. No dependency on any other stack, so the deploy selects exactly these two. No missing context (no lookups); no error or warning metadata; cdk-nag `pluginReports: []`. No `cdk.context.json` was created.
      - **No approval prompt expected.** `cdk.json` doesn't set `requireApproval`, so the CLI default `broadening` applies (`node_modules/aws-cdk/lib/cli/cdk-toolkit.js` line 440). It prompts only for broadening IAM or security-group changes, and the templates contain no IAM or security-group resources.
      - **Q3 expectation: a metadata-only stack deploys.** The pinned CLI (2.1152.0) skips a stack only when `Object.keys(stack.template.Resources).length === 0` (`cdk-toolkit.js` lines 1645–1660: "stack has no resources, skipping deployment", or deleting the stack if it already exists). `CDKMetadata` is a key in `Resources`, so the count is 1, and CloudFormation accepts `AWS::CDK::Metadata` as the one required resource. Expect `CREATE_COMPLETE` for both stacks. To confirm from the user's CLI output: each stack prints `✅  TennisDev-…` and no "stack has no resources" warning.
    - **User-run evidence (R12.2 satisfied):**
      - `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App`, run by the user with the shell in `infrastructure/cdk.out`. Synthesis took 4.23s. Both templates were built and published to the bootstrap bucket. There was no approval prompt and no "stack has no resources, skipping deployment" warning. `✅ TennisDev-Stateful` (5.95s), `✅ TennisDev-App` (5.73s), total 36.64s. `TennisDev-App` stack ARN: `arn:aws:cloudformation:eu-west-2:711801599713:stack/TennisDev-App/853f4620-014e-11f2-9d08-02ffc3514415`.
      - `describe-stacks --stack-name TennisDev-Stateful --region eu-west-2`: `StackStatus` `CREATE_COMPLETE`, `CreationTime` `2026-12-26T17:05:03Z`, tags `Project=tennis-notifier`, `ManagedBy=cdk`, `Stage=dev`, `EnableTerminationProtection` `false`, parameter `BootstrapVersion` resolved to `34`, `RoleARN` `cdk-hnb659fds-cfn-exec-role`.
      - `describe-stacks --stack-name TennisDev-App --region eu-west-2`: `StackStatus` `CREATE_COMPLETE`, `CreationTime` `2026-12-26T17:05:15Z`, the same three tags, `EnableTerminationProtection` `false`, `BootstrapVersion` resolved to `34`.
      - Status, tags and termination protection match the synthesised manifest above (D10, D13).
      - **Q3 answer: yes.** A stack whose only resource is `AWS::CDK::Metadata` deploys and reaches `CREATE_COMPLETE`, as expected from the CLI source.
      - **Stray-artifact check (agent, no credentials):** no `cdk.context.json` exists anywhere under `infrastructure/`, which matches what the user saw. The only `cdk.json` is `infrastructure/cdk.json`. `infrastructure/cdk.out/cdk.out` exists, but it is a 20-byte file containing `{"version":"55.0.0"}`, not a nested folder. It is the cloud assembly's standard version marker, written on every synth, and its version matches `manifest.json`. It is git-ignored (`.gitignore:14:cdk.out/`), so it was left in place. The only files changed since 17:03 outside `node_modules` and `.git` are the regenerated `infrastructure/cdk.out/*` files (all git-ignored) and this spec's `tasks.md`/`tasks.meta.json`. The synth output went to `infrastructure/cdk.out`, not to a nested folder. `git status` shows no new tracked or untracked files from the deploy: `infrastructure/cdk.out/` appears only under `--ignored`, and the staged legacy renames are unchanged.

- [x] 12. Update docs and close out
  - [x] 12.1 Update README.md
    - Workspace layout, `legacy/` as the live system's location, `npm run verify` and the other root scripts, the user-run bootstrap and dev deploy commands with the `aws-vault exec tennis --` prefix; point to `docs/architecture/` instead of root `ARCHITECTURE.md` for the design (Q1)
    - _Requirements: 13.1_
    - **Result:** `README.md` updated; root `SPEC.md`/`ARCHITECTURE.md` untouched. New "Repository status" section: the live system is in `legacy/` (moved unchanged, own installs, not workspaces), and the target design is the drawio plus `docs/architecture/`; root `SPEC.md`/`ARCHITECTURE.md` are named as out of date. "Project Structure" shows the root config files, `scripts/`, `backend/`, `packages/api-contracts/`, the new `infrastructure/` and `legacy/`. New "Workspaces" section: root `npm install`, a table of all seven root scripts matching `package.json`, the eight `verify` steps (runs all, summary, exit 1, Docker precheck, credential-free synth), and the user-run bootstrap and dev deploy commands with `aws-vault exec tennis --`, run from `infrastructure/` (not `cdk.out/`) after a passing `verify`, with the `--bootstrap-customer-key` cost warning. The legacy setup, build, deploy, test and contributing steps keep their content with paths moved to `legacy/lambda/` and `legacy/infrastructure/`. Two small changes to legacy guidance: the deploy uses `aws-vault exec tennis -- npx cdk deploy` (the app's own CLI 2.172 and the project's aws-vault rule) and the "without aws-vault" `cdk deploy` line is gone; the Testing section notes the pre-existing legacy failures recorded in 1.1. The Documentation list leads with `docs/architecture/`; `ARCHITECTURE.md` stays last, labelled as the out-of-date legacy architecture. No code changed, so no tests were run.
  - [x] 12.2 Update `docs/architecture/*` and AGENTIC_WORKFLOW.md
    - Every item listed in D23, using the answers recorded in 5.3, 8.2 and 11.2 for INFRASTRUCTURE.md §12 items 1–3 and Q3/Q4/Q6
    - _Requirements: 13.3_
    - **Result:** edits to `docs/architecture/INFRASTRUCTURE.md`, `docs/architecture/SOFTWARE_ARCHITECTURE.md` and `docs/development/AGENTIC_WORKFLOW.md` only (AGENTIC_WORKFLOW.md lives in `docs/development/`). Each D23 item and where it was addressed:
      - **INFRASTRUCTURE.md §4 (D12):** tree adds `lib/app.ts` (`buildApp()`: stacks, tags, RequireRetention, cdk-nag); `bin/app.ts` is the only importer of config values; a paragraph after the tree says why the wiring is in `lib/` and what S01 built.
      - **INFRASTRUCTURE.md §8 (D12, D15, D16):** cdk-nag registered in `buildApp()`, v3 API confirmed against 3.1.0 (the "(verify)" is removed); new bullet on the failure mode (`app.synth()` throws `ValidationFailed`, findings in `validation-report.json`, RequireRetention errors in the same report); strict mode runs in `npm run synth` and the verify `synth` step; IAM4 and IAM5 rows give the exact acknowledged IDs and constructs; the Aspect paragraph adds READONLY priority, the `requireRetainedTables` mode per stack, and annotations-only.
      - **INFRASTRUCTURE.md §3 bootstrap row (D18):** it was an upgrade of the existing eu-west-2 bootstrap with `--termination-protection`; records version 34, qualifier `hnb659fds`, `FileAssetsBucketKmsKeyId` `AWS_MANAGED_KEY`, and the `--bootstrap-customer-key` cost warning. Same table: CLI pin `2.1152.0`, `constructs ^10.5.1`, esbuild row resolved (Docker fallback), `cdk.json` row (flags from the pinned init template kept in the fixture; weak-reference flag confirmed in aws-cdk-lib 2.279.0, added in 2.254.0), `cdk.context.json` (none yet, no lookups), Lint row (`projectService` for `infrastructure/**` only; its tsconfig must cover every linted file).
      - **INFRASTRUCTURE.md §10 (D8, D22):** synth needs no `aws-vault` (`npm run synth`, credential-free); new root-scripts table per D22; steps table adds Verify (before every deploy) and Deploy (dev) rows and says where each command runs; new "Empty stacks" paragraph with the Q3 answer (metadata-only stacks deploy; keep version reporting on, or `validateAgainstDefaultRules` fails synth with `F0001`).
      - **INFRASTRUCTURE.md §12 items 1–3:** item 1 API names confirmed, plus Q4's `AwsSolutions-L1` / `NODEJS_26_X` answer; APIG4/COG4 left open for S07. Item 2 Docker fallback confirmed; `createRequire` banner left open with the failure symptom and the banner to add. Item 3 answered (no, the construct sets `NODE_OPTIONS`). §5 `bundling` and `environment` rows point at these answers, and a paragraph after the §5 sketch lists how the built construct differs (`logGroup` property, the two eslint-disable lines and why, nag acknowledgements).
      - **INFRASTRUCTURE.md §14 item 4:** moved to Decided (dev stage exists, alarms off, `retainData: false`, deployed empty in S01); the "Still open" heading is removed because nothing is left under it. Matching §2 edits: the diagram's dev label drops "(optional)", the Stages paragraph describes the dev stage, plain `Stack`s, `TennisAccount` env and the tags, the config paragraph adds the R7.3 rule (lib/ may only `import type` from config), and a note says the built `StageConfig` has four fields. Status banner now says partly built.
      - **SOFTWARE_ARCHITECTURE.md §8 (D7, D22, legacy/):** tree adds the root lockfile, ESLint/Jest configs, `scripts/` and `legacy/`; new root-scripts table; layer rules listed by rule name with the `adapters/dynamodb/streams/` exception and `no-circular`, enforced by the verify `layer-rules` step; one paragraph on how the rules are tested (fixtures, non-enumerable `layerRules`, ESM-only dependency-cruiser run through `tsx`). Related small edits: status banner, a note in §10 that the current code is under `legacy/`, and §11 step 8 says remove `legacy/`.
      - **AGENTIC_WORKFLOW.md §3 step 1 (D4):** `tsc --noEmit -p` per project through `npm run build`, with the reason project references aren't used. The table now gives each step's name and real command from `scripts/verify.ts` (Docker precheck, credential-free synth) instead of "illustrative", and a paragraph states the run-every-step / summary / exit-1 behaviour.
      - Not edited: root `SPEC.md`, `ARCHITECTURE.md`, `README.md`, `docs/development/SPEC_IMPLEMENTATION_PLAN.md`, `legacy/`. Docs-only change, so no tests were run (ESLint ignores `docs/`).
  - [x] 12.3 Mark S01 done in SPEC_IMPLEMENTATION_PLAN.md
    - Mark S01 done; replace the "find out which region" paragraph with the confirmed eu-west-2 / `tennis` profile fact; record any scope change from this spec, including dropping the legacy `cdk diff` check from S01's Must-not-change (D17)
    - _Requirements: 13.2_
    - **Result:** edits to `docs/development/SPEC_IMPLEMENTATION_PLAN.md` only. The file had no per-spec status marker, so S01's table gets a new first row `Status: Done (December 2026)` with the verify and dev-deploy evidence pointer. The Must-not-change row now lists the checks actually used (100% renames, unchanged legacy test counts, legacy `cdk synth`) instead of the `cdk diff`. A new `Scope changes` row records: no legacy `cdk diff` (D17); ran without S00, so no hooks/agents/permission rules, tests by the normal task agent, `verify` built from scratch (Q2, D21); root `SPEC.md`/`ARCHITECTURE.md` untouched (Q1); bootstrap was an upgrade with termination protection (D18); `createRequire` banner deferred to S02 (Q6). The "find out which region" paragraph is replaced by the confirmed fact: `TennisNotifierStack` in eu-west-2, account `711801599713`, profile `tennis`, bootstrap v34 with termination protection, CloudFront web ACL in us-east-1 as the one exception. §1's "current system stays live" bullet now names the `legacy/` paths. Not recorded as scope changes: D16 (cdk-nag acknowledgements, within exit criterion 4) and D12/D8 wiring and credential-free synth (architecture changes, handled in 12.2). The top-level `Status: proposed` banner (plan as a whole) is unchanged.
  - [x] 12.4 Run the final verify
    - Run `npm run verify` and paste the summary here; check `git status` shows no stray files and the legacy paths are still pure renames
    - _Requirements: 11.2, 13.3_
    - **Result (ready to commit):**
      - **`npm run verify`:** exit 0. `npm audit` still reports 18 moderate, 0 high.
        ```
        Verify summary:
          PASS  typecheck                3.7s
          PASS  lint                     7.4s
          PASS  layer-rules              0.7s
          PASS  unit                     3.1s
          PASS  integration              0.6s
          PASS  infrastructure-tests     6.3s
          PASS  synth                    4.7s
          PASS  audit                    1.3s
        All 8 steps passed.
        ```
      - **Legacy renames:** `git diff --cached -M --name-status` gives 42 entries, all `R100`, and nothing else is staged. `--stat`: 42 files changed, 0 insertions, 0 deletions. `git diff --stat -- legacy/` is empty, so nothing under `legacy/` has unstaged changes.
      - **Modified tracked files:** `.gitignore` (the D2 change from 2.1: `!/package-lock.json`, and `cdk.context.json` is no longer ignored), `README.md`, `docs/architecture/INFRASTRUCTURE.md`, `docs/architecture/SOFTWARE_ARCHITECTURE.md`, `docs/development/AGENTIC_WORKFLOW.md`, `docs/development/SPEC_IMPLEMENTATION_PLAN.md`. All of them are 12.1–12.3 or 2.1 edits.
      - **Untracked files (`--untracked-files=all`):** all are S01 deliverables: root `package.json`, `package-lock.json`, `tsconfig.base.json`, `jest.config.mjs`, `eslint.config.mjs`, `.dependency-cruiser.cjs`; `scripts/{verify,synth}.ts`, `scripts/tsconfig.json`, `scripts/test/{workspace,lint,verify}.test.ts`; `backend/` (package.json, tsconfig.json, the `.gitkeep` files, the architecture tests and `cruise-layers.mts`, the layer fixtures); `packages/api-contracts/{package.json,tsconfig.json,src/index.ts}`; `infrastructure/` (package.json, tsconfig.json, cdk.json, jest.config.mjs, `bin/`, `lib/`, `test/` with helpers, fixtures and `__snapshots__/snapshot.test.ts.snap`); `.kiro/specs/01-foundation/{.config.kiro,requirements.md,design.md,tasks.md,tasks.meta.json}`. There are no temp files, no generated `.js`/`.d.ts`, no coverage folder, no `cdk.context.json`, and no `backend/test/fixtures/layers/generated-*` folder.
      - **One untracked file that isn't from S01:** `.kiro/specs/00-dev-workflow/tasks.meta.json` (dated 13:42, before this spec's `design.md` at 14:27). It is Kiro's execution history from the deferred S00 spec, and it is the only file in that folder. It was left in place. Leave it out of the S01 commit.
      - **Ignored files (not counting `node_modules/` and `legacy/`):** `infrastructure/cdk.out/*` (synth output, ignored by `cdk.out/`) and `har/*.har`, which predates this spec. Tracked files that predate this spec and are unchanged: `response.json`, `response2.json`, `scripts/investigate-clubspark.ts`, `.kiro/hooks/*.json`.
      - **createRequire consistency:** INFRASTRUCTURE.md §12 item 2 says "the first spec that adds a runtime dependency". SPEC_IMPLEMENTATION_PLAN.md says S02. S02's scope (orchestrator, worker and stream-handler Lambdas, with the Powertools logger and batch processor) makes it the first spec to bundle runtime dependencies, so the two docs agree. No edit was made.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Every other test sub-task is required, because it is the test-first step for the sub-task after it.
- There are no agent safety hooks, custom agents or permission rules while S00 is deferred (design Q2). The user approves every shell command manually, and runs every **USER-RUN** step personally.
- No task needs `test-author`, `spec-reviewer`, `cdk-reviewer` or any S00 hook.
- Keep each sub-task's diff reviewable in a few minutes; split anything above about 300 changed lines, not counting the lockfile, generated files and fixtures.
- Root `SPEC.md` and `ARCHITECTURE.md` stay untouched (design Q1). The drawio and `docs/architecture/` are the source of truth.
- Cost: empty stacks and the bootstrap upgrade add about $0 a month (design Cost section); nothing here approaches £5.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["3.1", "4.1"] },
    { "id": 6, "tasks": ["3.2"] },
    { "id": 7, "tasks": ["4.2"] },
    { "id": 8, "tasks": ["4.3", "5.1"] },
    { "id": 9, "tasks": ["5.2"] },
    { "id": 10, "tasks": ["5.3"] },
    { "id": 11, "tasks": ["6.1"] },
    { "id": 12, "tasks": ["6.2"] },
    { "id": 13, "tasks": ["7.1"] },
    { "id": 14, "tasks": ["7.2"] },
    { "id": 15, "tasks": ["7.3", "8.1", "9.1"] },
    { "id": 16, "tasks": ["8.2"] },
    { "id": 17, "tasks": ["9.2"] },
    { "id": 18, "tasks": ["10"] },
    { "id": 19, "tasks": ["11.1"] },
    { "id": 20, "tasks": ["11.2"] },
    { "id": 21, "tasks": ["12.1", "12.2", "12.3"] },
    { "id": 22, "tasks": ["12.4"] }
  ]
}
```
