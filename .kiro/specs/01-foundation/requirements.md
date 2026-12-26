# Requirements Document

## Introduction

S01 (`01-foundation`) turns the repository into npm workspaces with shared TypeScript, ESLint, Jest and
dependency-cruiser tooling, creates empty `backend/` and `packages/api-contracts/` workspaces, and creates a new CDK app
in `infrastructure/` with empty stacks, the shared `TennisFunction` construct, cdk-nag v3 and the `RequireRetention`
aspect. One command, `npm run verify`, checks all of it. The legacy system is moved unchanged to `legacy/` and keeps
running. These requirements are derived from [design.md](./design.md); criterion IDs are written `R<n>.<m>` elsewhere
(for example R9.1 is Requirement 9, criterion 1).

S01 implements no data access patterns, so no `AP-xx` appears below.

## Glossary

- **Repository**: the git repository at the workspace root, on branch `spec/01-foundation`.
- **Workspace_Root**: the root `package.json` and the shared configuration files beside it (`tsconfig.base.json`,
  `eslint.config.mjs`, `jest.config.mjs`, `.dependency-cruiser.cjs`).
- **Legacy_App**: the CDK app and Lambda code that deploy the live `TennisNotifierStack`, located under
  `legacy/infrastructure/` and `legacy/lambda/` after S01.
- **Live_Stack**: the deployed CloudFormation stack `TennisNotifierStack` in eu-west-2, account `711801599713`.
- **Infrastructure_App**: the new CDK app in the `infrastructure/` workspace.
- **Stage_Config**: the exported `stages` list in `infrastructure/lib/config.ts`.
- **Stateful_Stack**, **App_Stack**, **Account_Stack**: the stack classes `StatefulStack`, `AppStack` and
  `AccountStack`.
- **RequireRetention_Aspect**: the CDK aspect in `infrastructure/lib/aspects/RequireRetention.ts`.
- **Nag_Checks**: the cdk-nag v3 `AwsSolutionsChecks` plugin registered on the Infrastructure_App.
- **TennisFunction**: the construct in `infrastructure/lib/constructs/TennisFunction.ts`.
- **Layer_Rules**: the forbidden-dependency rules in `.dependency-cruiser.cjs`.
- **Verify_Command**: `npm run verify`, implemented by `scripts/verify.ts`.
- **Verify_Step**: one of the eight named steps the Verify_Command runs: `typecheck`, `lint`, `layer-rules`, `unit`,
  `integration`, `infrastructure-tests`, `synth`, `audit`.
- **Credential-free environment**: a process environment without `AWS_PROFILE`, `AWS_ACCESS_KEY_ID`,
  `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` and `AWS_VAULT`, with `AWS_CONFIG_FILE` and
  `AWS_SHARED_CREDENTIALS_FILE` pointing at a non-existent path and `AWS_EC2_METADATA_DISABLED=true`.
- **CDK metadata resource**: a resource of type `AWS::CDK::Metadata`.
- **User**: the project owner, who runs every command that uses the `tennis` aws-vault profile.

## Requirements

### Requirement 1: Legacy system moved unchanged

**User Story:** As the project owner, I want the old CDK app and Lambda code moved to `legacy/` without any change, so
that the live system keeps running and deploying while the new layout is built.

#### Acceptance Criteria

1. THE Repository SHALL contain the former `infrastructure/` tracked files under `legacy/infrastructure/` and the former `lambda/` tracked files under `legacy/lambda/`, each recorded by git as a 100% rename.
2. WHEN `npm test` runs in `legacy/lambda/` and in `legacy/infrastructure/`, THE Legacy_App tests SHALL produce the same pass and fail counts as they produced before the move.
3. THE Workspace_Root SHALL exclude `legacy/` from npm workspaces, type checking, linting, Layer_Rules and Jest projects.

### Requirement 2: Workspaces and TypeScript base

**User Story:** As a developer, I want one npm workspace tree with shared strict TypeScript settings, so that every
package builds the same way from one lockfile.

#### Acceptance Criteria

