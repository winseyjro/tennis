// Tests for the CDK app built by buildApp: Requirements 7.3, 8.1, 8.2, 8.3, 8.4, 9.4 (design D10–D14, "Stack identity
// and tags" table). cdk-nag registration (R9.5) is in nag.test.ts.
//
// Property 2: every stack is credential-free, tagged and protected per stage.
// Property 3: stacks contain no billable resources beyond the expected per-stack list (S02 D26 replaced the S01
// "metadata only" check with that list; S02 adds R11.5's no-import and dependency checks).
// Both are checked over every stack buildApp returns, for two stage lists: the real config.ts `stages`, and a variant
// with different accounts and swapped flags. The variant catches values hard-coded in lib/ instead of read from the
// stage config. The expected values come from an oracle written from the design tables, not from the implementation.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import * as ts from "typescript";
import { type App, AspectPriority, Aspects, type IAspect, Stack, Token } from "aws-cdk-lib";
import { CfnTable } from "aws-cdk-lib/aws-dynamodb";
import { ArtifactMetadataEntryType } from "aws-cdk-lib/cloud-assembly-schema";
import { type CloudAssembly, type CloudFormationStackArtifact, SynthesisMessageLevel } from "aws-cdk-lib/cx-api";
import { buildApp, type BuiltApp, stackPrefix } from "../lib/app";
import { RequireRetention } from "../lib/aspects/RequireRetention";
import { stages, type StageConfig, type StageName } from "../lib/config";
import { AccountStack } from "../lib/stacks/AccountStack";
import { AppStack } from "../lib/stacks/AppStack";
import { StatefulStack } from "../lib/stacks/StatefulStack";
import { newCliLikeApp } from "./helpers/cdkApp";

type StackKind = "stateful" | "app" | "account";

interface ExpectedStack {
  readonly id: string;
  readonly kind: StackKind;
  readonly stage: StageName;
  readonly env: { readonly account: string; readonly region: string };
  readonly terminationProtection: boolean;
  readonly tags: Readonly<Record<string, string>>;
  readonly requireRetainedTables: boolean;
  /** Every resource type in the template, sorted, one entry per resource (S02 D26 replaced "only metadata"). */
  readonly resourceTypes: readonly string[];
  /** Stack names this stack depends on (R11.5: App on its own Stateful stack only). */
  readonly dependsOn: readonly string[];
}

/** `n` copies of `type`, for resource lists with repeated types. */
function times(n: number, type: string): string[] {
  return Array.from({ length: n }, () => type);
}

// Per-kind resource lists, extended by each spec that adds resources. S02 task 10 adds the CourtAvailability table
// (TableV2 → AWS::DynamoDB::GlobalTable) to Stateful; task 11 adds the NotificationEngine (design D22) to App:
// 3 TennisFunctions (function, log group, role, default policy each), the scheduler role and its policy, 4 queues with
// their TLS-only policies, the orchestrator's EventInvokeConfig, 2 event source mappings and 1 schedule. S04 task 10
// adds UserPreferences, CourtSubscription and NotificationHistory to Stateful (S04 R17.1), so it holds four tables.
// S05 adds the ReleaseWindow schedule to App and nothing else (S05 R10.5), so App holds 2 schedules.
const RESOURCE_TYPES: Readonly<Record<StackKind, readonly string[]>> = {
  stateful: ["AWS::CDK::Metadata", ...times(4, "AWS::DynamoDB::GlobalTable")],
  app: [
    "AWS::CDK::Metadata",
    ...times(3, "AWS::Lambda::Function"),
    ...times(3, "AWS::Logs::LogGroup"),
    ...times(4, "AWS::IAM::Role"),
    ...times(4, "AWS::IAM::Policy"),
    ...times(4, "AWS::SQS::Queue"),
    ...times(4, "AWS::SQS::QueuePolicy"),
    "AWS::Lambda::EventInvokeConfig",
    ...times(2, "AWS::Lambda::EventSourceMapping"),
    ...times(2, "AWS::Scheduler::Schedule"),
  ],
  account: ["AWS::CDK::Metadata"],
};

