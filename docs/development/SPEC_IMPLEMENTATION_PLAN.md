# Spec-driven implementation plan

> **Status:** proposed.
> **Last updated:** December 2026
> How the architecture is built as a sequence of Kiro specs, using the workflow in
> [`AGENTIC_WORKFLOW.md`](./AGENTIC_WORKFLOW.md). The specs cover the target design in
> [`docs/architecture/`](../architecture/): the component diagram, `DATA_MODEL.md`, `SOFTWARE_ARCHITECTURE.md` and
> `INFRASTRUCTURE.md`.

---

## 1. How the plan is organised

- **One spec per unit of work.** Each spec lives in `.kiro/specs/<nn>-<name>/` (`design.md`, `requirements.md`,
  `tasks.md`). It's small enough that its tasks fit on one branch and can be reviewed task by task. Kiro recommends
  "multiple specs for different features" over one spec for everything.
- **Design-First feature specs** throughout, because the design already exists. A bug found in finished work gets a
  **Bugfix spec**, whose `bugfix.md` records current, expected and unchanged behaviour.
- **A walking skeleton early.** `S02` builds the thinnest slice that runs end to end in the dev stage, then each later
  spec fills in one area properly.
- **Backend and infrastructure together.** Each feature spec includes the CDK construct for the Lambdas it adds, so
  every spec ends in a working, deployable state instead of finishing with "all the CDK at the end". This changes the
  order in SOFTWARE_ARCHITECTURE.md §11, which put infrastructure as step 7.
- **The current system stays live.** `TennisNotifierStack` keeps running until `S11`. No spec before `S11` changes
  the old code, which S01 moved to `legacy/lambda/` and `legacy/infrastructure/` (`lib/tennis-notifier-stack.ts`),
  apart from moving files into the new layout.

```mermaid
flowchart LR
    S00["S00<br/>dev workflow"] --> S01["S01<br/>monorepo + CDK foundation"]
    S01 --> S02["S02<br/>walking skeleton"]
    S02 --> S03["S03<br/>domain model"]
    S03 --> S04["S04<br/>persistence adapters"]
    S04 --> S05["S05<br/>court polling"]
    S04 --> S07["S07<br/>auth + preferences API"]
    S05 --> S06["S06<br/>matching + notification"]
    S07 --> S06
    S06 --> S08["S08<br/>observability + cost guardrails"]
    S07 --> S09["S09<br/>web hosting"]
    S08 --> S11["S11<br/>prod cut-over"]
    S09 --> S10["S10<br/>frontend app"]
    S10 --> S11
```

`S05` and `S07` both depend only on `S04`, so you could run them side by side on separate branches. Building them in
order is simpler for one person. `S06` needs `S07`, because the notifier reads preferences that only the API can create.

---

## 2. What every spec has

### Creating a spec in Kiro

Open the Kiro pane, go to **Specs**, click **+**, choose **Feature**, then **Design-First**. Use a starting prompt like
this, with the spec's inputs referenced using `#`:

```
Create a Design-First spec "<nn>-<name>" for the tennis app.
Scope: <scope bullets from SPEC_IMPLEMENTATION_PLAN.md §3, this spec>.
Design inputs: #docs/architecture/SOFTWARE_ARCHITECTURE.md (sections …), #docs/architecture/INFRASTRUCTURE.md (sections …),
#docs/architecture/DATA_MODEL.md (patterns AP-…).
Do not re-decide anything those documents settle; record any conflict you find as an open question in design.md.
design.md must include a "Must not change" section.
Interview me about anything ambiguous before writing requirements.
```

### design.md

Kiro lists Architecture, Data Flow, Interfaces, Data Models, Error Handling and Testing Strategy as typical sections.
For this project, also add:
- **Scope** and **Out of scope**.
- **Must not change.** Files, behaviour and resources this spec must leave alone.
- **References.** Links to the `docs/architecture/` sections it implements, so they aren't copied.
- **Decisions.** Anything decided in this spec. Fold these back into `docs/architecture/` as part of the spec's last task.

### requirements.md

User stories, with acceptance criteria written in EARS: `WHEN <event> THE SYSTEM SHALL <behaviour>`. Kiro's docs show
this pattern; the `IF`/`WHILE` forms are standard EARS too. Every criterion must be testable. Number them `R<n>.<m>`,
and make sure every `AP-xx` the spec implements appears in at least one criterion. Run **Analyze Requirements** on
`S05`, `S06` and `S07`, which have the most edge cases.

### tasks.md

Order the tasks test-first:
- Each implementation task starts with a sub-task that writes and commits the failing tests, done by the `test-author` agent.
- Tests name the requirement and access pattern they cover, for example `describe("R2.3 / AP-03 close slot", ...)`.
- Mark nice-to-have sub-tasks as optional with `*`. Kiro's "Run all Tasks" skips them.
- The last task is always **"Update docs and close out"**:
  - update `docs/architecture/*` and the steering if anything changed;
  - run `verify`;
  - run `spec-reviewer` over the whole branch.

### Exit criteria (all specs)

1. Every required task is done and committed.
2. `npm run verify` passes, and its summary is pasted into the last task.
3. `spec-reviewer` returns `PASS` for the whole spec branch.
4. No unacknowledged cdk-nag findings. Each suppression has a reason.
5. The architecture docs match what was built.
6. For specs that touch infrastructure: deployed to dev, with the smoke-test evidence recorded (gate 5).
7. The branch is merged to `main`.

---

## 3. The specs

### S00 · `00-dev-workflow`: set up the agentic workflow