1. THE Workspace_Root SHALL declare the npm workspaces `backend`, `infrastructure` and `packages/*`.
2. THE Repository SHALL track the root `package-lock.json` in git.
3. THE Repository SHALL track `infrastructure/cdk.context.json` in git whenever that file exists.
4. THE Workspace_Root SHALL provide a `tsconfig.base.json` with `strict` set to `true` and `target` set to `ES2022`, and every workspace `tsconfig.json` SHALL extend `tsconfig.base.json`.
5. THE `backend` workspace SHALL contain the folders `src/domain`, `src/application`, `src/adapters`, `src/entrypoints`, `src/composition`, `src/config`, `test/unit`, `test/integration`, `test/contract`, `test/fakes` and `test/fixtures`, and SHALL contain no production source files.
6. THE `packages/api-contracts` workspace SHALL expose an entry module `src/index.ts` that exports no values.
7. THE Workspace_Root SHALL provide the npm scripts `build`, `test`, `test:unit`, `test:integration`, `lint`, `synth` and `verify`.
8. WHEN `npm run build` runs and any workspace has a TypeScript type error, THE Workspace_Root `build` script SHALL exit with a non-zero code.
9. WHEN `npm run synth` runs, THE Workspace_Root `synth` script SHALL run `cdk synth --strict` in the `infrastructure/` workspace in a credential-free environment.

### Requirement 3: Linting

**User Story:** As a developer, I want one lint configuration, so that common TypeScript and CDK mistakes are caught
before review.

#### Acceptance Criteria

1. THE Workspace_Root SHALL lint TypeScript files in `backend/`, `infrastructure/`, `packages/` and `scripts/` with the `@eslint/js` and `typescript-eslint` recommended rule sets.
2. THE Workspace_Root SHALL apply the `eslint-plugin-awscdk` recommended rule set to files under `infrastructure/`.
3. THE Workspace_Root SHALL exclude `legacy/`, `cdk.out`, `dist`, `node_modules`, `coverage`, `docs`, `har`, `scripts/investigate-*.ts` and `backend/test/fixtures/layers/` from linting.

### Requirement 4: Jest projects

**User Story:** As a developer, I want separate unit and integration Jest projects, so that fast tests and
Docker-backed tests can run on their own.

#### Acceptance Criteria

1. THE Workspace_Root SHALL define Jest projects named `unit` and `integration` that `jest --selectProjects <name>` selects individually.
2. THE `unit` Jest project SHALL run test files under `backend/test/unit/`, `backend/test/contract/`, `packages/*/test/` and `scripts/test/`.
3. THE `integration` Jest project SHALL run test files under `backend/test/integration/`.
4. WHEN the `integration` Jest project is run with `--passWithNoTests` and contains no test files, THE `integration` Jest project SHALL exit with code 0.

### Requirement 5: Layer dependency rules

**User Story:** As a developer, I want the hexagonal layer rules enforced automatically, so that the domain stays free
of I/O and AWS dependencies as code is added.

#### Acceptance Criteria

1. WHEN a file under `backend/src/domain/` imports from `application/`, `adapters/`, `entrypoints/`, `composition/`, `config/`, `@aws-sdk/*` or `@aws-lambda-powertools/*`, THE Layer_Rules SHALL report an error-severity violation named `domain-is-pure`.
2. WHEN a file under `backend/src/application/` imports from `adapters/`, `entrypoints/`, `composition/` or `@aws-sdk/*`, THE Layer_Rules SHALL report an error-severity violation named `application-no-infra`.
3. WHEN a file under `backend/src/adapters/` imports from `entrypoints/` or `composition/`, THE Layer_Rules SHALL report an error-severity violation named `adapters-no-inbound`.
4. WHEN a file under `backend/src/entrypoints/` imports from `adapters/` outside `adapters/dynamodb/streams/`, THE Layer_Rules SHALL report an error-severity violation named `adapters-only-via-composition`.
5. WHEN files under `backend/src/` form a circular import, THE Layer_Rules SHALL report an error-severity violation named `no-circular`.
6. WHEN every import under the cruised source tree follows the rules in criteria 1 to 5, including an import from `entrypoints/` into `adapters/dynamodb/streams/`, THE Layer_Rules SHALL report zero violations.
7. IF the Layer_Rules report any violation in `backend/src/`, THEN THE Verify_Command SHALL mark the `layer-rules` Verify_Step as failed.

### Requirement 6: Infrastructure toolchain

**User Story:** As a developer, I want the new CDK app on current, pinned tooling, so that later specs can use the CDK
features the architecture relies on and synthesis is reproducible.

#### Acceptance Criteria