/**
 * Every Stateful table's logical ID, locked (INFRASTRUCTURE.md §2 "Logical ID stability"). CourtAvailability's was
 * captured in S02; the other three at their first synthesis in S04 task 10.2 (aws-cdk-lib 2.279.0). A changed ID
 * means CloudFormation replaces the table, so never update these to make the test pass. DataTables.test.ts pins the
 * same values.
 */
const STATEFUL_TABLE_LOGICAL_IDS: readonly string[] = [
  "DataTablesCourtAvailabilityDAB38167",
  "DataTablesUserPreferencesE5A02176",
  "DataTablesCourtSubscriptionC9E73F90",
  "DataTablesNotificationHistory5A18C1D8",
];

const PREFIX: Readonly<Record<StageName, string>> = { prod: "TennisProd", dev: "TennisDev" };

// Same stage names (buildApp needs prod for TennisAccount), different accounts per stage, and flags swapped relative
// to config.ts, so a value copied from the wrong stage or hard-coded in lib/ gives a different result.
const VARIANT_STAGES: readonly StageConfig[] = [
  { stage: "prod", env: { account: "111111111111", region: "eu-west-2" }, alarms: false, retainData: false },
  { stage: "dev", env: { account: "222222222222", region: "eu-west-2" }, alarms: true, retainData: true },
];

const STAGE_SETS: ReadonlyArray<readonly [string, readonly StageConfig[]]> = [
  ["config.ts stages", stages],
  ["variant stages", VARIANT_STAGES],
];

function stageTags(stage: string): Record<string, string> {
  return { Project: "tennis-notifier", ManagedBy: "cdk", Stage: stage };
}

/** The oracle: the design's "Stack identity and tags" table, generalised to any stage list. */
function expectedStacks(stageList: readonly StageConfig[]): ExpectedStack[] {
  const expected: ExpectedStack[] = [];
  for (const s of stageList) {
    expected.push({
      id: `${PREFIX[s.stage]}-Stateful`,
      kind: "stateful",
      stage: s.stage,
      env: s.env,
      terminationProtection: s.retainData,
      tags: stageTags(s.stage),
      requireRetainedTables: s.retainData,
      resourceTypes: RESOURCE_TYPES.stateful,
      dependsOn: [],
    });
    expected.push({
      id: `${PREFIX[s.stage]}-App`,
      kind: "app",
      stage: s.stage,
      env: s.env,
      terminationProtection: false,
      tags: stageTags(s.stage),
      requireRetainedTables: s.retainData,
      resourceTypes: RESOURCE_TYPES.app,
      dependsOn: [`${PREFIX[s.stage]}-Stateful`],
    });
  }
  const prod = stageList.find((s: StageConfig) => s.stage === "prod");
  if (prod === undefined) throw new Error("stage list has no prod stage");
  expected.push({
    id: "TennisAccount",
    kind: "account",
    stage: "prod",
    env: prod.env,
    terminationProtection: false,
    tags: stageTags("account"),
    requireRetainedTables: true,
    resourceTypes: RESOURCE_TYPES.account,
    dependsOn: [],
  });
  return expected;
}

function pickStack(built: BuiltApp, e: ExpectedStack): Stack {
  switch (e.kind) {
    case "stateful":
      return built.stages[e.stage].stateful;
    case "app":
      return built.stages[e.stage].app;
    case "account":
      return built.account;
  }
}

/**
 * Reads the mode of a registered RequireRetention instance by its behaviour: a table with no removal policies is a
 * violation only when requireRetainedTables is true. The probe table lives in a scratch app, so the app under test
 * is not changed.
 */
function probeRequireRetainedTables(aspect: IAspect): boolean {
  const scratch = new Stack(undefined, "Probe");
  const table = new CfnTable(scratch, "Table", {
    keySchema: [{ attributeName: "pk", keyType: "HASH" }],
    attributeDefinitions: [{ attributeName: "pk", attributeType: "S" }],
    billingMode: "PAY_PER_REQUEST",
  });
  aspect.visit(table);
  return table.node.metadata.some((m) => m.type === ArtifactMetadataEntryType.ERROR);
}

