# Agentic development workflow

> **Status:** proposed, to be set up by spec `S00` in [`SPEC_IMPLEMENTATION_PLAN.md`](./SPEC_IMPLEMENTATION_PLAN.md).
> **Last updated:** December 2026

This document describes how this project is built with an AI agent in Kiro: the lifecycle each piece of work goes
through, where a human must approve, how the agent proves its work, and the Kiro configuration (steering, hooks,
custom agents, skills, permissions) that enforces it. It describes the working process, not the product's architecture.

---

## 1. Principles

Each principle is followed by its sources. §8 lists the URLs.

1. **Specs before code.** Every piece of work starts as a Kiro spec. The agent drafts it, and you approve it one
   phase at a time. *(Kiro specs docs; AWS AI-DLC: "AI creates a plan, seeks clarification, implements only after
   human validation".)*
2. **Design-First specs.** The architecture already exists in `docs/architecture/`, so each spec starts from design,
   not requirements. *(Kiro specs best practices: use Design-First "when you already have an architecture … or
   design docs to port into Kiro".)*
3. **Small units, a walking skeleton first.** Work is split into units that can be built independently. The first
   unit is the thinnest slice that runs end to end. *(AI-DLC "Units of Work" and "walking skeleton".)*
4. **Write tests first, and stop the agent weakening them.** Failing tests are committed before the implementation.
   Test files aren't edited while implementing. *(Anthropic, Claude Code best practices.)*
5. **One verification command, and proof that it passed.** "Done" means `npm run verify` passed, with its output
   shown. The command is never narrowed quietly. If a level can't run (for example Docker is missing), that's a
   failure, not a skip. *(Anthropic current docs; AI-DLC verification command.)*
6. **Rules that matter are enforced by checks, not by instructions.** Anything that must never happen is blocked by a
   shell hook, a permission rule, a test, or cdk-nag. Steering explains the reasons. *(Anthropic current docs; AWS
   Security blog control framework; Well-Architected Agentic AI Lens AGENTSEC02-BP01: authorization "only through
   prompt instructions is insufficient".)*
7. **The agent that writes the code doesn't review it.** A separate read-only reviewer agent checks each task against
   its spec, on a different model where possible. *(AWS Security blog; Anthropic.)*
8. **A human approves anything that can't be undone.** The agent never deploys to prod. Dev deploys,
   `cdk destroy`, IAM changes, data deletion and anything that could raise the monthly bill need your approval in the
   execution path. *(AWS Security blog; Well-Architected Agentic AI Lens; Anthropic.)*
9. **The agent gets the least AWS access it needs.** It gets its own credentials, which can't reach prod.
   *(AWS Security blog; Well-Architected Agentic AI Lens AGENTSEC03.)*
10. **Treat outside content as data, not instructions.** Booking-API responses, HAR files and web pages are handled
    by a read-only research agent that has no AWS access. *(AWS Security blog: prompt injection is risk R001.)*
11. **Short, focused steering.** Only write what the agent can't learn from the repo. Scope each file to the folder
    it applies to. Point to the architecture docs instead of copying them. *(Anthropic current docs; Kiro steering
    best practices.)*
12. **Keep the process as simple as possible.** Borrow AI-DLC's ideas (units, walking skeleton, approval gates,
    verification command) without running its full 33-stage engine. Add process only when it clearly helps.
    *(Anthropic, Building effective agents.)*

---

## 2. Lifecycle of a unit

Each unit is one Kiro spec, built in sequence.

```mermaid
flowchart TB
    subgraph IN["1 · Inception (per spec)"]
        A["Agent drafts design.md<br/>from docs/architecture/*"] --> G1{{"Gate 1<br/>you approve design"}}
        G1 --> B["Agent drafts requirements.md<br/>EARS acceptance criteria"] --> AR["Analyze Requirements<br/>(complex specs)"] --> G2{{"Gate 2<br/>you approve requirements"}}
        G2 --> C["Agent drafts tasks.md<br/>test-first order"] --> G3{{"Gate 3<br/>you approve tasks"}}
    end
    subgraph CO["2 · Construction (per task, one at a time)"]
        D["PreTaskExec hook<br/>clean git tree?"] --> E["Write failing tests<br/>commit them"]
        E --> F["Implement until tests pass<br/>(test files frozen)"]
        F --> V["npm run verify<br/>PostTaskExec hook"]
        V -->|fail| F
        V -->|pass| R["spec-reviewer agent<br/>PASS / NEEDS_CHANGES"]
        R -->|NEEDS_CHANGES, at most 3 rounds| F
        R -->|PASS| G4{{"Gate 4<br/>you review the diff"}}
        G4 --> K["Commit<br/>feat(Snn): task x.y"]
    end
    subgraph OP["3 · Operations (infra specs)"]
        S["cdk synth --strict + cdk diff (dev)"] --> G5{{"Gate 5<br/>you approve the dev deploy"}}
        G5 --> DD["Agent deploys dev<br/>smoke test with evidence"]
        DD --> G6{{"Gate 6<br/>prod: you deploy, the agent never does"}}
    end
    IN --> CO --> OP
```

### Approval gates

| Gate | Decision | How it's enforced |
|---|---|---|
| 1–3 | Design, requirements and tasks are right | Kiro's spec flow pauses at each phase. Use Markdown Review to comment on specific lines. Don't use Quick Spec (no approval gates) for anything except throwaway tooling. |
| 4 | This task's diff is acceptable | Supervised mode for infrastructure and adapter work (§5). Each commit is a checkpoint you can return to. |
| 5 | Deploy to dev | Permission rule `ask` on `cdk deploy`. The shell-guard hook blocks prod stack names. aws-vault asks for MFA. |
| 6 | Deploy to prod | Never in an agent session: the shell guard blocks `TennisProd-*` deploys. You run it in your own terminal, or later through CI with a manual approval step. |

AWS warns that if every action needs a click, approvals turn into rubber stamps ("consent fatigue"). So there are no
gates on reading files, running tests or local synth.

### Task rhythm

- **Run one task at a time,** and commit after each one. Kiro's checkpoints don't capture changes made by shell
  commands, so git is the real safety net.
- **Hold off on "Run all Tasks"** (which runs independent tasks in parallel waves) until a spec type has worked well
  task by task. It produces large diffs.
- **Watch the start of each task.** If the agent goes wrong twice, stop, start a new chat with `#spec:<name>` and a
  clearer instruction, rather than piling on corrections.
- **Write down what must not change.** Every spec gets a "Must not change" section, and during the cut-over it uses
  "SHALL CONTINUE TO" requirements. This limits scope and catches regressions.

---

## 3. Verification

`npm run verify` at the repo root is the single command that decides whether something is done. It is implemented in
`scripts/verify.ts` and runs these steps in order:

| Step | Name | Command | Checks |
|---|---|---|---|
| 1 | `typecheck` | `npm run build`: `tsc --noEmit -p <project>` for `backend`, `packages/api-contracts`, `scripts` and `infrastructure` | Types across every workspace. No project references, because `cdk.json` runs `tsc --noEmit`, which `composite` projects can't use. |
| 2 | `lint` | `eslint .` | Lint, including `eslint-plugin-awscdk` in `infrastructure/` |
| 3 | `layer-rules` | `depcruise backend/src --config .dependency-cruiser.cjs` | The layer rules in SOFTWARE_ARCHITECTURE.md §8 |
| 4 | `unit` | `jest --selectProjects unit` | Domain, use cases, entrypoints, contract tests against fakes |
| 5 | `integration` | `docker info` precheck, then `jest --selectProjects integration --passWithNoTests` | Repositories against DynamoDB Local. **Fails with "Docker is not available", rather than skips, if Docker isn't running**, even while there are no integration tests. |
| 6 | `infrastructure-tests` | `npm test -w infrastructure` | CDK assertion tests and cdk-nag |
| 7 | `synth` | `npm exec -w infrastructure -- cdk synth --strict --quiet` | Synthesis with warnings treated as errors. Runs with AWS credentials removed (`AWS_PROFILE`, access keys, `AWS_VAULT` unset; config and credentials files pointed at a missing path; instance metadata off), which proves the env is explicit and there are no lookups. |
| 8 | `audit` | `npm audit --audit-level=high` | Known-vulnerable dependencies (the agent can introduce packages that turn out unsafe) |

A failed step doesn't stop the run: every step runs, the summary lists each step as `PASS` or `FAIL` with the reason
(for example `exit code 2`), and the command exits 1 if any step failed.

Not part of `verify`, but still deterministic:
- **A git pre-commit hook** runs a secrets scan (for example gitleaks) and lint on staged files. It runs on your
  commits as well as the agent's. Kiro file hooks only fire on edits the agent makes.
- **CI later** runs the same `verify` plus IaC scanning, with OIDC credentials and a manual approval before prod
  (INFRASTRUCTURE.md §10).

When the agent says a task is done, it must paste the `verify` summary. A task without that proof isn't done.

---

## 4. Kiro configuration

All of it lives in `.kiro/`, is committed, and is reviewed like code.

### 4.1 Steering (`.kiro/steering/`)

The existing `product.md` is kept, trimmed and made accurate. `.kiro/README.md` lists steering files that don't
exist, so it gets rewritten too.

| File | Inclusion | Content (short; links rather than copies) |
|---|---|---|
| `product.md` | always | What the product is, the £5 budget, region eu-west-2, rules on keeping docs current. Links to `SPEC.md`. |
| `tech.md` | always | Stack (TypeScript strict, Node 26, CDK v2, Powertools, Zod, Jest), the `verify` command, the `aws-vault` prefix rule, commit format |
| `structure.md` | always | Workspace layout and the layer dependency rule, with `#[[file:docs/architecture/SOFTWARE_ARCHITECTURE.md]]` |
| `workflow.md` | always | §2 above in under 40 lines: gates, test-first rhythm, proof of verification, what the agent must never do |
| `security.md` | always | Invariants with reasons: no `*` in IAM actions or resources (except X-Ray), no secrets in code or logs, no physical resource names, no prod deploys from an agent |
| `backend-domain.md` | fileMatch `backend/src/domain/**`, `backend/src/application/**` | No I/O or SDK imports, value-object patterns, error types |
| `backend-dynamodb.md` | fileMatch `backend/src/adapters/dynamodb/**` | One method per access pattern. Links `#[[file:docs/architecture/DATA_MODEL.md]]` and the repository rules in SOFTWARE_ARCHITECTURE.md §6.2. |
| `infrastructure-cdk.md` | fileMatch `infrastructure/**` | Construct conventions and stable logical IDs. Links `#[[file:docs/architecture/INFRASTRUCTURE.md]]`. |
| `testing.md` | fileMatch `**/*.test.ts`, `backend/test/**` | Which test level goes where, fakes vs SDK mocks, naming tests after `AP-xx` and requirement IDs |
| `deploy-runbook.md` | manual (`/deploy-runbook`) | Synth, diff, deploy for dev; the manual CloudFront Free plan step; rollback |

Kiro warns when a single always-included file is over 40,000 characters, or all of them together are over 100,000.
Each always-on file here is meant to stay under about 60 lines. Linking with `#[[file:]]` keeps the architecture docs
in one place.

### 4.2 Hooks (`.kiro/hooks/*.json`, v1 schema)

The three existing hooks are disabled `agent`-type prompts, which can't block anything. They're replaced by `command`
hooks for anything deterministic (no credits used, and they can block), plus one `agent` hook for spec checks.

| Hook | Trigger · matcher | Action | Purpose |
|---|---|---|---|
| `shell-guard` | `PreToolUse` · `shell` | command: `node scripts/agent-hooks/shell-guard.mjs` | **Blocks:** any deploy or destroy of `TennisProd-*` stacks; `aws`/`cdk` commands without the `aws-vault exec` prefix; `git push --force`; `rm -rf` outside `cdk.out`/`dist`; `--hotswap`/`--express` against prod; reading `~/.aws` or `.env` |
| `task-preflight` | `PreTaskExec` | command: `node scripts/agent-hooks/require-clean-tree.mjs` | **Blocks** a task from starting with uncommitted changes, so each task is one reviewable diff |
| `task-verify` | `PostTaskExec` | command: `npm run verify --silent` (timeout 900 s) | Runs verification after every task, so the result is visible even if the agent forgot |
| `task-spec-check` | `PostTaskExec` | agent: "Compare the diff for this task with its tasks.md entry and the spec's Must-not-change section. List files changed outside the task's scope." | A cheap scope check. Agent hooks can't block, so the reviewer agent and gate 4 still apply. |
| `lint-on-save` | `PostFileSave` · `(backend\|infrastructure\|packages)/.*\.ts$` | command: `npx eslint --fix {{filePath}}` | Fast feedback on edits the agent makes |

Things to check while building the hooks (S00):
- **Blocking exit code.** Kiro's docs conflict. One page says exit code 2 blocks; another says any non-zero exit
  blocks `PreToolUse`. Test both with a dummy command before relying on the guard.
- **Hook input shape.** The JSON on stdin for `PreToolUse` shell calls isn't documented field by field. Log one
  sample, then write the parser against it.
- **Manual tasks.** New manual-trigger hooks aren't supported in the v1 schema, so on-demand workflows use skills
  (§4.4) or manual steering.

### 4.3 Custom agents (`.kiro/agents/*.md`)

Custom agents don't load steering or skills unless you list them, so each agent's `resources` includes
`file://.kiro/steering/**/*.md`. Subagents share the main agent's steering, MCP servers and permissions, but get
their own context window. When permissions conflict, the stricter of the parent's and the subagent's policy wins.

| Agent | Tools | Permissions | Role |
|---|---|---|---|
| *(default agent)* | all | mode and rules in §5 | Implements tasks |
| `spec-reviewer` | `read`, `shell` | shell allows only `git diff *`, `git log *`, `npm run verify*`; writes denied | Reads the diff against `tasks.md`, the requirements, the architecture docs and "Must not change". Flags weakened or deleted tests and scope creep. Ignores style. Replies `PASS` or `NEEDS_CHANGES` with reasons. Uses a different `model` from the implementer where available. |
| `test-author` | `read`, `write` | writes allowed only under `backend/test/**` and `infrastructure/test/**` | Writes the failing tests at the start of each task, so the tests and the implementation come from different contexts |
| `cdk-reviewer` | `read`, `shell` | shell allows `npx cdk synth *`, `npx cdk diff TennisDev-*`; `cdk deploy` and `destroy` denied | Reviews infrastructure changes: cdk-nag output, IAM statements, and whether the diff replaces any stateful resource |
| `researcher` | `read`, `web` | no `shell`, no `write`, no MCP | Reads external APIs, HAR files and docs, and reports findings as plain text. Has no AWS access, so injected instructions in the content can't do anything. |

The main agent runs `spec-reviewer` after each task. On `NEEDS_CHANGES` it fixes the issues and asks again, at most 3
rounds, then stops and asks you. This follows Kiro's documented review-loop pattern for subagents.

### 4.4 Skills (`.kiro/skills/<name>/SKILL.md`)

Skills are workflows that load on demand: Kiro reads the name and description at startup and loads the rest when a
request matches, or when you type `/name`.

| Skill | What it does |
|---|---|
| `verify` | Runs `npm run verify` and summarises each step's result as proof. Never skips a step. |
| `new-access-pattern` | Checklist for adding a query: add an `AP-xx` to DATA_MODEL.md → port method → contract test → integration test → repository method → IAM action in INFRASTRUCTURE.md §7 → IAM assertion test |
| `new-lambda` | Checklist: entrypoint → use case → composition builder → `TennisFunction` → narrow grants → event-source settings → construct test → alarm coverage |
| `deploy-dev` | `synth --strict` → `diff TennisDev-*` → stop if a stateful resource would be replaced → ask → deploy → smoke test → report |
| `cost-check` | Compares a diff with INFRASTRUCTURE.md §11 and flags new billable resources or anything on the "breaks the budget" list |

### 4.5 MCP

- **Keep:** the AWS MCP server from the aws-core power (docs, skills, sandboxed scripts). Its tools should run under
  the agent's read-only AWS profile.
- **Optional:** draw.io (`@drawio/mcp`) for diagrams.
- **Rules:** no `autoApprove: ["*"]`. Only read-only tools are auto-approved. `disabledTools` covers anything that
  changes resources. Use `${VAR}` references, never inline credentials (Kiro MCP security docs).

---

## 5. Permissions and credentials

### Modes per kind of work

Kiro has three modes: **Supervised**, **Accept file changes** (formerly "Autopilot") and **Approve for me**, which
lets a model decide which actions are safe. The setting is `kiroAgent.agentAutonomy`.

| Work | Mode |
|---|---|
| `infrastructure/**`, `adapters/**`, anything touching IAM, data or deploys | Supervised |
| Domain and use-case tasks with tests already committed | Accept file changes. Shell commands still follow the rules below. |
| Any session with AWS credentials | Never "Approve for me" |

### Permission rules (applied in every mode)

- **Allow:** `npm run *`, `npx tsc *`, `npx jest *`, `npx eslint *`, `git status`, `git diff *`, `git log *`, `git add *`, `git commit *`.
- **Ask:** `aws-vault exec *`, `npx cdk deploy *`, `npx cdk destroy *`, `git push *`, `npm install *` (new dependencies are a supply-chain risk).
- **Deny:** reading `.env*`, `~/.aws/**` or `*.pem`; `git push --force*`.

Kiro supports permission rules (`permissions.yaml`, and `permissions.rules` in agent files). Check the file's location
and syntax while doing S00 **(verify)**.

### AWS credentials for the agent

| Profile | Used by | Allowed |
|---|---|---|
| `tennis-agent` (new, aws-vault) | The agent, for synth with context, `cdk diff`, reading logs and metrics | Read-only access plus assuming the CDK bootstrap *lookup* role. No deploy role. Can't change resources. |
| `tennis` (existing) | Dev deploys the agent runs after gate 5, and every prod deploy you run yourself | Full deploy rights. aws-vault's MFA prompt means a person is present for each session **(verify the session settings)**. |

The project rule currently says every AWS command uses `aws-vault exec tennis --`. Adding `tennis-agent` means
changing that rule, which happens in S00.

---

## 6. Git conventions

- **Branches:** one per spec, `spec/<nn>-<name>`. It merges to `main` when the spec's exit criteria (§2 of the
  implementation plan) are met.
- **Commits:** one per task, `feat(S06): 2.3 close slot when missing from API`. Test commits come first:
  `test(S06): 2.3 failing tests for slot close`.
- **Specs and steering are committed** (Kiro specs best practice), so the history shows why each change was made.
- **Docs change with code.** If a task changes behaviour described in `docs/architecture/*`, it updates that doc in
  the same commit (project rule).

---

## 7. Setting up the workflow

Spec `S00` builds everything in §3–§6, and is itself done with this workflow. It's mostly configuration, so its tests
are dry runs:
- the shell guard blocks a fake `cdk deploy TennisProd-App`;
- the pre-task hook blocks when the git tree is dirty;
- `verify` fails when a test fails and when Docker is stopped;
- `spec-reviewer` returns `NEEDS_CHANGES` on a deliberately out-of-scope change.

---

## 8. Sources

**Kiro:**
- [Specs](https://kiro.dev/docs/specs/), [Feature specs](https://kiro.dev/docs/specs/feature-specs/), [Spec best practices](https://kiro.dev/docs/specs/best-practices/)
- [Steering](https://kiro.dev/docs/steering/)
- [Hooks](https://kiro.dev/docs/hooks/), [Hook types](https://kiro.dev/docs/hooks/types/), [Hook actions](https://kiro.dev/docs/hooks/actions/), [Hook best practices](https://kiro.dev/docs/hooks/best-practices/)
- [Custom agents](https://kiro.dev/docs/custom-agents/creating/), [Agent configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference/), [Subagents](https://kiro.dev/docs/custom-agents/subagents/)
- [Skills](https://kiro.dev/docs/skills/), [Powers](https://kiro.dev/docs/powers/)
- [MCP configuration](https://kiro.dev/docs/mcp/configuration/), [MCP security](https://kiro.dev/docs/mcp/security/)
- [Autopilot and permission modes](https://kiro.dev/docs/ide/chat/autopilot/), [Checkpoints](https://kiro.dev/docs/checkpoints/)

**AWS:**
- [AI-Driven Development Life Cycle](https://aws.amazon.com/blogs/devops/ai-driven-development-life-cycle/), [awslabs/aidlc-workflows](https://github.com/awslabs/aidlc-workflows) (units of work, bolts, walking skeleton, gates, verification command)
- [Balancing speed and safety: a control framework for AI coding agents](https://aws.amazon.com/blogs/security/balancing-speed-and-safety-a-control-framework-for-ai-coding-agents/)
- [Well-Architected Agentic AI Lens: AGENTSEC02-BP01](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec02-bp01.html)
- [Prescriptive Guidance: generative AI in the SDLC](https://docs.aws.amazon.com/prescriptive-guidance/latest/strategy-accelerate-software-dev-lifecycle-gen-ai/best-practices.html)

**Anthropic:**
- [Claude Code best practices](https://code.claude.com/docs/en/best-practices), and the [2025 post](https://www.anthropic.com/engineering/claude-code-best-practices)
- [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)

**Where sources disagree, and the choice made here:**
- **How much process:** AI-DLC's full engine vs Anthropic's "simplest thing that works". This plan borrows AI-DLC's
  concepts and keeps the process light.
- **Who reviews:** a fresh session of the same model, or a different model. This plan uses a different model where
  available.
- **Who deploys:** AI-DLC lets the AI deploy behind a gate. AWS Security and Anthropic keep prod with a person.
  Here, the agent deploys dev behind a gate, and only you deploy prod.