| | |
|---|---|
| Implements | `AGENTIC_WORKFLOW.md` §3–§7 |
| Scope | Rewrite steering (`product`, `tech`, `structure`, `workflow`, `security`, the folder-scoped files, `deploy-runbook`) and `.kiro/README.md`. Replace the three disabled hooks with the five hooks in §4.2, plus their scripts in `scripts/agent-hooks/`. Add the four custom agents and the five skills. Set the permission rules. Plan the `tennis-agent` aws-vault profile and IAM role (you create the role; the agent doesn't). Add the git pre-commit secrets scan. Update the `aws-vault` rule. Bring `SPEC.md` up to date with the target architecture: web UI, API, Cognito and the CloudFront Free plan are now in scope; there is now an API Gateway; the polling schedule follows London time. |
| Must not change | `lambda/`, `infrastructure/`, deployed AWS resources |
| Key criteria | WHEN the agent runs `cdk deploy` on a `TennisProd-*` stack THE SYSTEM SHALL block it. WHEN a spec task starts with uncommitted changes THE SYSTEM SHALL block it. WHEN Docker is unavailable THE `verify` command SHALL fail and name the step it couldn't run. |
| Verification | The dry runs listed in AGENTIC_WORKFLOW.md §7. `verify` is only a stub here; S01 fills it in. |
| Deploy | none |

### S01 · `01-foundation`: monorepo, tooling and an empty CDK app

| | |
|---|---|
| Status | **Done** (December 2026). `npm run verify` passes; empty `TennisDev-Stateful` and `TennisDev-App` deployed (`CREATE_COMPLETE`). Evidence is in `.kiro/specs/01-foundation/tasks.md`. |
| Implements | SOFTWARE_ARCHITECTURE.md §8 (folder layout, dependency-cruiser), §11 step 1. INFRASTRUCTURE.md §2–§4 (stages, config, setup, construct layout), §5 (`TennisFunction`), §8 (cdk-nag, `RequireRetention`), §10 (scripts). |
| Scope | Root npm workspaces, `tsconfig.base.json`, ESLint, Jest projects (unit, integration), dependency-cruiser rules. Empty `backend/` and `packages/api-contracts/` folders. A new `infrastructure` app: upgrade CDK (`aws-cdk-lib ^2.279`, exact CLI pin), tsx, the recommended `cdk.json`, `config.ts` for `prod` and `dev` in eu-west-2, empty `StatefulStack`/`AppStack`/`AccountStack`, `TennisFunction`, cdk-nag v3, the `RequireRetention` aspect, tags. The full `npm run verify`. Bootstrap eu-west-2 (you run it). |
| Must not change | The old stack's code. **Move** it to `legacy/infrastructure/` and `legacy/lambda/`, so the new `infrastructure/` workspace can be created while the old app still deploys from its new path. The move is checked by 100% renames in git, unchanged legacy test counts and a successful legacy `cdk synth` (no `cdk diff` against the live stack; see Scope changes). |
| Key criteria | WHEN any log group lacks retention THE synthesis SHALL fail. WHEN a layer rule is broken THE `verify` command SHALL fail. WHEN `cdk synth --strict` runs with no AWS credentials THE SYSTEM SHALL succeed. |
| Verification | `verify` passes. Construct tests for `TennisFunction` defaults (ARM64, Node 26, JSON logs, log retention, tracing). |
| Deploy | Bootstrap, then deploy the empty dev stacks (gate 5). This proves the deploy path works. |
| Scope changes | Recorded at close-out (decision IDs from `.kiro/specs/01-foundation/design.md`):<br/>• **No legacy `cdk diff`** (D17, your decision). S01 edits no legacy file and never deploys the old app, so its logical IDs can't change; the rename, test-count and synth checks above replace the diff.<br/>• **Ran without S00** (Q2, D21). No hooks, custom agents or permission rules: you approved every command, the normal task agent wrote the tests, and S01 built `verify` from scratch rather than filling in a stub.<br/>• **Root `SPEC.md` and `ARCHITECTURE.md` untouched** (Q1). They stay out of date until S00 (or a later docs spec) rewrites them; README.md now points to `docs/architecture/`.<br/>• **Bootstrap was an upgrade**, not a first bootstrap (D18): eu-west-2 was already bootstrapped, and the upgrade also turned on termination protection.<br/>• **`createRequire` banner deferred** (Q6). S01 bundles no CommonJS dependency, so the first spec that adds a runtime dependency (S02) checks its bundle and adds the banner if needed. |

### S02 · `02-walking-skeleton`: thinnest end-to-end slice

| | |
|---|---|
| Status | **Done** (December 2026). `npm run verify` passes (the final run is recorded in task 14.4). `TennisDev-Stateful` and `TennisDev-App` deployed to dev on 2026-12-26 (`UPDATE_COMPLETE`) and redeployed the same evening for D33. Scheduled runs from 2026-12-26 23:00 to 2026-12-27 08:45 London queued both courts every quarter-hour, read all 7 dates, wrote only the one slot that changed, and left all three failure queues empty. Evidence is in `.kiro/specs/02-walking-skeleton/tasks.md`, task 13. |
| Implements | One path through the architecture with the real layers, kept minimal. AI-DLC's first unit. |
| Scope | One Scheduler schedule (Europe/London) → `orchestrator` → court-check queue + DLQ → `worker` for **two Better courts** (`highbury-tennis` and `tennis-court-outdoor`; the plan said one, see D33 under Scope changes) → `CourtAvailability` with just enough repository (`AP-01`, `AP-02`) → stream → `stream-handler`, which only logs opened slots. Domain types limited to what this path needs. Composition root, Powertools logger and batch processor. |
| Must not change | The old prod system. Anything outside this path. |
| Key criteria | WHEN the schedule fires THE SYSTEM SHALL write that court's slots for the next 7 days to CourtAvailability. WHEN a new slot is written THE stream-handler SHALL log it. |
| Verification | Unit and integration tests for the code that exists. Deployed to dev, with evidence that one scheduled run wrote items and the stream handler logged an INSERT. |
| Deploy | Dev (gate 5). Review this spec carefully: every later spec builds on the patterns set here. |
| Scope changes | Recorded at close-out (decision IDs from `.kiro/specs/02-walking-skeleton/design.md`):<br/>• **Two Better courts, not one** (D33, amends D1; your decision during the deploy). On 2026-12-26 Better listed no Highbury sessions on any of the 7 dates, so no scheduled run could write an item. The catalogue now holds `highbury-tennis` and `tennis-court-outdoor` (Islington Outdoor Tennis), in that order. Each run queues 2 messages in one `SendMessageBatch` call, and dev's Better load is 14 requests per run (about 900 a day), on top of legacy's ≈ 1,450. No infrastructure setting, schema or port changed.<br/>• **An unreleased 7th date counts as zero slots** (D31 led to D32). Before the 22:00 release, Better answers London today + 6 with HTTP 422 and an `errors.date` list, with no `data` list (live check, 2026-12-26). `BetterApiClient` treats exactly that response as zero slots. Every other non-2xx, including a 422 without `errors.date`, still fails the message. Without this rule every daytime run would fail on date 7 and be redelivered about 4 times. Per-date failure isolation is still S05's.<br/>• **A failing court-check message never reaches its DLQ** (D29, handed to S05 and S08). With the INFRASTRUCTURE.md §6.4 values (visibility 1,080 s, retention 1 h, `maxReceiveCount` 5), a message gets about 4 receives and expires before the 5th, so `CourtCheckDlq` and its alarm never see it. S02 kept the values. S05 fixes the timing (for example `maxReceiveCount: 3`, or a shorter visibility once dates are fetched in parallel), and S08 builds the DLQ alarm on the fixed values.<br/>• **No AP-03 yet** (D3, D30, handed to S05). The worker writes only new or changed open slots and never marks a slot closed. A slot booked after it was written stays `available: true`, and a slot that frees up again produces no MODIFY and no `slot opened` log. The dev table is DESTROY, so its data can be dropped when S05 lands.<br/>• **No `createRequire` banner** (D24, closes S01's Q6). All three bundles load in Node without it. The only CommonJS-only packages, `mnemonist` and `obliterator` (via `@aws-sdk/client-dynamodb`), are inlined by esbuild. `infrastructure/test/bundles.test.ts` fails if a later dependency needs the banner. `TennisFunction` gained no prop and no changed default.<br/>• **Powertools Tracer and custom metrics deferred to S08** (D9, Q8). Lambda active tracing still records each invocation.<br/>• **IAM differs from the design in three places** (D23; recorded in INFRASTRUCTURE.md §7 and §8). The orchestrator gets only `sqs:SendMessage` (`queue.grant`), not the extra `GetQueueAttributes` and `GetQueueUrl` that `grantSendMessages` adds. `SqsDlq` gives the stream handler `GetQueueAttributes`, `GetQueueUrl` and `SendMessage` on its failure queue, accepted as CDK-generated. `dynamodb:ListStreams` is granted on the stream ARN rather than `*`, because the table is in another stack, so the planned stream-handler `Resource::*` acknowledgement wasn't needed. The engine also creates its own scheduler role, with `aws:SourceAccount` and `aws:SourceArn` trust conditions, so the `function:*` acknowledgement sits at a fixed construct path.<br/>• **S01 tests changed** (D26, plus one change you approved in task 1.2). In `app.test.ts`, the metadata-only check became an exact resource-type list per stack. The snapshots were regenerated, and `workspace.test.ts` lost its "no production source files under backend/src" case. Installing the SDK and Powertools broke the layer-rule tests' path helpers, because their fixtures import those packages. The helpers now map `node_modules/<pkg>/…` back to the package name, and the cruise uses `doNotFollow: node_modules`. Case names, expected rules and `.dependency-cruiser.cjs` are unchanged.<br/>• **Every property test was built** (D20, your request), so `fast-check` stays in the root devDependencies. fast-check 5 ships only ESM, so `jest.config.mjs` transpiles it for Jest.<br/>• **Ran without S00** (D27), as S01 did. The normal task agent wrote the tests. There is no `spec-reviewer`, so your branch review at gate 4 replaces the "`spec-reviewer` returns PASS" exit criterion.<br/>• **The `slot opened` INSERT evidence came from a manually triggered run.** The first scheduled runs (21:00 and 21:15 on 2026-12-26) wrote nothing, because Better listed no Highbury sessions, and after the D33 redeploy the next scheduled run was 23:00, because nothing polls from 22:00 to 22:59 until S05 adds `ReleaseWindow`. One orchestrator invoke at 22:14 wrote 14 slots and logged their INSERTs; from the orchestrator on, that is the scheduled run's code path. Later scheduled runs wrote a changed slot (07:00 on 2026-12-27, an open → open MODIFY, correctly not logged, R9.3). To trigger a run outside the schedule in later specs: `aws-vault exec tennis -- npm run trigger:dev` from the repo root (D34, added after the close-out at your request). It can only reach `TennisDev-App` in eu-west-2, invokes the orchestrator once, prints the run's log lines and failure-queue depths, and exits 0 (worked), 1 (run failed) or 2 (couldn't run or check); see README.md and INFRASTRUCTURE.md §10. |

### S03 · `03-domain-model`: domain and application core

| | |
|---|---|
| Status | **Done** (December 2026). `npm run verify` passes, with `backend/src/domain/` and `backend/src/application/` at 100 % on every coverage metric (the final run is recorded in task 14.4). Tested with unit tests only. Dev was redeployed with the S03 bundles on 2026-12-27 (the optional task 13): a code-only update of the three `TennisDev-App` functions, ending `UPDATE_COMPLETE`, with `TennisDev-Stateful` unchanged. One `npm run trigger:dev` run afterwards queued both courts, checked each, left all three failure queues empty and exited 0. Evidence is in `.kiro/specs/03-domain-model/tasks.md`. |
| Implements | SOFTWARE_ARCHITECTURE.md §4 (domain classes), §5 (ports, use-case signatures, `EmailComposer`), §9 (unit and use-case tests, in-memory fakes) |
| Scope | All value objects, entities and domain services, including the London date logic around clock changes, `SlotChangeDetector`, `Preferences.subscriptionKeys()`, `SubscriptionPlan.reconcile`. Every port interface. In-memory fakes, and the shared contract-test suites that fakes and real repositories must both pass. Use cases built against the fakes. Port the existing matching logic from `legacy/lambda/src/userStore.ts` and `worker.ts`, with their tests. |
| Must not change | S02's skeleton keeps working. Replace its minimal types with the full domain types in the last task. |
| Key criteria | Edge cases as EARS criteria: empty windows, `hourEnd` exclusive, a 10:30 slot, clock-change days, unknown court IDs, duplicate slot IDs. |
| Verification | Unit tests only, with near-complete branch coverage of `domain/`. dependency-cruiser shows no SDK imports in `domain/` or `application/`. |
| Deploy | none |
| Scope changes | Recorded at close-out (decision IDs from `.kiro/specs/03-domain-model/design.md`):<br/>• **S02's types extended in place** (D1). "Replace its minimal types … in the last task" was read as: each additive change (new methods, `toClose`, `NotFoundError`) landed in the task that needed it, and the one non-additive change, widening the `SlotRepository` port, landed in the last implementation task. There is no second set of domain types.<br/>• **`hourEnd` is exclusive, and two stale legacy tests were corrected when ported** (D3, D25). The legacy code and the README.md fix say exclusive. The two `userStore.test.ts` cases that S01 recorded as failing expected Sunday 14:00 to match a window ending at 14, and were ported with that assertion flipped to false; the other 10 cases were ported unchanged. `legacy/` wasn't edited, so those two legacy tests still fail until S11 deletes it. Root SPEC.md still says "inclusive"; whichever spec rewrites SPEC.md fixes it (S01 Q1).<br/>• **`SlotRepository` widened with a transitional `Pick`** (D13, handed to S04 and S05). The port now has AP-01, AP-02, AP-03 (`close`) and AP-06 (`listOpenForCourtDay`). Until S04, `DynamoSlotRepository` implements `Pick<SlotRepository, "listForCourtDay" \| "save">`, `CheckCourtAvailability` takes the same `Pick`, and the DynamoDB Local run of the slot contract suite passes `patterns: ["AP-01", "AP-02"]`. S04 adds `close` and `listOpenForCourtDay` to `DynamoSlotRepository`, restores `implements SlotRepository` and drops the `patterns` option. S05 adds `"close"` to the use case's dependency. `NotifyUser` takes only `Pick<SlotRepository, "listOpenForCourtDay">`.<br/>• **`toClose` is computed but not applied** (D14, handed to S05). `SlotChangeDetector.diff` returns the stored open slots missing from the fetch, but the worker ignores them, so the deployed worker still never closes a slot. S05 applies them through AP-03, which needs `dynamodb:UpdateItem`, and replaces the guard case `S03 R24.2 … ignores toClose until S05` in `CheckCourtAvailability.test.ts`.<br/>• **The six new use cases are built but not wired** (D15). `FindSubscribersForOpenedSlots`, `NotifyUser`, `SyncSubscriptions`, `GetPreferences`, `SavePreferences` and `ListNotifications` run only against the fakes. S06 wires the first two and S07 the other four; both may extend them.<br/>• **A slot emailed, booked and freed again isn't emailed again** (D17, Q9, handed to S06). `NotifyUser` implements AP-07 as DATA_MODEL.md specifies, so it sees the same slot set as the last email and skips. Legacy behaves the same. S06 owns the fix.<br/>• **`EmailComposer` built here** (D20, handed to S06). It is pure, has a text and an HTML part, and escapes every interpolated value in the HTML. S06 adds the golden-file test and owns the wording.<br/>• **Preference caps are parameters** (D10, D11, handed to S07). `maxCourts` and `maxSubscriptionRows` are `PreferencePolicy` values with no default in the domain; S07 sets them from config (DATA_MODEL.md suggests 10 courts and 500 rows). `name` is optional; S07 decides whether its user pool requires it.<br/>• **Coverage is enforced in `verify`** (D23, D2). `jest.config.mjs` collects coverage from `domain/` and `application/` and sets a threshold on `domain/` of 100 % lines, functions and statements and at least 95 % branches; the `verify` `unit` step runs with `--coverage`. A new domain import scan test fails if a domain file imports anything outside `domain/`; `.dependency-cruiser.cjs` is unchanged.<br/>• **Every property test was built** (D21). All optional property sub-tasks (Properties 1 to 17) ran and passed first time, with no counterexample. The preferences, subscription and notification contract suites are ready for S04 to run on DynamoDB Local.<br/>• **App snapshots changed only in `S3Key`** (D24). S03 edits files the worker, orchestrator and stream-handler bundles import, so the asset hashes in `TennisDev-App` and `TennisProd-App` changed; no other snapshot line, infrastructure file or dependency changed.<br/>• **Ran without S00** (D26), as S01 and S02 did. The normal task agent wrote the tests, and your branch review at gate 4 replaces the `spec-reviewer` exit criterion.<br/>• **S05's "Implements" note reworded** (your request at close-out). It now says the Better adapter was rewritten in S02 and that other legacy provider code is reviewed before reuse. |

### S04 · `04-persistence-adapters`: DynamoDB repositories and tables

| | |
|---|---|
| Status | **Done** (December 2026). `npm run verify` passes all 8 steps (the final run is recorded in task 13.5): 103 unit suites with 1,780 tests, 5 integration suites with 112 tests on DynamoDB Local (all four contract suites, each against its DynamoDB adapter), and 885 infrastructure tests. The three new tables have the logical IDs `DataTablesUserPreferencesE5A02176`, `DataTablesCourtSubscriptionC9E73F90` and `DataTablesNotificationHistory5A18C1D8`, locked in `DataTables.test.ts` and `app.test.ts`; CourtAvailability keeps `DataTablesCourtAvailabilityDAB38167`. `TennisDev-Stateful` and `TennisDev-App` deployed to dev on 2026-12-27, both `UPDATE_COMPLETE`, after a reviewed `cdk diff` that added the three tables, left CourtAvailability untouched and changed only Lambda code (`S3Key`) in the App stack. `describe-table`, `describe-time-to-live` and `describe-continuous-backups` confirmed the key schemas, the UserPreferences `NEW_AND_OLD_IMAGES` stream, `SubscriptionsByUser` (`KEYS_ONLY`), TTL on NotificationHistory only, PITR on UserPreferences only, on-demand billing and deletion protection off. One `npm run trigger:dev` afterwards queued both courts, checked each, left all three failure queues empty and exited 0. Prod isn't deployed (Q7). Evidence is in `.kiro/specs/04-persistence-adapters/tasks.md`, tasks 9, 10.2, 11 and 12. |
| Implements | DATA_MODEL.md §3–§4 (all four tables, `AP-01`…`AP-13`). SOFTWARE_ARCHITECTURE.md §6 (`DynamoTable`, file layout per table, repository rules, stream decoders). INFRASTRUCTURE.md §6.1 (`DataTables`), §2 (removal and deletion protection). |
| Scope | `DynamoTable` (pagination, conditional writes, batch writes with retry), the four repositories, cursor encoding with the caller check, stream image decoders. The contract suites from S03 run against DynamoDB Local. The `DataTables` construct in `StatefulStack`, with logical-ID lock tests and retention tests. |
| Must not change | Port interfaces, unless the change is recorded in DATA_MODEL.md first |
| Key criteria | One criterion per access pattern, e.g. "WHEN `close` is called for a slot that's already closed THE repository SHALL return false and SHALL NOT write an item". WHEN a cursor belonging to another user is presented THE repository SHALL reject it. |
| Verification | Contract tests pass against both the fakes and DynamoDB Local. Infrastructure tests check `TableV2` settings, streams, TTL, PITR on UserPreferences only, deletion protection, and locked logical IDs. |
| Deploy | Dev `StatefulStack` (gate 5). `cdk-reviewer` confirms nothing stateful is replaced. |
| Scope changes | Recorded at close-out (decision IDs from `.kiro/specs/04-persistence-adapters/design.md`):<br/>• **Dev deploy covered both stacks** (Q7, your decision). The plan said dev `StatefulStack` only. S04 deployed `TennisDev-Stateful` and `TennisDev-App` in one `cdk deploy`, so dev's Lambdas run the branch's bundles; the App stack changed only in `S3Key`. No prod stack was deployed.<br/>• **No `cdk-reviewer`** (D15). The agent doesn't exist (S00 is deferred), so your review of the `cdk diff` in task 12.1 confirmed nothing stateful was replaced. As in S01 to S03, the normal task agent wrote the tests, and your branch review at gate 4 replaces the `spec-reviewer` exit criterion.<br/>• **AP-04 reads whole items** (D6, Q4). DATA_MODEL.md AP-04 had `ProjectionExpression userId`. The adapter drops it, because a CourtSubscription item is two attributes and DynamoDB charges by item size, so every read can be checked by one item schema. DATA_MODEL.md AP-04 is updated.<br/>• **AP-10 removes an absent `name`** (D5). DATA_MODEL.md AP-10 was `SET` only, which would keep an old name after a save without one (contract case R13.3). The update aliases every attribute, sets `createdAt` with `if_not_exists` and adds `REMOVE #name` when `name` is undefined. DATA_MODEL.md AP-10 is updated.<br/>• **`decodePreferencesChange` built here** (D9, Q1). S03's design gave it to S07. It lives in `adapters/dynamodb/streams/` with the UserPreferences schema and mapper, and decodes INSERT and MODIFY to `{ userId, current }` and REMOVE to `current: null`. Nothing deployed imports it; S07 wires it.<br/>• **The slot contract's `patterns` option is gone** (D14, Q5, closes S03 D13's S04 part). `patterns`, `BaseSlotRepository` and the overloads were removed, `DynamoSlotRepository` has `close` (AP-03) and `listOpenForCourtDay` (AP-06) and is back to `implements SlotRepository`, and the DynamoDB Local run covers all four access patterns. **Awaiting your confirmation at branch review (R19.7):** task 4.1 also deleted the S03 block `"S03 R12.7 the slot contract's patterns option"` (three cases that tested the option itself) from `backend/test/contract/inMemorySlotRepository.test.ts`. It follows from removing the option, but R19.7 doesn't name those cases. It is the only removal of S02 or S03 case names in the backend.<br/>• **`sentAt` years aren't guarded** (D18, Q3). Outside 1970 to 9999, `sentAt` string order stops being time order (AP-07 could pick the wrong latest) and `ttl` could be negative. `sentAt` always comes from `clock.now()`, so the gap is documented in DATA_MODEL.md §3.4 instead of changing the port. NotificationHistory generators draw `sentAt` from 1970 to 9999.<br/>• **PITR off on NotificationHistory** (D10, Q2). This answers DATA_MODEL.md §8 Q3. UserPreferences has PITR in both stages; the other three tables have it off, each with an `AwsSolutions-DDB3` acknowledgement.<br/>• **Uncommitted S04 work found at the start** (your decision). The branch already held uncommitted `DynamoTable` methods, `cursor.ts`, `itemErrors.ts`, `notificationHistoryKeys.ts` and the `batchWrite` property test. You chose to keep it, and tasks 1.2, 1.3 and 2.2 reviewed it against the spec.<br/>• **Every property test was built.** Properties 1 to 4 passed, and S02 Property 7 and S03 Properties 10 to 13 now also run on DynamoDB Local with 25 runs each.<br/>• **Hand-off to S05.** Wire `close` (AP-03): add `"close"` to `CheckCourtAvailability`'s dependency, apply `toClose`, grant the worker `dynamodb:UpdateItem`, and replace the guard case `S03 R24.2 … ignores toClose until S05`. `backend/src/application/ports/SlotRepository.ts` (lines 6–10) still says "Until S04 implements AP-03 and AP-06 in DynamoDB …"; S04 couldn't edit `application/` (R19.3), so the next spec that touches `application/` removes that sentence.<br/>• **Hand-off to S06 and S07.** No Lambda reads or writes the new tables yet: no IAM grant, environment variable, event source mapping or composition builder was added (D13). `StatefulTables` exposes all four tables, but `AppStack` still passes only `courtAvailability`, so the first spec that passes another table adds a cross-stack export to the Stateful stack. S06 wires `DynamoSubscriptionRepository.userIdsFor` (AP-04) in the stream handler and `DynamoPreferencesRepository.get`, `listOpenForCourtDay` and `DynamoNotificationRepository` (AP-05 to AP-08) in the notifier. S07 wires `DynamoPreferencesRepository` (AP-09, AP-10) and `listFor` (AP-11) in the API, and `decodePreferencesChange` with `keysFor` and `apply` (AP-12, AP-13) in subscription-sync, on an event source mapping for the UserPreferences stream. INFRASTRUCTURE.md §12 item 12 (does `table.grant` on a table with a GSI also grant `index/*`?) stays open for whichever of them grants on CourtSubscription first. |