describe.each(STAGE_SETS)("buildApp(%s)", (_label: string, stageList: readonly StageConfig[]) => {
  const expected: readonly ExpectedStack[] = expectedStacks(stageList);
  const cases = expected.map((e: ExpectedStack) => [e.id, e] as const);
  let built: BuiltApp;
  let assembly: CloudAssembly;

  beforeAll(() => {
    const app: App = newCliLikeApp();
    built = buildApp(app, stageList);
    assembly = app.synth();
  });

  function artifact(id: string): CloudFormationStackArtifact {
    return assembly.getStackByName(id);
  }

  describe("R8.1 stacks and environments", () => {
    it("synthesises exactly the five expected stacks", () => {
      expect(assembly.stacks.map((a: CloudFormationStackArtifact) => a.stackName).sort()).toEqual(
        expected.map((e: ExpectedStack) => e.id).sort(),
      );
    });

    it.each(cases)("%s is returned in the right slot of BuiltApp, with the right class", (_id, e) => {
      const stack = pickStack(built, e);
      const expectedClass = { stateful: StatefulStack, app: AppStack, account: AccountStack }[e.kind];
      expect(stack).toBeInstanceOf(expectedClass);
      expect(stack.stackName).toBe(e.id);
      expect(stack.node.id).toBe(e.id);
    });

    it.each(cases)("%s has an explicit env equal to its stage's account and region", (_id, e) => {
      const stack = pickStack(built, e);
      expect(Token.isUnresolved(stack.account)).toBe(false);
      expect(Token.isUnresolved(stack.region)).toBe(false);
      expect({ account: stack.account, region: stack.region }).toEqual(e.env);
      expect(artifact(e.id).environment).toMatchObject({ account: e.env.account, region: e.env.region });
    });

    it("needs no context lookups, so synthesis never needs credentials", () => {
      expect(assembly.manifest.missing ?? []).toEqual([]);
    });
  });

  describe("R8.2 termination protection", () => {
    it.each(cases)("%s has termination protection per D10", (_id, e) => {
      expect(pickStack(built, e).terminationProtection).toBe(e.terminationProtection);
      expect(artifact(e.id).terminationProtection ?? false).toBe(e.terminationProtection);
    });
  });

  describe("R8.3 stack tags", () => {
    // With @aws-cdk/core:explicitStackTags (cdk.json), only the `tags` prop produces stack-level tags, so the
    // artifact's tags prove the D13 mechanism as well as the values.
    it.each(cases)("%s carries exactly the Project, ManagedBy and Stage tags", (_id, e) => {
      expect(artifact(e.id).tags).toEqual(e.tags);
      expect(pickStack(built, e).tags.tagValues()).toEqual(e.tags);
    });
  });

  describe("R9.4 RequireRetention on every stack", () => {
    it.each(cases)("%s has one RequireRetention, read-only priority, the stage's table mode", (_id, e) => {
      const applications = Aspects.of(pickStack(built, e)).applied.filter((a) => a.aspect instanceof RequireRetention);
      expect(applications).toHaveLength(1);
      const [application] = applications;
      if (application === undefined) throw new Error(`${e.id} has no RequireRetention`);
      expect(application.priority).toBe(AspectPriority.READONLY);
      expect(probeRequireRetainedTables(application.aspect)).toBe(e.requireRetainedTables);
    });
  });

  describe("R8.4 stack contents (Property 3, per-stack resource list since S02 D26)", () => {
    // S01 checked "only AWS::CDK::Metadata". From S02 each stack kind has an exact list, so a resource appearing in
    // the wrong stack (for example a table in App, R11.5) or a billable resource nobody planned fails here.
    it.each(cases)("%s contains exactly the expected resource types", (_id, e) => {
      const resources = (artifact(e.id).template as { Resources?: Record<string, { Type: string }> }).Resources ?? {};
      expect(Object.values(resources).map((r) => r.Type).sort()).toEqual([...e.resourceTypes].sort());
    });

    const statefulCases = cases.filter(([, e]) => e.kind === "stateful");
    it.each(statefulCases)("S04 R18.4 %s holds its tables under their locked logical IDs", (_id, e) => {
      const resources = (artifact(e.id).template as { Resources?: Record<string, { Type: string }> }).Resources ?? {};
      const tableIds = Object.entries(resources)
        .filter(([, r]) => r.Type === "AWS::DynamoDB::GlobalTable")
        .map(([id]) => id);
      expect(tableIds.sort()).toEqual([...STATEFUL_TABLE_LOGICAL_IDS].sort());
    });

    it.each(cases)("%s has no error annotations", (_id, e) => {
      const errors = artifact(e.id).messages.filter((m) => m.level === SynthesisMessageLevel.ERROR);
      expect(errors).toEqual([]);
    });
  });

  describe("R11.5 Stateful → App references", () => {
    // Weak cross-stack references (cdk.json) pass values through stack outputs and parameters, never exports, so no
    // template may hold Fn::ImportValue. Passes trivially until task 11 makes AppStack reference the table.
    it.each(cases)("%s has no Fn::ImportValue", (_id, e) => {
      expect(JSON.stringify(artifact(e.id).template)).not.toContain("Fn::ImportValue");
    });

    // AppStack depends on its own stage's StatefulStack and nothing else; nothing depends the other way, which would
    // be a cycle (INFRASTRUCTURE.md §2).
    it.each(cases)("%s has exactly the expected stack dependencies", (_id, e) => {
      expect(pickStack(built, e).dependencies.map((s: Stack) => s.stackName).sort()).toEqual([...e.dependsOn].sort());
    });
  });
});

