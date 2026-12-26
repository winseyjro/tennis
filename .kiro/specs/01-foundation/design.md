# Design Document: 01-foundation

## Overview

S01 sets up the repository the rest of the plan builds on. It turns the repo into npm workspaces with shared
TypeScript, ESLint, Jest and dependency-cruiser settings, creates empty `backend/` and `packages/api-contracts/`
workspaces, and creates a new CDK app in `infrastructure/` with three empty stacks per the target design. The new app
carries the shared `TennisFunction` construct, cdk-nag v3 and the `RequireRetention` aspect from the start, so every
later spec inherits them. A single `npm run verify` command checks all of it.

The current system keeps running throughout. Its code is moved, unchanged, to `legacy/infrastructure/` and
`legacy/lambda/`, so the new `infrastructure/` workspace can take the old folder name while the old app still deploys
from its new path. Because every legacy file is a pure rename, the live `TennisNotifierStack` is not re-checked with
`cdk diff` (D17).

S01 ends with two steps that need deploy credentials, which the user runs: upgrading the existing CDK bootstrap in
eu-west-2, and deploying the empty dev stacks to prove the deploy path works (gate 5).

## Scope

- Move `infrastructure/` → `legacy/infrastructure/` and `lambda/` → `legacy/lambda/` with `git mv` (no content edits).
- Root `package.json` with npm workspaces (`backend`, `infrastructure`, `packages/*`), root scripts (`build`, `test`,
  `lint`, `synth`, `verify`; D22), one committed root `package-lock.json`.
- `tsconfig.base.json` (strict, ES2022) and a `tsconfig.json` per workspace.
- ESLint flat config (`eslint.config.mjs`): typescript-eslint everywhere, `eslint-plugin-awscdk` in `infrastructure/`.
- Root Jest config with two projects, `unit` and `integration`.
- `.dependency-cruiser.cjs` with the layer rules from SOFTWARE_ARCHITECTURE.md §8, plus tests that prove each rule
  fires.
- Empty `backend/` (the §8 folder layout, no production code) and `packages/api-contracts/` (empty entry module).
- New `infrastructure/` workspace: `aws-cdk-lib ^2.279`, `constructs ^10.5.1`, exact `aws-cdk` CLI pin, `tsx`,
  `esbuild`, the recommended `cdk.json`, `lib/config.ts` (prod and dev, eu-west-2), empty `StatefulStack`,
  `AppStack`, `AccountStack`, the `TennisFunction` construct, cdk-nag v3 `AwsSolutionsChecks`, the `RequireRetention`
  aspect, and tags.
- `npm run verify` (all eight steps from AGENTIC_WORKFLOW.md §3).
- `.gitignore` changes needed by the above (D2).
- USER-RUN: the bootstrap upgrade in eu-west-2 and the dev deploy of the empty stacks.
- Close-out: README.md for the new layout and `verify`; mark S01 done in SPEC_IMPLEMENTATION_PLAN.md; update
  `docs/architecture/*` where a decision below changes them.

## Out of scope

- Everything in S00 (deferred): agent hooks, custom agents, skills, steering rewrite, permission template, gitleaks
  pre-commit hook, the `tennis-agent` profile. S01 depends on none of it.
- Rewriting root `SPEC.md` and `ARCHITECTURE.md` (stale; see Open questions).
- Any domain, application or adapter code (S02 onwards), backend runtime dependencies (SDK, Powertools, Zod).
- Any AWS resource inside the new stacks: tables, user pool, functions, queues, budget, alarms.
- Deploying `TennisProd-*` or `TennisAccount`. The agent never deploys prod.
- CI (GitHub Actions). `frontend/`.

## Must not change

| Item | Rule | How it's checked |
|---|---|---|
| Legacy code (`infrastructure/**`, `lambda/**` before the move) | Moved only. Every file is a 100% rename. | `git diff --cached -M --stat` shows only renames for these paths |
| Live `TennisNotifierStack` (eu-west-2, profile `tennis`) | Not deployed or changed by S01 | No legacy deploy in any task. No `cdk diff` against the live stack (D17, user decision); the rename check and legacy `cdk synth` cover the move |
| Legacy toolchain | Keeps its own `node_modules`, `aws-cdk-lib 2.172.0`, CLI 2.172.0, `ts-node` | `legacy/` is not a workspace; root tooling ignores it |
| Legacy asset path | `path.join(__dirname, "../../lambda")` still resolves (to `legacy/lambda`) | Legacy `cdk synth` succeeds after the move |
| Deployed AWS resources | Nothing changes except CDKToolkit (upgrade + termination protection) and the two new empty dev stacks | Gate 5 evidence |
| `docs/reference/`, `har/`, `scripts/investigate-clubspark.ts`, root `tasks.md`, `response*.json`, `.kiro/hooks/*` | Untouched | Diff review |
| Root `SPEC.md`, `ARCHITECTURE.md` | Untouched (user decision) | Diff review |

## References

S01 implements these sections. They are linked, not copied; where this design says "per §x", the linked section is
authoritative.

**Source of truth.** The target architecture is the drawio diagram together with `docs/architecture/`. The root
`ARCHITECTURE.md` and `SPEC.md` are out of date and are **not** design inputs for this spec; where they disagree with
the drawio or `docs/architecture/`, the drawio and `docs/architecture/` win (Q1).

- [`docs/architecture/component-architecture.drawio`](../../../docs/architecture/component-architecture.drawio): the
  target system (account in eu-west-2, CloudFront web ACL in us-east-1). S01 creates the empty `StatefulStack` and
  `AppStack` containers shown there. The diagram doesn't show `AccountStack` (budget only); it comes from
  INFRASTRUCTURE.md §2.