### S05 · `05-court-polling`: worker and orchestrator, fully built

| | |
|---|---|
| Status | **Done, with deferred evidence** (December 2026). The code, tests and infrastructure are built and `npm run verify` passes all 8 steps (tasks 6 and 8; task 8's run: 106 unit suites with 1,829 tests, 6 integration suites with 113 tests, 10 infrastructure suites with 904 tests and 5 snapshots; unit coverage `100 \| 99.55 \| 100 \| 100`). `npm run synth -- --quiet` builds all five stacks with no cdk-nag or RequireRetention error, and the snapshots change only in the R13.10 items of the two App stacks. On 2026-12-27 you reviewed the dev `cdk diff` (task 9.1: no `TennisDev-Stateful` change; in `TennisDev-App` only `ReleaseWindow`, the worker `Timeout` 180 → 30, the `CourtCheckQueue` `VisibilityTimeout` 1080 → 180, the worker's `dynamodb:UpdateItem` and two `S3Key` changes; nothing replaced) and deployed both dev stacks (task 9.2): `TennisDev-App` `UPDATE_COMPLETE` at 20:57:36 UTC, finishing about 20:59 London, and `TennisDev-Stateful` unchanged with S04's `LastUpdatedTime`. **Not done, by your choice:** the Tufnell Park fixture and its tests (tasks 2.1 and 2.2, so R11.1, R11.2 and R11.4 are open) and the post-deploy evidence (tasks 9.3 to 9.6, so R14.3 to R14.8 are open): no release-window run, closed slot, DLQ redrive or dev trigger run has been recorded in dev yet. Those six sub-tasks and their parents 2 and 9 are unchecked in `.kiro/specs/05-court-polling/tasks.md`; the task tracker marks them done only to unblock the close-out tasks. Evidence is in that file, tasks 2.1, 6, 8, 9.1 and 9.2. |
| Implements | Use cases `QueueCourtChecks` and `CheckCourtAvailability` (AP-01, AP-02, AP-03). Booking-provider adapters in `adapters/booking-providers/`. The Better adapter was already rewritten against the new ports in S02 (S02 D11), not moved. Any other legacy provider code, such as `legacy/lambda/src/clubsparkClient.ts`, is reviewed against the new ports, access patterns and layer rules before reuse, and rewritten where it doesn't fit rather than moved as is. INFRASTRUCTURE.md §6.4: both Scheduler schedules, court-check queue and DLQ settings, worker ESM (`batchSize 1`, `maxConcurrency 2`). Narrow worker IAM grants (§7). |
| Scope | All configured courts (currently 3 Better courts). Dates fetched in parallel inside the worker. The worker skips stale messages (more than 15 minutes old). The worker writes only slots that are new or changed. |
| Must not change | The old system's polling, which keeps running. The list of courts: going above about 8 courts needs a cost review first (INFRASTRUCTURE.md §6.4), so the spec puts that limit into `config` and tests it. |
| Key criteria | WHEN a stored open slot is missing from the API THE worker SHALL mark it closed (AP-03). WHEN a fetched slot is unchanged THE worker SHALL NOT write it. WHEN the booking API fails for one date THE worker SHALL still process the other dates and report the failure. |
| Verification | Use-case tests with fakes. Recorded provider responses as fixtures, gathered by the `researcher` agent and stored under `backend/test/fixtures`. Construct tests for the schedule time zone and expressions, queue visibility of at least 6× the timeout, `maxReceiveCount 5`, and the IAM statements. |
| Deploy | Dev (gate 5). Evidence: runs at the expected London times, and closed slots are recorded. |
| Scope changes | Recorded at close-out (decision IDs from `.kiro/specs/05-court-polling/design.md`):<br/>• **No Tufnell Park fixture yet** (D8, D25; tasks 2.1 and 2.2 deferred, your decision). D25 allowed 3 GETs to Better's times endpoint for `tufnell-park-tennis`. Three attempts on 2026-12-27 sent 19 GETs in total from the agent's machine, never through AWS; you accepted each extra request. Every Tufnell `v2/times` date from 27 Dec to 1 Jan answered 200 with `{"data":[]}`, and today + 6 answered 422 (D32). The slug is valid: Better's categories endpoint names `tufnell-park-tennis` (Tufnell Park Court 1 and 2) and its dates endpoint lists dates for it. The same request for `tennis-court-outdoor` on 2026-12-28 returned 8 entries, 5 bookable, and the website's browser headers gave the same empty Tufnell list. So our request isn't the cause; the most likely cause is a closure of the park courts (Highbury is empty too), but the API can't prove it. No fixture file exists and no `BetterProvider` test for Tufnell was written, so R11.1, R11.2 and R11.4 are open. Tufnell is in the catalogue and the deployed worker polls it; the adapter is unchanged (R13.5). Retry when Better lists Tufnell sessions, with a new approval. The full capture record is under task 2.1. The plan's "gathered by the `researcher` agent" doesn't apply: that agent doesn't exist (S00 is deferred), and the normal task agent sends the approved GETs.<br/>• **Post-deploy evidence deferred** (tasks 9.3 to 9.6, your decision). Dev runs the S05 bundles, but these weren't recorded: the 22:00 to 22:45 release-window runs with `courtsQueued` 3 (R14.3), the worker `Duration` Maximums over the release window (R14.4, D27), a `court checked` line with `slotsClosed` ≥ 1 and its closed CourtAvailability item (R14.5), the bad-message redrive to `CourtCheckDlq` (R14.6), the empty failure queues (R14.7) and a dev trigger run (R14.8). So the plan's deploy evidence ("runs at the expected London times, and closed slots are recorded") is still missing, and no measured duration exists yet for the worker cost flag D27 asked for. **Check before the next dev work:** task 9.5 was cancelled before any send was confirmed, but its notes record a `MessageId` (`c75b1f3b-27f6-46ff-b0b3-96e378ad7021`) from 21:03 London, so the dev `CourtCheckDlq` may hold 1 `no-such-court` message; check its count, then purge it.<br/>• **S02's DLQ timing problem fixed** (D1, resolves S02 D29). Worker timeout 30 s, `CourtCheckQueue` visibility 180 s, `maxReceiveCount` 5, retention 1 h: a message that keeps failing is received at about 0, 3, 6, 9 and 12 minutes and reaches `CourtCheckDlq` at about 15 minutes, inside the 15-minute stale age (D6). This is tested in `NotificationEngine.test.ts` (R9.1 to R9.5) but not yet shown in dev (task 9.5 deferred).<br/>• **An empty date closes its stored open slots** (D20, your acceptance of NQ3). A date that Better answers with the 422 date error or an empty list closes every stored open slot of that date, because zero fetched slots means none are open (R3.5 with R5.1). Unreleased dates have no stored slots, so this only bites when Better genuinely lists nothing, or on a glitch, after which the next run reopens the slots.<br/>• **ClubSpark stays out** (D4). `legacy/lambda/src/clubsparkClient.ts` and `scripts/investigate-clubspark.ts` were reviewed and aren't reused: the client uses `axios` (not a dependency, and R13.7 adds none), returns a whole venue's sessions for a date range rather than one court-day, casts the response without a runtime schema, and would need `BookingSystem` and `Court.venue` widened in `domain/` (R13.4). No catalogue court uses ClubSpark. A future ClubSpark spec writes a new adapter against the port, with Zod parsing and an injected fetch, and reuses only the endpoint knowledge (URL, `Category === 0 && Capacity >= 1` as bookable, costs in pence).<br/>• **S03 and S04 hand-offs closed.** `CheckCourtAvailability` takes `Pick<SlotRepository, "listForCourtDay" \| "save" \| "close">` and applies `toClose` through AP-03, the worker has `dynamodb:UpdateItem`, and the guard block `S03 R24.2 … ignores toClose until S05` is replaced by S05 R5.1 to R5.3 cases (S03 D13 and D14). The `SlotRepository.ts` doc sentence S04 left ("Until S04 implements AP-03 and AP-06 in DynamoDB …") is replaced (R5.8): it now says `CheckCourtAvailability` takes AP-01, AP-02 and AP-03 and `NotifyUser` takes AP-06.<br/>• **S02, S03 and S04 tests changed** (R13.9, D22, D26, RI1 to RI5). The changes are the ones R13.9 names; task 8 lists each file with its change. One was missed by the design: `QueueCourtChecks.test.ts` runs the real `COURTS`, so its case `enqueues both S02 catalogue courts …` became `enqueues the three catalogue courts once each, in order, and reports three courts queued (D33, S05 D3)`. You approved the change in task 1.2, and R13.9 and the design's RI5 were updated to name it.<br/>• **Open naming questions, for your branch review** (task 8). (a) Two `NotificationEngine.test.ts` cases were renamed because their names state the changed value: `CourtCheckQueue` `visibility 1,080 s` → `180 s` (S02 R12.2, R12.3) and `X-Ray, Query and PutItem …` → `X-Ray, Query, PutItem and UpdateItem …` (S02 R12.6). R13.9 allows the expectation change but doesn't say whether that covers the name. (b) The S02 block name `R12.2 / R12.3 queues (D29: §6.4 values kept)` is unchanged, as R13.9 asks, but now reads wrong, because S05 resolves D29; renaming it needs an R13.9 change. (c) In `CheckCourtAvailability.test.ts`, the new R6.2 case `computes the week once and starts all 7 fetches before any completes` has no `S05` prefix, and its comment says it "changes this S02 case", although no such case existed on `main`.<br/>• **The worker's `slotsClosed` log field landed early.** Task 3.5 added `slotsClosed: result.slotsClosed` to the `court checked` line in `createWorkerHandler.ts`, ahead of task 4.2, where the design placed the worker's log changes (R7.2). The behaviour matches the design.<br/>• **One untested branch.** The non-`Error` arm of `asError` in `CheckCourtAvailability.ts` (line 169) has no test, because no test throws a non-`Error` value. It is the only line below 100 % in unit coverage (branches 90.9 % for that file); the coverage threshold covers only `domain/`, so `verify` passes.<br/>• **A test command in `tasks.md` doesn't filter.** Several sub-tasks say to run `npx jest --selectProjects unit <path>`. `--selectProjects` takes a list, so Jest reads the paths as more project names and runs the whole unit project (`--listTests` lists 106 files for `backend/test/unit/config`). `npx jest --selectProjects unit -- <path>` runs only the path's tests. The commands in `tasks.md` were left as written.<br/>• **IAM prompt answered before the agent's check** (task 9.2). You approved the deploy's IAM prompt before the agent had read it; the agent checked the pasted prompt afterwards, and its only broadened permission was the worker's `dynamodb:UpdateItem` (R14.2), as the diff showed.<br/>• **Every property test was built.** Properties 1 to 5 are new, and S02 Property 5 was updated for per-date order and `slotsClosed`.<br/>• **Ran without S00**, as S01 to S04 did. The normal task agent wrote the tests, and your branch review at gate 4 replaces the `spec-reviewer` exit criterion. Root `SPEC.md` and `ARCHITECTURE.md` are unchanged (D9).<br/>• **Hand-off to S06.** Wire the notifier: the full stream handler with `FindSubscribersForOpenedSlots` (AP-04) and `NotifyUser` with AP-05 to AP-08, as S04's hand-off lists. With AP-03 live, a slot that is booked and then freed now produces a closed → open MODIFY, so the stream handler sees it as opened. D20 adds a second source of reopened slots: an empty Better answer closes a whole date and the next run reopens it. S06's AP-07 check must stop a repeat email in both cases, and S03 D17 (a slot emailed, booked and freed again isn't emailed again) is still S06's to decide. The stream filter keeps dropping closings.<br/>• **Hand-off to S08.** Build the alarms on the three failure queues, `CourtCheckDlq`, `ScheduleDlq` and `StreamHandlerFailures`, on D1's values (a failing court check reaches `CourtCheckDlq` in about 15 minutes; confirm in dev once task 9.5 runs). Watch the Better burst load: each run makes 21 requests (7 dates × 3 courts), up to 14 at once (`maxConcurrency` 2 × 7 parallel dates, where S02 had at most 2), about 1,450 a day in dev next to legacy's ≈ 1,450. If Better answers 429 or 503, those dates fail and the whole record is retried; the fix is a per-court concurrency limit inside the use case. |