describe("stackPrefix", () => {
  it.each([
    ["prod", "TennisProd"],
    ["dev", "TennisDev"],
  ] as const)("%s → %s", (stage: StageName, prefix: string) => {
    expect(stackPrefix(stage)).toBe(prefix);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R7.3 source scan. R7.3 restricts imports of the stage list (Stage_Config), so lib/ may still use `import type` for
// StageConfig and StageName, which the stack props in the design need. Any value import, re-export, require() or
// dynamic import() of config.ts outside bin/app.ts fails. The scan parses each file with the TypeScript compiler, so
// comments and strings don't count.
// ---------------------------------------------------------------------------------------------------------------

const WORKSPACE_ROOT: string = path.resolve(__dirname, "..");
const CONFIG_MODULE: string = path.join(WORKSPACE_ROOT, "lib", "config");
const BIN_APP: string = path.join(WORKSPACE_ROOT, "bin", "app.ts");

interface ConfigImport {
  readonly line: number;
  readonly typeOnly: boolean;
}

function tsFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile() && d.name.endsWith(".ts"))
    .map((d) => path.join(d.parentPath, d.name))
    .sort();
}

function resolvesToConfig(fromFile: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) return false;
  const resolved = path.resolve(path.dirname(fromFile), specifier).replace(/\.(js|ts)$/, "");
  return resolved === CONFIG_MODULE;
}

function configImports(fileName: string, text: string): ConfigImport[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true);
  const found: ConfigImport[] = [];
  const record = (node: ts.Node, typeOnly: boolean): void => {
    found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, typeOnly });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (resolvesToConfig(fileName, node.moduleSpecifier.text)) {
        const clause = node.importClause;
        const allNamedTypeOnly =
          clause !== undefined &&
          clause.name === undefined &&
          clause.namedBindings !== undefined &&
          ts.isNamedImports(clause.namedBindings) &&
          clause.namedBindings.elements.length > 0 &&
          clause.namedBindings.elements.every((el) => el.isTypeOnly);
        record(node, clause !== undefined && (clause.isTypeOnly || allNamedTypeOnly));
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (resolvesToConfig(fileName, node.moduleSpecifier.text)) {
        const clause = node.exportClause;
        const allNamedTypeOnly =
          clause !== undefined &&
          ts.isNamedExports(clause) &&
          clause.elements.length > 0 &&
          clause.elements.every((el) => el.isTypeOnly);
        record(node, node.isTypeOnly || allNamedTypeOnly);
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      if (resolvesToConfig(fileName, node.moduleReference.expression.text)) record(node, node.isTypeOnly);
    } else if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const [arg] = node.arguments;
      if ((isRequire || isDynamicImport) && arg !== undefined && ts.isStringLiteralLike(arg)) {
        if (resolvesToConfig(fileName, arg.text)) record(node, false);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function processEnvLines(fileName: string, text: string): number[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true);
  const lines: number[] = [];
  const isProcess = (e: ts.Expression): boolean =>
    (ts.isIdentifier(e) && e.text === "process") || (ts.isPropertyAccessExpression(e) && e.name.text === "process");
  const visit = (node: ts.Node): void => {
    const hit =
      (ts.isPropertyAccessExpression(node) && node.name.text === "env" && isProcess(node.expression)) ||
      (ts.isElementAccessExpression(node) &&
        isProcess(node.expression) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        node.argumentExpression.text === "env");
    if (hit) lines.push(source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

describe("R7.3 source scan helpers recognise what they must", () => {
  const libFile = path.join(WORKSPACE_ROOT, "lib", "stacks", "Example.ts");

  it.each([
    ['import { stages } from "../config";', [{ line: 1, typeOnly: false }]],
    ['import * as config from "../config.js";', [{ line: 1, typeOnly: false }]],
    ['import "../config";', [{ line: 1, typeOnly: false }]],
    ['import { type StageConfig, stages } from "../config";', [{ line: 1, typeOnly: false }]],
    ['export { stages } from "../config";', [{ line: 1, typeOnly: false }]],
    ['const c = require("../config");', [{ line: 1, typeOnly: false }]],
    ['void import("../config");', [{ line: 1, typeOnly: false }]],
    ['import type { StageConfig } from "../config";', [{ line: 1, typeOnly: true }]],
    ['import { type StageConfig, type StageName } from "../config";', [{ line: 1, typeOnly: true }]],
    ['import { stages } from "./config";', []],
    ['// import { stages } from "../config";', []],
  ] as const)("%s", (text: string, imports: readonly ConfigImport[]) => {
    expect(configImports(libFile, text)).toEqual(imports);
  });

  it.each([
    ["const a = process.env.X;", [1]],
    ['const a = process["env"];', [1]],
    ["const a = globalThis.process.env;", [1]],
    ["// process.env.X\nconst s = 'process.env';", []],
    ["const cwd = process.cwd();", []],
  ] as const)("%s", (text: string, lines: readonly number[]) => {
    expect(processEnvLines(libFile, text)).toEqual(lines);
  });
});

describe("R7.3 only bin/app.ts imports the stage config; lib/ never reads process.env", () => {
  const libFiles: string[] = tsFilesUnder(path.join(WORKSPACE_ROOT, "lib"));
  const binFiles: string[] = tsFilesUnder(path.join(WORKSPACE_ROOT, "bin"));

  it("scans the files buildApp and the stacks live in", () => {
    const relative = libFiles.map((f: string) => path.relative(WORKSPACE_ROOT, f));
    expect(relative).toEqual(
      expect.arrayContaining([
        "lib/app.ts",
        "lib/config.ts",
        "lib/stacks/StatefulStack.ts",
        "lib/stacks/AppStack.ts",
        "lib/stacks/AccountStack.ts",
      ]),
    );
    expect(binFiles).toContain(BIN_APP);
  });

  it("bin/app.ts imports the stage list from config.ts", () => {
    const imports = configImports(BIN_APP, readFileSync(BIN_APP, "utf8"));
    expect(imports.some((i: ConfigImport) => !i.typeOnly)).toBe(true);
  });

  it("no other file under bin/ or lib/ has a value import of config.ts", () => {
    const offenders = [...libFiles, ...binFiles]
      .filter((f: string) => f !== BIN_APP)
      .flatMap((f: string) =>
        configImports(f, readFileSync(f, "utf8"))
          .filter((i: ConfigImport) => !i.typeOnly)
          .map((i: ConfigImport) => `${path.relative(WORKSPACE_ROOT, f)}:${i.line}`),
      );
    expect(offenders).toEqual([]);
  });

  it("no file under lib/ references process.env", () => {
    const offenders = libFiles.flatMap((f: string) =>
      processEnvLines(f, readFileSync(f, "utf8")).map((line: number) => `${path.relative(WORKSPACE_ROOT, f)}:${line}`),
    );
    expect(offenders).toEqual([]);
  });
});