1. THE Infrastructure_App SHALL declare `aws-cdk-lib` with the range `^2.279.0` and `constructs` with a range whose minimum is at least `10.5.1`.
2. THE Infrastructure_App SHALL declare the `aws-cdk` CLI as a devDependency with an exact version and no range operator.
3. THE Infrastructure_App SHALL declare `cdk-nag` version 3, `tsx` and `esbuild` as devDependencies.
4. THE Infrastructure_App `cdk.json` SHALL set `app` to `npx tsc --noEmit && npx tsx bin/app.ts`.
5. THE Infrastructure_App `cdk.json` SHALL contain every feature flag that the pinned CLI's `cdk init app --language typescript` template sets, plus `@aws-cdk/core:defaultCrossStackReferences` with the value `"weak"`.

### Requirement 7: Stage configuration

**User Story:** As the project owner, I want both stages defined explicitly in code, so that synthesis doesn't depend on
whoever runs it.

#### Acceptance Criteria

1. THE Stage_Config SHALL define exactly two stages, `prod` and `dev`, each with account `711801599713` and region `eu-west-2`.
2. THE Stage_Config SHALL set `alarms` and `retainData` to `true` for `prod` and to `false` for `dev`.
3. THE Infrastructure_App SHALL import Stage_Config only from `infrastructure/bin/app.ts`, and source files under `infrastructure/lib/` SHALL contain no reference to `process.env`.

### Requirement 8: Empty stacks

**User Story:** As a developer, I want the target stacks to exist from the start, so that later specs only add
constructs to them.

#### Acceptance Criteria

1. WHEN the Infrastructure_App is synthesised, THE Infrastructure_App SHALL produce exactly the stacks `TennisProd-Stateful`, `TennisProd-App`, `TennisDev-Stateful`, `TennisDev-App` and `TennisAccount`, each with the account and region of its stage (`TennisAccount` uses the `prod` stage).
2. THE Infrastructure_App SHALL set termination protection on each Stateful_Stack equal to its stage's `retainData` value, and SHALL leave termination protection off on every App_Stack and on the Account_Stack.
3. THE Infrastructure_App SHALL tag every stack with `Project=tennis-notifier`, `ManagedBy=cdk` and `Stage` equal to `prod`, `dev` or, for the Account_Stack, `account`.
4. THE Stateful_Stack, App_Stack and Account_Stack SHALL contain no resources other than CDK metadata resources.
5. WHEN `npx cdk synth --strict` runs in the `infrastructure/` workspace in a credential-free environment, THE Infrastructure_App SHALL synthesise every stack and exit with code 0.

### Requirement 9: Compliance checks at synthesis

**User Story:** As the project owner, I want retention rules and AWS security checks to fail synthesis, so that
non-compliant infrastructure can't be deployed by accident.

#### Acceptance Criteria

1. IF a stack contains a `CfnLogGroup` without `retentionInDays`, THEN THE RequireRetention_Aspect SHALL add an error annotation at that log group's construct path, so that `cdk synth` fails.
2. WHERE `requireRetainedTables` is `true`, IF a stack contains a `CfnTable` or `CfnGlobalTable` whose deletion policy or update-replace policy is not `Retain`, THEN THE RequireRetention_Aspect SHALL add an error annotation at that table's construct path.
3. WHERE `requireRetainedTables` is `false`, THE RequireRetention_Aspect SHALL add no annotation for tables, and THE RequireRetention_Aspect SHALL leave every construct's properties unchanged in both modes.
4. THE Infrastructure_App SHALL apply the RequireRetention_Aspect with read-only priority to every stack, with `requireRetainedTables` equal to the stage's `retainData` value and `true` for the Account_Stack.
5. THE Infrastructure_App SHALL register the Nag_Checks on the app, and IF any Nag_Checks finding is not acknowledged, THEN synthesis SHALL fail.
6. THE Infrastructure_App SHALL acknowledge each Nag_Checks finding by its finding-level ID on the construct that produces it, with a non-empty reason.

### Requirement 10: TennisFunction defaults

**User Story:** As a developer, I want one Lambda construct with the agreed defaults, so that every function in later
specs is cheap, observable and compliant without repeating settings.

#### Acceptance Criteria