### S06 · `06-matching-and-notification`: from opened slot to email

| | |
|---|---|
| Implements | Use cases `FindSubscribersForOpenedSlots` (AP-04) and `NotifyUser` (AP-05 to AP-08), plus `EmailComposer`. SES adapter (SESv2). INFRASTRUCTURE.md §6.4 stream ESM for stream-handler (filter, `LATEST`, retry limits, on-failure DLQ), user-notification queue, notifier ESM. §6.5 `EmailSending` (import the identity, configuration set, scoped `ses:SendEmail`). |
| Scope | The full stream-handler (replacing S02's logging) and the notifier. Duplicate-email protection through NotificationHistory (AP-07). Bounce and complaint events sent to the ops topic. |
| Must not change | The repositories' public methods. The old system's emails. Dev sends only to verified sandbox addresses. |
| Key criteria | WHEN a slot changes from closed to open, or a new open slot appears, THE SYSTEM SHALL queue every subscribed active user once. WHEN the open slots matching a user's preferences are the same as in their last email THE notifier SHALL NOT send another. WHEN SES rejects a send THE record SHALL be retried and, after 5 receives, moved to the DLQ. |
| Verification | Use-case tests. A golden-file test for the email output. Construct tests for the filter criteria, retry limits and maximum record age, the on-failure destination, and the SES policy's resource and `ses:FromAddress` condition. Run **Analyze Requirements**. |
| Deploy | Dev (gate 5). Evidence: one real email to your own verified address, triggered by a slot opening. |

### S07 · `07-auth-and-preferences-api`: Cognito, HTTP API and subscription sync

| | |
|---|---|
| Implements | Use cases `GetPreferences`, `SavePreferences`, `ListNotifications` and `SyncSubscriptions` (AP-09 to AP-13). The `api-contracts` package. Entrypoints with the Powertools HTTP Router, plus `auth.ts` (the ID-token `token_use` check). INFRASTRUCTURE.md §6.2 `UserAuth` (in `StatefulStack`) and §6.3 `PreferencesApi` (stage throttling, access logs, CORS, authorizer bound to the SPA client). subscription-sync ESM (`TRIM_HORIZON`, retries, on-failure DLQ). |
| Scope | Validation at the API boundary: court IDs, hour ranges, and the row cap as a config value. The API only returns your own data, and the cursor-ownership check is tested. |
| Must not change | Settings that can't be changed after the user pool is created (sign-in aliases, which attributes are required). They're fixed in design.md and gate 1 checks them explicitly. |
| Key criteria | WHEN a request has an access token rather than an ID token THE API SHALL reply 401. WHEN a user saves preferences THE subscription rows SHALL match them within one stream batch. WHEN a user sets `active` to false THE SYSTEM SHALL remove all their subscription rows. |
| Verification | Entrypoint tests with fixture HTTP events. Contract tests. Construct tests for the user pool (Essentials plan, TOTP-only second factor, deletion protection), the app client (no secret, OAuth disabled, refresh-token rotation) and the authorizer's audience. Run **Analyze Requirements**. |
| Deploy | Dev (gate 5). Evidence: sign up a test user with the Cognito CLI, `PUT` then `GET` preferences with curl, and check the subscription rows appear. |

### S08 · `08-observability-and-guardrails`

| | |
|---|---|
| Implements | INFRASTRUCTURE.md §6.7 (`Monitoring`: ops topic, the 12 alarms, the overnight handling for the heartbeat alarm) and §6.8 (`CostGuardrails`, $6 budget) |
| Scope | Alarms on in prod only (`config.alarms`). Budget in `AccountStack`. A `cost-check` run over the full target design. |
| Must not change | Behaviour of any Lambda |
| Key criteria | WHEN any DLQ holds a message THE SYSTEM SHALL email the ops address within 10 minutes. WHEN no polling run happens during the polling window THE heartbeat alarm SHALL fire. WHEN forecast monthly spend goes over $6 THE budget SHALL email the ops address. |
| Verification | Construct tests for alarm count, metrics, thresholds and missing-data settings. In dev, temporarily turn alarms on, push a message into a DLQ, and record the alarm firing. |
| Deploy | Dev (gate 5). The budget stack is deployed once, by you. |

### S09 · `09-web-hosting`

| | |
|---|---|
| Implements | INFRASTRUCTURE.md §6.6 `WebHosting`: S3 with OAC, CloudFront, routing function, managed security-headers policy, two bucket deployments, `config.json` written at deploy time. The Free flat-rate plan steps. |
| Scope | Placeholder `index.html` with the CSP `<meta>` tag. Settle the open Free-plan questions (INFRASTRUCTURE.md §12 item 13): account eligibility, managed headers, and how the web ACL is created. Add the manual subscription step to the deploy runbook. |
| Must not change | API CORS origins, except adding the new CloudFront URL |
| Key criteria | WHEN a path with no file extension is requested THE distribution SHALL serve `index.html`. WHEN a missing asset is requested THE distribution SHALL return 404. WHEN the bucket is requested directly THE SYSTEM SHALL refuse access. |
| Verification | Construct tests. Dev deploy evidence: curl results for a deep link, a missing asset and a direct bucket request. |
| Deploy | Dev (gate 5). The Free plan subscription for prod is a manual step you do in S11. |

### S10 · `10-frontend-app`

| | |
|---|---|
| Implements | The React SPA (Vite): sign-up and sign-in with the Amplify JS Auth library over SRP, sending the ID token; edit preferences; view notification history. Uses `api-contracts`. |
| Scope | Decided at that spec's design gate. The frontend is still an open item in ARCHITECTURE.md. |
| Must not change | API contracts, unless the change goes through `api-contracts` with backend tests |
| Verification | Component tests plus a small end-to-end smoke test against dev |
| Deploy | Dev (gate 5) |

### S11 · `11-prod-cutover`

| | |
|---|---|
| Implements | INFRASTRUCTURE.md §10, cut-over from the current stack |
| Scope | You run the prod deploy (gate 6): `TennisProd-Stateful`, `TennisProd-App`, the CloudFront Free plan subscription, SES production access in eu-west-2. Check end to end with a test user. Pause the old schedule, then destroy the old stack (you approve and run it). Delete `legacy/`. Delete the old users table by hand once it's no longer needed. |
| Must not change | Written as "SHALL CONTINUE TO" criteria: users keep getting emails for matching slots throughout the cut-over. The schedule keeps running between 07:00 and 23:45 London time. |
| Verification | Prod smoke test. One day of monitoring with no alarms. Cost Explorer check after the first full day. |
| Deploy | Prod, by you |

**Region (confirmed in S01).** The old stack, `TennisNotifierStack`, is deployed in eu-west-2 (London), account
`711801599713`, with the aws-vault profile `tennis`. Everything new goes there too; the one exception is the CloudFront
web ACL, which AWS requires in us-east-1 (S09). The CDK bootstrap in eu-west-2 is version 34, with termination
protection on.

---

## 4. Rough size

| Spec | Est. tasks | Notes |
|---|---|---|
| S00 | 8–10 | Configuration and scripts |
| S01 | 10–12 | Mostly setup. The first real use of the hooks. |
| S02 | 8–10 | Sets the patterns for everything after it |
| S03 | 12–15 | Many small test-first tasks, low risk |
| S04 | 10–12 | Needs Docker for DynamoDB Local |
| S05 | 8–10 | |
| S06 | 10–12 | Most edge cases |
| S07 | 12–14 | Auth settings that can't be changed later. Check them carefully at gate 1. |
| S08 | 5–6 | |
| S09 | 6–8 | Some Free-plan questions are still open |
| S10 | TBD | Scoped at its own design gate |
| S11 | 5–6 | Done by you, with the agent assisting |

Each task should be a diff you can review in a few minutes. If a task's diff is larger than about 300 changed lines
(not counting generated files and fixtures), split it.

---

## 5. Keeping the plan current

- When a spec finishes, update this file: mark it done and record any spec that changed scope.
- If a spec changes an architecture decision, the change goes into `docs/architecture/*` in that spec's last task,
  not only into the spec.
- New work after S11 follows the same pattern: a Design-First spec for features, a Bugfix spec for defects.