- [SOFTWARE_ARCHITECTURE.md §8](../../../docs/architecture/SOFTWARE_ARCHITECTURE.md#8-folder-structure): folder layout and
  dependency-cruiser layer rules. §11 step 1: workspace and tooling.
- [INFRASTRUCTURE.md §2](../../../docs/architecture/INFRASTRUCTURE.md#2-stacks-and-stages): stacks, stages, explicit env,
  `StageConfig`, physical names, logical-ID stability.
- [INFRASTRUCTURE.md §3](../../../docs/architecture/INFRASTRUCTURE.md#3-project-setup): workspaces, CLI pin, library
  version, `tsx`, esbuild, `cdk.json`, `cdk.context.json`, ESLint plugin, bootstrap.
- [INFRASTRUCTURE.md §4](../../../docs/architecture/INFRASTRUCTURE.md#4-constructs): `infrastructure/` file layout.
- [INFRASTRUCTURE.md §5](../../../docs/architecture/INFRASTRUCTURE.md#5-lambda-the-tennisfunction-construct):
  `TennisFunction` props.
- [INFRASTRUCTURE.md §8](../../../docs/architecture/INFRASTRUCTURE.md#8-compliance-cdk-nag): cdk-nag setup, suppression
  policy, `RequireRetention`.
- [INFRASTRUCTURE.md §10](../../../docs/architecture/INFRASTRUCTURE.md#10-deployment-workflow): scripts and deploy
  commands.
- [AGENTIC_WORKFLOW.md §3](../../../docs/development/AGENTIC_WORKFLOW.md#3-verification): the `verify` steps.
- [SPEC_IMPLEMENTATION_PLAN.md §3 S01](../../../docs/development/SPEC_IMPLEMENTATION_PLAN.md#s01--01-foundation-monorepo-tooling-and-an-empty-cdk-app).

## Confirmed facts

- The legacy `TennisNotifierStack` is deployed in **eu-west-2** with the aws-vault profile `tennis`. This replaces the
  plan's "find out which region the old stack is deployed in" item.
- AWS account `711801599713` is used for both prod and dev, and its ID is committed in `config.ts` (user decision).
- eu-west-2 is **already bootstrapped** with the default qualifier: the legacy assets manifest references
  `cdk-hnb659fds-assets-711801599713-eu-west-2`. S01's bootstrap step is therefore an upgrade, not a first bootstrap.
- Local toolchain: Node 26.13.1, npm 11.20.0, Docker running.
- Current npm versions: `aws-cdk-lib` 2.279.0, `aws-cdk` 2.1152.0, `cdk-nag` 3.1.0 (peer `aws-cdk-lib ^2.257.0`,
  `constructs ^10.5.1`), `dependency-cruiser` 18.9.1, `eslint-plugin-awscdk` 4.4.7 (peer `typescript >=4.8.4 <6.1.0`,
  flat config supported).
- The cdk-nag 3.1.0 README confirms the v3 API: `Validations.of(app).addPlugins(new AwsSolutionsChecks(app, ...))` and
  `Validations.of(construct).acknowledge({ id, reason })`, with finding-level IDs such as
  `AwsSolutions-IAM5[Resource::*]`. This settles the first half of INFRASTRUCTURE.md §12 item 1.

## Architecture

### Repository layout after S01

```
tennis_app/
├── package.json                 # workspaces, root scripts (build, test, lint, synth, verify, test:unit, test:integration)
├── package-lock.json            # committed (D2)
├── tsconfig.base.json
├── eslint.config.mjs
├── jest.config.mjs              # projects: unit, integration
├── .dependency-cruiser.cjs
├── scripts/
│   ├── verify.ts                # npm run verify (D8)
│   ├── tsconfig.json
│   └── test/verify.test.ts
├── backend/                     # SOFTWARE_ARCHITECTURE.md §8 layout, folders kept with .gitkeep
│   ├── package.json, tsconfig.json
│   ├── src/{domain,application,adapters,entrypoints,composition,config}/
│   └── test/{unit,integration,contract,fakes,fixtures}/
│       ├── unit/architecture/layer-rules.test.ts
│       └── fixtures/layers/     # deliberate violations, excluded from tsc and ESLint
├── packages/api-contracts/
│   ├── package.json, tsconfig.json
│   └── src/index.ts             # export {};
├── infrastructure/              # NEW app, INFRASTRUCTURE.md §4 layout
│   ├── package.json, tsconfig.json, cdk.json, jest.config.mjs
│   ├── bin/app.ts               # reads config, calls buildApp
│   ├── lib/
│   │   ├── app.ts               # buildApp(): stacks, tags, aspects, cdk-nag
│   │   ├── config.ts
│   │   ├── stacks/{StatefulStack,AppStack,AccountStack}.ts
│   │   ├── constructs/TennisFunction.ts
│   │   └── aspects/RequireRetention.ts
│   └── test/
│       ├── fixtures/handler.ts  # entry used only by TennisFunction tests
│       └── *.test.ts
└── legacy/
    ├── infrastructure/          # old CDK app, unchanged (CDK 2.172, own node_modules)
    └── lambda/                  # old Lambda code, unchanged
```

### CDK app

```mermaid
flowchart TB
    CFG["lib/config.ts<br/>stages: prod, dev"] --> BIN["bin/app.ts<br/>(only reader of config)"]
    BIN --> BUILD["lib/app.ts buildApp()"]
    BUILD --> NAG["Validations.of(app)<br/>AwsSolutionsChecks"]
    subgraph PROD["prod (retainData, alarms)"]
        PS["TennisProd-Stateful<br/>terminationProtection: true"]
        PA["TennisProd-App"]
    end
    subgraph DEV["dev"]
        DS["TennisDev-Stateful<br/>terminationProtection: false"]
        DA["TennisDev-App"]
    end
    ACC["TennisAccount<br/>(prod env)"]
    BUILD --> PROD
    BUILD --> DEV
    BUILD --> ACC
    RR["RequireRetention aspect<br/>(READONLY priority)"] -.applied to.-> PS & PA & DS & DA & ACC
```

All five stacks are empty apart from CDK's own metadata in S01. Stateful → App typed props arrive with the first
stateful resource (S04); S01 adds no props it doesn't use.

### Verify pipeline

```mermaid
sequenceDiagram
    participant U as npm run verify
    participant V as scripts/verify.ts
    participant S as each step
    U->>V: tsx scripts/verify.ts
    loop for each of 8 steps, in order
        V->>S: run (inherit stdio)
        S-->>V: exit code
        V->>V: record passed / failed (+ reason)
    end
    V-->>U: summary table, exit 0 only if every step passed
```

## Components and Interfaces

All code is TypeScript in strict mode. Signatures are binding; bodies are left to the tasks.

### `infrastructure/lib/config.ts`

```typescript
export type StageName = "prod" | "dev";

export interface StageConfig {
  readonly stage: StageName;
  readonly env: { readonly account: string; readonly region: string };
  readonly alarms: boolean;      // INFRASTRUCTURE.md §2: off in dev
  readonly retainData: boolean;  // RETAIN + deletion/termination protection when true
}

export const ACCOUNT_ID = "711801599713";
export const REGION = "eu-west-2";

export const stages: readonly StageConfig[]; // [prod, dev], values in D11
```

### `infrastructure/lib/app.ts`

```typescript
export interface StageStacks {
  readonly stateful: StatefulStack;
  readonly app: AppStack;
}

export interface BuiltApp {
  readonly stages: Readonly<Record<StageName, StageStacks>>;
  readonly account: AccountStack;
}

/** Builds every stack, applies tags, RequireRetention and cdk-nag. Used by bin/app.ts and by tests. */
export function buildApp(app: App, stages: readonly StageConfig[]): BuiltApp;

/** "prod" → "TennisProd", "dev" → "TennisDev". Construct IDs inside stacks never include the stage. */
export function stackPrefix(stage: StageName): string;
```

### Stacks (`infrastructure/lib/stacks/`)

```typescript
export interface StatefulStackProps extends StackProps { readonly config: StageConfig }
export class StatefulStack extends Stack {}   // terminationProtection = config.retainData

export interface AppStackProps extends StackProps { readonly config: StageConfig }
export class AppStack extends Stack {}

export class AccountStack extends Stack {}    // budget arrives in S08
```

### `infrastructure/lib/aspects/RequireRetention.ts`

```typescript
export interface RequireRetentionProps {
  /** true for prod stacks: every CfnTable / CfnGlobalTable must have DeletionPolicy and UpdateReplacePolicy Retain. */
  readonly requireRetainedTables: boolean;
}

export class RequireRetention implements IAspect {
  constructor(props: RequireRetentionProps);
  /** Adds an error annotation (Annotations.of(node).addError) per violation; never mutates the tree. */
  visit(node: IConstruct): void;
}
```

Rules checked:

| Node | Condition for an error |
|---|---|
| `logs.CfnLogGroup` | `retentionInDays` is undefined |
| `dynamodb.CfnTable`, `dynamodb.CfnGlobalTable` (only when `requireRetainedTables`) | `cfnOptions.deletionPolicy !== RETAIN` or `cfnOptions.updateReplacePolicy !== RETAIN` |

Registered with `Aspects.of(stack).add(new RequireRetention(...), { priority: AspectPriority.READONLY })` on every
stack, so it sees the tree after mutating aspects have run.

### `infrastructure/lib/constructs/TennisFunction.ts`

```typescript
export interface TennisFunctionProps {
  readonly entry: string;                       // absolute path to the handler file
  readonly timeout: Duration;                   // required: the 3 s default is never used
  readonly memorySize?: number;                 // default 256
  readonly environment?: Readonly<Record<string, string>>;
}

export class TennisFunction extends Construct {
  readonly fn: NodejsFunction;
  readonly logGroup: LogGroup;
  constructor(scope: Construct, id: string, props: TennisFunctionProps);
}

/** Repo root, from this file's location. Used for projectRoot and depsLockFilePath. */
export const REPO_ROOT: string;
```

Defaults are exactly the INFRASTRUCTURE.md §5 table. Fixed child IDs: `Function`, `Logs`. No `functionName`, no
reserved concurrency. Environment is `{ POWERTOOLS_SERVICE_NAME: id, NODE_OPTIONS: "--enable-source-maps",
...props.environment }`. cdk-nag acknowledgements are in D16.

### `.dependency-cruiser.cjs`

```typescript
// Shape (the file is CommonJS JavaScript, typed here for clarity)
type LayerRules = (srcRoot: string) => IForbiddenRuleType[]; // srcRoot e.g. "^backend/src/"
module.exports = { forbidden: layerRules("^backend/src/"), options: { /* tsConfig, doNotFollow node_modules */ } };
module.exports.layerRules = layerRules; // reused by the fixture tests
```

| Rule name | From | May not import |
|---|---|---|
| `domain-is-pure` | `domain/` | `application/`, `adapters/`, `entrypoints/`, `composition/`, `config/`, `@aws-sdk/*`, `@aws-lambda-powertools/*` |
| `application-no-infra` | `application/` | `adapters/`, `entrypoints/`, `composition/`, `@aws-sdk/*` |
| `adapters-no-inbound` | `adapters/` | `entrypoints/`, `composition/` |
| `adapters-only-via-composition` | `entrypoints/` | `adapters/`, except `adapters/dynamodb/streams/` (D7) |
| `no-circular` | anywhere in `backend/src` | circular dependencies |

All rules have severity `error`. Package rules match both the resolved `node_modules/@aws-sdk/` path and the bare
`@aws-sdk/` specifier, so a fixture that imports an uninstalled SDK package still trips the rule.

### `scripts/verify.ts`

```typescript
export interface VerifyStep {
  readonly name: string;                       // e.g. "typecheck", shown in the summary
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>; // undefined = remove the variable
  readonly precheck?: () => Promise<string | undefined>;       // returns a failure reason, e.g. Docker down
}

export interface StepResult {
  readonly name: string;
  readonly passed: boolean;
  readonly reason?: string;                    // "exit code 2", "Docker is not available"
  readonly durationMs: number;
}

export type Exec = (step: VerifyStep) => Promise<number>; // exit code

export const steps: readonly VerifyStep[];     // the eight steps below
export function runSteps(steps: readonly VerifyStep[], exec: Exec): Promise<StepResult[]>;
export function formatSummary(results: readonly StepResult[]): string;
```

| # | Step name | Command |
|---|---|---|
| 1 | `typecheck` | `tsc --noEmit -p <ws>` for `backend`, `packages/api-contracts`, `infrastructure`, `scripts` |
| 2 | `lint` | `eslint .` |
| 3 | `layer-rules` | `depcruise backend/src --config .dependency-cruiser.cjs` |
| 4 | `unit` | `jest --selectProjects unit` |
| 5 | `integration` | precheck `docker info`; then `jest --selectProjects integration --passWithNoTests` |
| 6 | `infrastructure-tests` | `npm test -w infrastructure` |
| 7 | `synth` | `npx cdk synth --strict --quiet` in `infrastructure/`, with credentials removed (D8) |
| 8 | `audit` | `npm audit --audit-level=high` |

## Data Models

S01 stores no application data. Its data models are configuration values.

### Stage configuration values

| Field | prod | dev | Validation |
|---|---|---|---|
| `stage` | `"prod"` | `"dev"` | Unique across `stages` |
| `env.account` | `711801599713` | `711801599713` | 12 digits |
| `env.region` | `eu-west-2` | `eu-west-2` | Always `eu-west-2` (project rule). The us-east-1 CloudFront web ACL is S09's concern and doesn't change stage config. |
| `alarms` | `true` | `false` | |
| `retainData` | `true` | `false` | |

### Stack identity and tags

| Stack ID | Env | Termination protection | `Stage` tag |
|---|---|---|---|
| `TennisProd-Stateful` | prod | `true` | `prod` |
| `TennisProd-App` | prod | `false` | `prod` |
| `TennisDev-Stateful` | dev | `false` | `dev` |
| `TennisDev-App` | dev | `false` | `dev` |
| `TennisAccount` | prod | `false` | `account` |

Every stack also carries `Project=tennis-notifier` and `ManagedBy=cdk`.

### Verify results

`StepResult` (see Components and Interfaces) is the only runtime data structure. `passed` is `true` only when the
precheck (if any) returned no reason and the command exited 0. `reason` is present exactly when `passed` is `false`.

## Decisions

| ID | Decision | Why |
|---|---|---|
| D1 | Move legacy with `git mv infrastructure legacy/infrastructure` and `git mv lambda legacy/lambda`. Untracked `node_modules`, `dist` and `cdk.out` move with the folders. No legacy file is edited. | Plan's Must-not-change. The relative asset path `../../lambda` still resolves, and logical IDs depend only on construct IDs. |
| D2 | `.gitignore`: add `!/package-lock.json` (root lockfile tracked; legacy lockfiles stay ignored as today) and remove the `cdk.context.json` line. Keep the global `*.js` / `*.d.ts` ignores, so new tool configs use `.mjs` / `.cjs`. | INFRASTRUCTURE.md §3 needs one committed lockfile for `NodejsFunction` and a committed `cdk.context.json`. The `*.js` ignore protects the legacy app, which compiles in place. |
| D3 | Workspaces `backend`, `infrastructure`, `packages/*`; `legacy/` excluded. Root `engines.node: ">=22"`. | INFRASTRUCTURE.md §3. |
| D4 | Type checking runs `tsc --noEmit -p <workspace>` per workspace; no project references. Internal packages expose their TypeScript source (`"types"`/`"main"` → `src/index.ts`). `tsconfig.base.json`: `strict`, `target`/`lib` ES2022, `module`/`moduleResolution` `NodeNext`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `isolatedModules`, `skipLibCheck`. Packages stay CommonJS (no `"type": "module"`). | INFRASTRUCTURE.md §3 fixes `cdk.json` `app` to `tsc --noEmit`, which `composite` projects can't use. esbuild and ts-jest both read TS source, so no build step is needed. AGENTIC_WORKFLOW.md §3's `tsc -b` was marked illustrative. |
| D5 | TypeScript pinned to the newest release inside `eslint-plugin-awscdk`'s peer range (`<6.1.0`). ESLint flat config: `@eslint/js` recommended + `typescript-eslint` recommended for `backend`, `infrastructure`, `packages`, `scripts`; `eslint-plugin-awscdk` recommended for `infrastructure/**`. Ignored: `legacy/`, `**/cdk.out`, `**/dist`, `**/node_modules`, `coverage`, `docs`, `har`, `scripts/investigate-*.ts`, `backend/test/fixtures/layers/**`. | Peer constraint confirmed from npm. Type-aware lint rules are left out to keep `verify` fast. |
| D6 | Root `jest.config.mjs` with projects `unit` (`backend/test/{unit,contract}`, `packages/*/test`, `scripts/test`) and `integration` (`backend/test/integration`). `infrastructure` has its own `jest.config.mjs`, run by `npm test -w infrastructure`. Transform: `ts-jest`. | AGENTIC_WORKFLOW.md §3 steps 4–6. Contract tests against fakes are unit-speed (SOFTWARE_ARCHITECTURE.md §9). |
| D7 | Layer rules as in the Components and Interfaces table. "Only `composition` may construct adapters" is enforced as an import rule: `entrypoints` may not import `adapters`, with one exception for `adapters/dynamodb/streams/`. | dependency-cruiser sees imports, not constructor calls. SOFTWARE_ARCHITECTURE.md §6.3 has entrypoints call the stream decoders in `adapters/dynamodb/streams/` directly. See Open question Q5. |
| D8 | `verify` is `tsx scripts/verify.ts`. It runs **every** step even after a failure, prints a pass/fail summary naming each failed step, and exits 1 if any step failed. The integration step fails with "Docker is not available" when `docker info` fails, even though S01 has no integration tests (user decision). The synth step removes `AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_VAULT`, sets `AWS_CONFIG_FILE` and `AWS_SHARED_CREDENTIALS_FILE` to a non-existent path and `AWS_EC2_METADATA_DISABLED=true`. | AGENTIC_WORKFLOW.md §3: a step that can't run is a failure. Running all steps gives a full picture in one run. Removing credentials proves the "synth without credentials" criterion on every run. |
| D9 | `cdk.json` context is copied from `npx cdk init app --language typescript` output of the pinned CLI (run in a temp dir), plus `"@aws-cdk/core:defaultCrossStackReferences": "weak"`. `"app": "npx tsc --noEmit && npx tsx bin/app.ts"`. | INFRASTRUCTURE.md §2–§3. |
| D10 | Stacks are plain `Stack`s (no `cdk.Stage`), IDs `TennisProd-Stateful`, `TennisProd-App`, `TennisDev-Stateful`, `TennisDev-App`, `TennisAccount`. `TennisAccount` uses the prod env. Termination protection on `*-Stateful` equals `retainData` (prod on, dev off). | INFRASTRUCTURE.md §10 commands address stacks by these names at the top level. The doc shows termination protection on prod; dev uses DESTROY everywhere, so protection there would only block teardown. |
| D11 | `StageConfig` in S01 holds only `stage`, `env`, `alarms`, `retainData`. prod: `alarms: true`, `retainData: true`. dev: `alarms: false`, `retainData: false`. Both: account `711801599713`, `eu-west-2`. Later specs add `senderAddress`, `sesIdentity`, `opsEmail`, `siteOrigins` when they first use them. | The §2 interface is marked illustrative. No unused config. |
| D12 | `bin/app.ts` is the only file that imports `config.ts`; it calls `buildApp(new App(), stages)`. Stack creation, tags, aspects and cdk-nag live in `lib/app.ts` `buildApp`, not in `bin/app.ts` as INFRASTRUCTURE.md §4 and §8 describe. Nothing under `lib/` reads `process.env`. | INFRASTRUCTURE.md §2. Tests build the same app as `bin/app.ts`, which they can't do if the wiring sits in the entry script. Folded back into §4/§8 at close-out (D23). |
| D13 | Tags `Project=tennis-notifier`, `Stage=<prod\|dev\|account>`, `ManagedBy=cdk`, set through each stack's `tags` prop. CloudFormation propagates stack tags to resources that support them. | `@aws-cdk/core:explicitStackTags` (recommended flag) means stack-level tags come from the `tags` prop. Tag keys weren't set by the docs. |
| D14 | `RequireRetention` reports through error annotations, which make `cdk synth` fail. It is registered on every stack with `requireRetainedTables: config.retainData` (`TennisAccount`: `true`). | INFRASTRUCTURE.md §8. Annotations name the failing construct path. |
| D15 | cdk-nag: `Validations.of(app).addPlugins(new AwsSolutionsChecks(app, { verbose: true }))` inside `buildApp`. Acknowledgements are always per finding ID, on the narrowest construct, with a written reason. | INFRASTRUCTURE.md §8; API confirmed from the cdk-nag 3.1.0 README. |
| D16 | `TennisFunction` keeps CDK's `AWSLambdaBasicExecutionRole` managed policy and acknowledges `AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]` on its role, plus `AwsSolutions-IAM5[Resource::*]` on its default policy for the X-Ray actions, each with a reason. Exact finding IDs are read from the first cdk-nag run. | User decision (INFRASTRUCTURE.md §8 left IAM4 open). |
| D17 | No `cdk diff` against the live `TennisNotifierStack`, before or after the move or the bootstrap upgrade. The move is checked by 100% renames, unchanged legacy test counts and a successful legacy `cdk synth`. This drops the plan's Must-not-change check; close-out records the change in SPEC_IMPLEMENTATION_PLAN.md. | User decision. No legacy file changes and S01 never deploys the legacy app, so its logical IDs (which depend only on construct IDs) can't change. |
| D18 | Bootstrap is an upgrade run by the user from `infrastructure/` with the pinned CLI: `aws-vault exec tennis -- npx cdk bootstrap aws://711801599713/eu-west-2 --termination-protection`. | eu-west-2 is already bootstrapped. A newer bootstrap template stays compatible with older CLIs, so the legacy app can still deploy. |
| D19 | The dev deploy is run by the user after a passing `npm run verify`: `aws-vault exec tennis -- npx cdk deploy TennisDev-Stateful TennisDev-App` from `infrastructure/`. Version reporting stays on, so each stack contains the `AWS::CDK::Metadata` resource. | Plan gate 5; "never deploy without building first". |
| D20 | `backend/` has no dependencies in S01. Empty layer folders are kept with `.gitkeep`. `packages/api-contracts/src/index.ts` is `export {};`. | YAGNI; `tsc` needs at least one input per project. |
| D21 | Each task's tests are written first, in a separate sub-task, by the normal task agent. | S00 (the `test-author` agent) is deferred. |
| D22 | Root scripts: `build` (`tsc --noEmit` per workspace, the same as the `typecheck` step), `test` (`jest --selectProjects unit` then `npm test -w infrastructure`), `test:unit`, `test:integration`, `lint` (`eslint .`), `synth` (`cdk synth --strict` in `infrastructure/`, credential-free, via the same env as the `synth` step) and `verify`. | SOFTWARE_ARCHITECTURE.md §8 names `build`, `test`, `lint`, `synth`; INFRASTRUCTURE.md §10 uses `npm test` as the pre-deploy build check. `build` is a type check because nothing is compiled ahead of time (D4). |
| D23 | Close-out updates: INFRASTRUCTURE.md §4 and §8 (wiring in `lib/app.ts`, D12), §3 bootstrap row (it was an upgrade, `--termination-protection`), §10 (synth needs no `aws-vault`; root scripts per D22), §12 items 1–3 with what was found, §14 item 4 (dev stage decided); SOFTWARE_ARCHITECTURE.md §8 (root scripts, the `adapters/dynamodb/streams/` exception from D7, `legacy/`); AGENTIC_WORKFLOW.md §3 step 1 (`tsc --noEmit` per workspace). | Plan §5: architecture changes go into `docs/architecture/` in the spec's last task. |

## Error Handling

| Scenario | Condition | Response | Recovery |
|---|---|---|---|
| Legacy move not a pure rename | `git diff --cached -M --stat` shows a modified legacy file, or legacy `cdk synth` / `npm test` fails after the move | Stop. Don't continue to later tasks. | Redo the move with `git mv` only; no legacy code edits |
| Log group without retention | `RequireRetention` finds a `CfnLogGroup` with no `retentionInDays` | Error annotation at that path; `cdk synth` exits non-zero | Set retention on the log group |
| Prod table not retained | `CfnTable`/`CfnGlobalTable` without Retain policies in a prod stack | Error annotation; synth fails | Set `removalPolicy: RETAIN` |
| Unacknowledged cdk-nag finding | AwsSolutions rule fails on a resource | Synth fails with the cdk-nag report | Comply, or acknowledge the finding ID on the narrowest construct with a reason |
| Layer rule broken | A `backend/src` import matches a forbidden rule | `depcruise` exits non-zero; `verify` marks `layer-rules` failed | Move the code or invert the dependency through a port |
| Docker down | `docker info` fails | `integration` step fails with "Docker is not available" | Start Docker and re-run |
| AWS lookup added by mistake | A construct calls a context lookup | Synth step fails, because credentials are removed | Replace with explicit values in config |
| Bundling falls back to Docker | esbuild not found locally (INFRASTRUCTURE.md §12 item 2) | TennisFunction tests become slow or fail without Docker | `esbuild` is an `infrastructure` devDependency; the test asserts bundling succeeds |

## Testing Strategy

### Unit testing approach

- **`scripts/test/verify.test.ts`:** `runSteps` with a fake `Exec`, exhaustively over every combination of
  {pass, non-zero exit, failed precheck} for the eight steps (3⁸ = 6,561 cases, milliseconds): later steps still run,
  the overall result passes only when all steps pass, the summary names every failed step, and a failed precheck
  (Docker down) marks the step failed without calling `exec`. Examples: `steps` lists the eight names in order, the
  synth step's env removes the credential variables, and the audit step uses `--audit-level=high`.
- **`scripts/test/workspace.test.ts`:** reads the root `package.json`, `tsconfig.base.json` and every workspace
  `tsconfig.json`: workspace list, `legacy/` not a workspace, root scripts per D22, `strict` and `ES2022`, every
  workspace config extends the base. Uses `git check-ignore` to prove the root `package-lock.json` and
  `infrastructure/cdk.context.json` are not ignored.
- **`backend/test/unit/architecture/layer-rules.test.ts`:** runs dependency-cruiser's `cruise()` API with
  `layerRules("^backend/test/fixtures/layers/src/")` over a fixture tree. One fixture file per rule triggers exactly
  that rule; a "clean" fixture set and the allowed `entrypoints → adapters/dynamodb/streams` import produce no
  violations.

### Infrastructure testing approach (aws-cdk-lib/assertions)

- **`config.test.ts`:** both stages present, account and region values, flags per D11.
- **`toolchain.test.ts`:** `aws-cdk` devDependency is an exact version; `cdk.json` `app` command and the weak
  cross-stack reference flag.
- **`app.test.ts`:** iterating every stack from `buildApp`: the five stack IDs; env per stack; termination protection
  per D10; tags per D13; `RequireRetention` registered with the expected mode; every template's resources are only
  `AWS::CDK::Metadata`; no error annotations. Source scan: no file under `lib/` references `process.env`, and only
  `bin/app.ts` imports `config.ts`.
- **`RequireRetention.test.ts`:** table-driven over every combination of {log group with/without retention} ×
  {table Retain/Destroy} × {`requireRetainedTables` true/false} × {`CfnTable`, `CfnGlobalTable`}, asserting the exact
  set of error annotations with `Annotations.fromStack`.
- **`nag.test.ts`:** a test app with cdk-nag registered and a deliberately non-compliant resource (an SQS queue
  without SSL enforcement) fails validation; the real `buildApp` output passes.
- **`TennisFunction.test.ts`:** each default from INFRASTRUCTURE.md §5 (`Runtime` `nodejs26.x`, `Architectures`
  `arm64`, `MemorySize` 256 and override, `Timeout`, `LoggingConfig` JSON/INFO/WARN, log group `RetentionInDays` 30
  with `DeletionPolicy: Delete`, `TracingConfig` Active, environment variables, no `FunctionName`, no
  `ReservedConcurrentExecutions`); a stack containing a `TennisFunction` passes cdk-nag and `RequireRetention`.
- Snapshot tests per stack are optional in S01 (the stacks are empty).

### Property-based testing approach

Not used. Everything S01 builds is configuration, tooling or infrastructure code, where the workflow guidance says
property-based tests don't fit. The two places with branching logic have small, finite input spaces, so they are
tested exhaustively instead: `RequireRetention` over every combination above, and `runSteps` over pass/fail/precheck
outcomes.

**Property Test Library**: none (exhaustive table-driven Jest tests).

### Integration testing approach

The Jest `integration` project exists but is empty in S01. Real-AWS checks are the user-run steps: the bootstrap
upgrade and the dev deploy, with `describe-stacks` evidence.

### Acceptance dry runs (recorded in the checkpoint task)

1. `npm run verify` passes with the summary pasted.
2. Add `import "../adapters/x"` to a scratch file in `backend/src/domain/`: `verify` fails at `layer-rules`. Revert.
3. Stop Docker: `verify` fails at `integration` with "Docker is not available". Restart.
4. Add a `LogGroup` without retention to `AppStack` locally: `npx cdk synth` fails naming it. Revert.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These properties are checked with exhaustive or all-stacks assertion tests rather than random generation (see
Testing Strategy).

### Property 1: Retention violations are reported exactly

For any construct tree made of log groups (with or without retention) and DynamoDB tables (`CfnTable` or
`CfnGlobalTable`, Retain or Destroy), and for either value of `requireRetainedTables`, the error annotations added by
`RequireRetention` are exactly one per log group without retention plus, when `requireRetainedTables` is true, one
per table not set to Retain for both deletion and update-replace. No other node gets an error, and the tree is not
modified.

**Validates: Requirements 9.1, 9.2, 9.3**

### Property 2: Every stack is credential-free, tagged and protected per stage

For every stack produced by `buildApp(stages)`, the stack has an explicit env equal to its stage's account and
eu-west-2, carries the tags `Project`, `Stage` and `ManagedBy` with the stage's values, has `RequireRetention`
applied, and, for `*-Stateful` stacks, termination protection equal to `retainData`.

**Validates: Requirements 8.1, 8.2, 8.3, 9.4**

### Property 3: Empty stacks contain no billable resources

For every stack produced by `buildApp(stages)` in S01, every resource in the synthesised template is of type
`AWS::CDK::Metadata`, and the app produces no error annotations with cdk-nag registered.

**Validates: Requirements 8.4, 9.5**

### Property 4: Each layer rule fires on its own violation and nowhere else

For every forbidden (from-layer, to-target) pair in the layer rules table, a fixture import from that layer to that
target produces exactly one violation with that rule's name, and for every allowed pair (including
`entrypoints → adapters/dynamodb/streams`), no violation is produced.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.6**

### Property 5: Verify fails if and only if some step fails, and names every failed step

For any combination of step outcomes (pass, non-zero exit, failed precheck) across the eight steps, `runSteps` runs
every step's precheck and every step whose precheck passed, the overall result is a pass exactly when every step
passed, and the summary names every failed step with its reason.

**Validates: Requirements 11.2, 11.3, 11.4, 11.6**

### Property 6: TennisFunction always applies the shared defaults

For any valid `TennisFunctionProps` (any entry, timeout, optional memory size and environment), the synthesised
function uses `nodejs26.x`, `arm64`, JSON logging at INFO/WARN, active tracing, a dedicated log group with 30-day
retention and Delete policy, the ESM bundling settings, no physical name and no reserved concurrency; memory equals
the given size or 256; timeout equals the given timeout; and the environment contains `POWERTOOLS_SERVICE_NAME` and
`NODE_OPTIONS` plus every given variable. Checked with two prop sets (defaults only, every optional prop overridden),
because each case needs an esbuild bundle.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9**

### Example-based checks (not properties)

Criteria with fixed values or one-off checks are covered by example tests or recorded evidence: 1.1–1.3, 2.1–2.9,
3.1–3.3, 4.1–4.4, 5.5, 5.7, 6.1–6.5, 7.1–7.3, 8.5, 9.5, 9.6, 10.10, 11.1, 11.5, 11.7–11.9 (example tests or dry runs);
12.1, 12.2 (user-run or user-approved AWS evidence); 13.1–13.3 (close-out review).

## Performance Considerations

- `verify` runs eight steps sequentially. Lint skips type-aware rules (D5) and `tsc` uses `--noEmit` per workspace, to
  keep the whole run to a few minutes.
- `TennisFunction` tests bundle one tiny fixture handler with local esbuild (milliseconds); they must not fall back to
  Docker.

## Security Considerations

- The account ID is committed in `config.ts`. AWS account IDs aren't secret; this is the user's decision.
- No secrets, credentials or `.env` files are read by any S01 code. The synth step runs with credentials removed.
- `TennisFunction` keeps least privilege apart from the two acknowledged findings in D16.
- Every command that uses the `tennis` profile (bootstrap, dev deploy) is user-run. The agent never
  runs `aws-vault exec`, and never deploys `TennisProd-*` or `TennisAccount`. There are no agent safety hooks while
  S00 is deferred (Q2).

## Cost

| Item | Monthly cost | Notes |
|---|---|---|
| Empty dev stacks | $0 | Only `AWS::CDK::Metadata` |
| CDK bootstrap (existing) | ~$0.01 | The S3 assets bucket and ECR repository already exist. S3 bills for stored assets (a few MB of legacy Lambda zips and templates today; each new Lambda bundle from S02 adds a few hundred KB per deploy). The ECR repository is empty, so $0. |
| Bootstrap upgrade | $0 | The default bootstrap uses S3-managed encryption. Don't pass `--bootstrap-customer-key`, which creates a KMS key at about $1 a month. |
| Bootstrap termination protection | $0 | |

Nothing in S01 approaches the £5 monthly limit. Asset storage in the bootstrap bucket grows with every deploy; it only
matters if it ever reaches gigabytes (at about $0.024 per GB-month), which isn't expected at this project's size.

## Open questions

| # | Question | Impact | Proposed handling |
|---|---|---|---|
| Q1 | Root `SPEC.md` and `ARCHITECTURE.md` are out of date (Node 22, no web UI/API/Cognito, legacy layout). The target architecture is the drawio plus `docs/architecture/`, which win wherever the root docs disagree. Rewriting the root docs belonged to the deferred S00, so it is not added to S01. The project rule "keep SPEC.md, ARCHITECTURE.md and README.md in sync" can't be met until that rewrite happens. | Readers, and the agent, may follow stale docs. | Not in S01. README.md stops pointing to ARCHITECTURE.md as the detailed design and points to `docs/architecture/` instead. The rewrite stays with S00 or a later docs spec. |
| Q2 | S00 is deferred, so there are no agent safety hooks, custom agents or permission rules. | Nothing stops a mistaken command automatically. The user approves every shell command manually, especially anything with `aws-vault exec`, `git mv`, or a deploy. | Recorded in tasks.md notes. Credentialed steps are user-run (D17–D19). |
| Q3 | Does the pinned CLI deploy a stack whose only resource is `AWS::CDK::Metadata`, or skip it as empty? **(verify)** | Gate-5 evidence | If it skips, the evidence is the CLI output plus `cdk diff`; S04 then proves the deploy path with the first real resource. |
| Q4 | Does `aws-cdk-lib` 2.279 have `Runtime.NODEJS_26_X`, and does cdk-nag L1 accept it as latest? Is `@aws-cdk/core:defaultCrossStackReferences` the exact flag name? **(verify)** | `TennisFunction`, `cdk.json` | Checked in the tasks that use them; any difference goes back into INFRASTRUCTURE.md in close-out. |
| Q5 | SOFTWARE_ARCHITECTURE.md §6.3 has entrypoints import stream decoders from `adapters/dynamodb/streams/`, while §8 says only composition may construct adapters. | Layer rule shape (D7) | D7 allows that one path. Alternative for gate 1: move the decoders under `entrypoints/shared/` or expose them through composition. |
| Q6 | INFRASTRUCTURE.md §12 items 2 and 3: does `NodejsFunction` fall back to Docker only without local esbuild, does ESM output need a `createRequire` banner, and does `sourceMap: true` set `NODE_OPTIONS` itself? **(verify)** | `TennisFunction` tests | Checked in the TennisFunction task; results recorded in INFRASTRUCTURE.md §12 at close-out. |
| Q7 | INFRASTRUCTURE.md §14 item 4 lists the dev stage as "still open". S01 creates and deploys it. | Doc accuracy | Close-out moves it to "decided" (dev stage exists, alarms off). |

### Conflicts found in the design inputs outside S01's scope

Recorded here so later specs pick them up. The drawio and `docs/architecture/` win over root docs; between the drawio
and `docs/architecture/`, the later spec decides.

- The drawio's queue → DLQ edges say "3 failures", but the DLQ labels and INFRASTRUCTURE.md §6.4 say 5 receives
  (`maxReceiveCount: 5`). For S05/S06.
- The drawio labels put-preferences with `PutItem(sub)`; INFRASTRUCTURE.md §7 grants `UpdateItem`. For S07.
- The drawio's SES sender is `tennis@winseyjro.uk` (matching the legacy config); INFRASTRUCTURE.md §2's example says
  `alerts@winseyjro.uk`. For S06 (`senderAddress` is not in S01's config).

### Differences between the design inputs and S01's scope

None of these block S01; each is resolved by a decision above and folded back at close-out (D23).

- INFRASTRUCTURE.md §4 and §8 put stage creation, tags, aspects and cdk-nag in `bin/app.ts`. S01 puts them in
  `lib/app.ts` `buildApp` so tests can build the real app (D12).
- INFRASTRUCTURE.md §10 runs `synth` under `aws-vault exec tennis --`. S01's key criterion is synthesis with no
  credentials, so `npm run synth` and the `verify` synth step remove them (D8, D22).
- INFRASTRUCTURE.md §3 describes a first bootstrap; eu-west-2 is already bootstrapped, so S01 upgrades it (D18).
- SOFTWARE_ARCHITECTURE.md §8's rule "only `composition` may construct adapters" can't be expressed as an import rule
  without the `adapters/dynamodb/streams/` exception that §6.3 implies (D7, Q5).
- The drawio doesn't show `AccountStack`; INFRASTRUCTURE.md §2 does. S01 follows INFRASTRUCTURE.md.