1. THE TennisFunction SHALL create a function with runtime `nodejs26.x` and architecture `arm64`.
2. THE TennisFunction SHALL set memory to the given `memorySize`, or to 256 MB when no `memorySize` is given.
3. THE TennisFunction SHALL set the function timeout to the given `timeout`, and `timeout` SHALL be a required prop.
4. THE TennisFunction SHALL set the log format to JSON, the application log level to `INFO` and the system log level to `WARN`.
5. THE TennisFunction SHALL create a dedicated log group with 30-day retention and a `Delete` removal policy, and SHALL attach that log group to the function.
6. THE TennisFunction SHALL set X-Ray tracing to `Active`.
7. THE TennisFunction SHALL bundle the entry as minified ESM with source maps, `mainFields` `module` then `main`, the AWS SDK bundled, the repository root as project root and the root `package-lock.json` as the lockfile.
8. THE TennisFunction SHALL set the environment variables `POWERTOOLS_SERVICE_NAME` (the construct ID) and `NODE_OPTIONS=--enable-source-maps`, plus every variable in the given `environment`.
9. THE TennisFunction SHALL set no function name and no reserved concurrency.
10. WHEN a stack containing only a TennisFunction is checked by the Nag_Checks, THE TennisFunction SHALL produce no unacknowledged finding, with only the `AwsSolutions-IAM4` finding for `AWSLambdaBasicExecutionRole` and the `AwsSolutions-IAM5[Resource::*]` finding for X-Ray acknowledged.

### Requirement 11: Verify command

**User Story:** As the project owner, I want one command that decides whether work is done, so that "done" always means
the same checks passed.

#### Acceptance Criteria

1. WHEN the Verify_Command runs, THE Verify_Command SHALL run the Verify_Steps in this order: `typecheck`, `lint`, `layer-rules`, `unit`, `integration`, `infrastructure-tests`, `synth`, `audit`.
2. WHEN every Verify_Step passes, THE Verify_Command SHALL print a summary listing every Verify_Step as passed and exit with code 0.
3. IF any Verify_Step fails, THEN THE Verify_Command SHALL exit with a non-zero code and print a summary that names every failed Verify_Step with its failure reason.
4. IF `docker info` fails when the `integration` Verify_Step starts, THEN THE Verify_Command SHALL mark the `integration` Verify_Step as failed with the reason "Docker is not available".
5. THE Verify_Command SHALL run the `synth` Verify_Step in a credential-free environment.
6. WHEN a Verify_Step fails, THE Verify_Command SHALL still run every later Verify_Step.
7. THE `audit` Verify_Step SHALL fail when `npm audit` reports a vulnerability of severity high or critical.
8. IF a TypeScript type error exists in the `backend`, `packages/api-contracts`, `infrastructure` or `scripts` project, THEN THE Verify_Command SHALL mark the `typecheck` Verify_Step as failed.
9. IF ESLint reports an error, THEN THE Verify_Command SHALL mark the `lint` Verify_Step as failed.

### Requirement 12: Bootstrap upgrade and dev deploy (user-run)

**User Story:** As the project owner, I want the bootstrap upgraded and the empty dev stacks deployed, so that the
deploy path is proven before any real resource depends on it.

#### Acceptance Criteria

1. WHEN the User runs `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/eu-west-2 --termination-protection` from `infrastructure/`, THE `CDKToolkit` stack in eu-west-2 SHALL report the bootstrap version of the pinned CLI and termination protection enabled.
2. WHEN the User runs `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/` after the Verify_Command has passed, THE stacks `TennisDev-Stateful` and `TennisDev-App` SHALL exist in eu-west-2 in a `*_COMPLETE` state with the tags from criterion 8.3.

### Requirement 13: Documentation close-out

**User Story:** As a developer, I want the docs to match what S01 built, so that the next spec starts from accurate
instructions.

#### Acceptance Criteria

1. THE README.md SHALL describe the workspace layout, the `legacy/` location of the live system, the Verify_Command, and the user-run bootstrap and dev deploy commands with the `aws-vault exec tennis --` prefix.
2. THE SPEC_IMPLEMENTATION_PLAN.md SHALL mark S01 as done and SHALL record the confirmed eu-west-2 region of the Live_Stack in place of the "find out which region" item.
3. WHEN a decision in design.md changes or settles an item in `docs/architecture/`, THE corresponding `docs/architecture/` file SHALL be updated to match, including INFRASTRUCTURE.md §12 items resolved during S01 and §14 item 4 (dev stage).
