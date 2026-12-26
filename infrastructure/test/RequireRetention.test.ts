// Tests for the RequireRetention aspect: Requirements 9.1, 9.2, 9.3 (design D14, "RequireRetention" rules table).
//
// Property 1: Retention violations are reported exactly. The input space is small and finite, so it is covered
// exhaustively (design Testing Strategy) instead of with random generation: every combination of log group
// retention × table kind × deletion policy × update-replace policy × requireRetainedTables gets its own stack, and
// the error annotations must be exactly the expected set of construct paths.
//
// Deletion and update-replace policies are varied independently over Retain / Delete / unset, because either one
// not being Retain is a violation, and an unset policy is the L1 default.
//
// Each check builds a fresh App, because Annotations.fromStack and Template.fromStack each force a synth.
import { Annotations, Match, Template } from "aws-cdk-lib/assertions";
import { App, AspectPriority, Aspects, CfnDeletionPolicy, Stack } from "aws-cdk-lib";
import { CfnGlobalTable, CfnTable } from "aws-cdk-lib/aws-dynamodb";
import { CfnLogGroup, LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { SynthesisMessage } from "aws-cdk-lib/cx-api";
import { Construct, type IConstruct } from "constructs";
import { RequireRetention } from "../lib/aspects/RequireRetention";

const STACK_ID = "TestStack";

type TableKind = "CfnTable" | "CfnGlobalTable";
type Policy = "Retain" | "Delete" | "unset";

const TABLE_KINDS: readonly TableKind[] = ["CfnTable", "CfnGlobalTable"];
const POLICIES: readonly Policy[] = ["Retain", "Delete", "unset"];
const MODES: readonly boolean[] = [true, false];
const LOG_RETENTION: readonly boolean[] = [true, false];

interface TableSpec {
  readonly id: string;
  readonly kind: TableKind;
  readonly deletionPolicy: Policy;
  readonly updateReplacePolicy: Policy;
}

interface LogGroupSpec {
  readonly id: string;
  readonly withRetention: boolean;
}

interface TreeSpec {
  readonly logGroups: readonly LogGroupSpec[];
  readonly tables: readonly TableSpec[];
}

function toCfnPolicy(policy: Policy): CfnDeletionPolicy | undefined {
  switch (policy) {
    case "Retain":
      return CfnDeletionPolicy.RETAIN;
    case "Delete":
      return CfnDeletionPolicy.DELETE;
    case "unset":
      return undefined;
  }
}

function addLogGroup(scope: Construct, spec: LogGroupSpec): void {
  new CfnLogGroup(scope, spec.id, spec.withRetention ? { retentionInDays: 30 } : {});
}

function addTable(scope: Construct, spec: TableSpec): void {
  const keySchema = [{ attributeName: "pk", keyType: "HASH" }];
  const attributeDefinitions = [{ attributeName: "pk", attributeType: "S" }];
  const table: CfnTable | CfnGlobalTable =
    spec.kind === "CfnTable"
      ? new CfnTable(scope, spec.id, { keySchema, attributeDefinitions, billingMode: "PAY_PER_REQUEST" })
      : new CfnGlobalTable(scope, spec.id, {
        keySchema,
        attributeDefinitions,
        billingMode: "PAY_PER_REQUEST",
        replicas: [{ region: "eu-west-2" }],
      });
  const deletionPolicy = toCfnPolicy(spec.deletionPolicy);
  const updateReplacePolicy = toCfnPolicy(spec.updateReplacePolicy);
  if (deletionPolicy !== undefined) table.cfnOptions.deletionPolicy = deletionPolicy;
  if (updateReplacePolicy !== undefined) table.cfnOptions.updateReplacePolicy = updateReplacePolicy;
}

/** Builds a stack from the spec in a fresh App, optionally with the aspect registered as buildApp will register it. */
function buildStack(tree: TreeSpec, aspect: { readonly requireRetainedTables: boolean } | undefined): Stack {
  const app = new App();
  const stack = new Stack(app, STACK_ID, { env: { account: "111111111111", region: "eu-west-2" } });
  for (const lg of tree.logGroups) addLogGroup(stack, lg);
  for (const t of tree.tables) addTable(stack, t);
  if (aspect !== undefined) {
    Aspects.of(stack).add(new RequireRetention(aspect), { priority: AspectPriority.READONLY });
  }
  return stack;
}

/** The oracle, written from the design's rules table (not from the implementation). */
function expectedErrorPaths(tree: TreeSpec, requireRetainedTables: boolean): string[] {
  const paths: string[] = [];
  for (const lg of tree.logGroups) {
    if (!lg.withRetention) paths.push(`/${STACK_ID}/${lg.id}`);
  }
  if (requireRetainedTables) {
    for (const t of tree.tables) {
      if (t.deletionPolicy !== "Retain" || t.updateReplacePolicy !== "Retain") paths.push(`/${STACK_ID}/${t.id}`);
    }
  }
  return paths.sort();
}

function errorPaths(stack: Stack): string[] {
  return Annotations.fromStack(stack)
    .findError("*", Match.anyValue())
    .map((m: SynthesisMessage) => m.id)
    .sort();
}

interface Case {
  readonly name: string;
  readonly tree: TreeSpec;
  readonly requireRetainedTables: boolean;
}

function singleCases(): Case[] {
  const cases: Case[] = [];
  for (const requireRetainedTables of MODES) {
    for (const withRetention of LOG_RETENTION) {
      for (const kind of TABLE_KINDS) {
        for (const deletionPolicy of POLICIES) {
          for (const updateReplacePolicy of POLICIES) {
            cases.push({
              name:
                `requireRetainedTables=${String(requireRetainedTables)}, log group ` +
                `${withRetention ? "with" : "without"} retention, ${kind} ` +
                `deletion=${deletionPolicy} updateReplace=${updateReplacePolicy}`,
              requireRetainedTables,
              tree: {
                logGroups: [{ id: "LogGroup", withRetention }],
                tables: [{ id: "Table", kind, deletionPolicy, updateReplacePolicy }],
              },
            });
          }
        }
      }
    }
  }
  return cases;
}

/** One stack holding every table variant and both log group variants, so one violation can't hide another. */
function mixedTree(): TreeSpec {
  const tables: TableSpec[] = [];
  for (const kind of TABLE_KINDS) {
    for (const deletionPolicy of POLICIES) {
      for (const updateReplacePolicy of POLICIES) {
        tables.push({ id: `${kind}-${deletionPolicy}-${updateReplacePolicy}`, kind, deletionPolicy, updateReplacePolicy });
      }
    }
  }
  return {
    logGroups: [
      { id: "LogsKept", withRetention: true },
      { id: "LogsForever", withRetention: false },
    ],
    tables,
  };
}

const SINGLE_CASES: readonly Case[] = singleCases();
const MIXED_CASES: readonly Case[] = MODES.map((requireRetainedTables: boolean) => ({
  name: `mixed tree, requireRetainedTables=${String(requireRetainedTables)}`,
  tree: mixedTree(),
  requireRetainedTables,
}));
const ALL_CASES: readonly Case[] = [...SINGLE_CASES, ...MIXED_CASES];

describe("Property 1: retention violations are reported exactly", () => {
  it("covers the full cross product (2 modes × 2 log groups × 2 table kinds × 3 × 3 policies)", () => {
    expect(SINGLE_CASES).toHaveLength(72);
  });

  it.each(ALL_CASES.map((c: Case) => [c.name, c] as const))(
    "%s: error annotations are exactly the expected paths",
    (_name: string, c: Case) => {
      const stack = buildStack(c.tree, { requireRetainedTables: c.requireRetainedTables });
      expect(errorPaths(stack)).toEqual(expectedErrorPaths(c.tree, c.requireRetainedTables));
    },
  );

  it.each(ALL_CASES.map((c: Case) => [c.name, c] as const))("%s: adds no warnings", (_name: string, c: Case) => {
    const stack = buildStack(c.tree, { requireRetainedTables: c.requireRetainedTables });
    expect(Annotations.fromStack(stack).findWarning("*", Match.anyValue())).toEqual([]);
  });
});

describe("R9.1 log groups without retentionInDays", () => {
  it.each(MODES)("reports a CfnLogGroup without retention (requireRetainedTables=%s)", (mode: boolean) => {
    const stack = buildStack({ logGroups: [{ id: "LogGroup", withRetention: false }], tables: [] }, {
      requireRetainedTables: mode,
    });
    expect(errorPaths(stack)).toEqual([`/${STACK_ID}/LogGroup`]);
  });

  it("reports an L2 LogGroup with infinite retention at its CfnLogGroup path, including when nested", () => {
    const app = new App();
    const stack = new Stack(app, STACK_ID);
    const nested = new Construct(stack, "Nested");
    new LogGroup(nested, "Forever", { retention: RetentionDays.INFINITE });
    new LogGroup(nested, "Month", { retention: RetentionDays.ONE_MONTH });
    Aspects.of(stack).add(new RequireRetention({ requireRetainedTables: false }), {
      priority: AspectPriority.READONLY,
    });
    expect(errorPaths(stack)).toEqual([`/${STACK_ID}/Nested/Forever/Resource`]);
  });

  it("does not report an L2 LogGroup left at its default retention", () => {
    const app = new App();
    const stack = new Stack(app, STACK_ID);
    new LogGroup(stack, "Default");
    Aspects.of(stack).add(new RequireRetention({ requireRetainedTables: true }), {
      priority: AspectPriority.READONLY,
    });
    expect(errorPaths(stack)).toEqual([]);
  });
});

describe("R9.2 tables must be retained when requireRetainedTables is true", () => {
  it.each(TABLE_KINDS)("%s with both policies Retain is not reported", (kind: TableKind) => {
    const tree: TreeSpec = {
      logGroups: [],
      tables: [{ id: "Table", kind, deletionPolicy: "Retain", updateReplacePolicy: "Retain" }],
    };
    expect(errorPaths(buildStack(tree, { requireRetainedTables: true }))).toEqual([]);
  });

  it.each(TABLE_KINDS)("%s with only the update-replace policy not Retain is reported", (kind: TableKind) => {
    const tree: TreeSpec = {
      logGroups: [],
      tables: [{ id: "Table", kind, deletionPolicy: "Retain", updateReplacePolicy: "Delete" }],
    };
    expect(errorPaths(buildStack(tree, { requireRetainedTables: true }))).toEqual([`/${STACK_ID}/Table`]);
  });

  it.each(TABLE_KINDS)("%s with only the deletion policy not Retain is reported", (kind: TableKind) => {
    const tree: TreeSpec = {
      logGroups: [],
      tables: [{ id: "Table", kind, deletionPolicy: "unset", updateReplacePolicy: "Retain" }],
    };
    expect(errorPaths(buildStack(tree, { requireRetainedTables: true }))).toEqual([`/${STACK_ID}/Table`]);
  });
});

describe("R9.3 no table checks when requireRetainedTables is false, and no mutation in either mode", () => {
  it.each(TABLE_KINDS)("%s with Delete policies is not reported", (kind: TableKind) => {
    const tree: TreeSpec = {
      logGroups: [],
      tables: [{ id: "Table", kind, deletionPolicy: "Delete", updateReplacePolicy: "Delete" }],
    };
    expect(errorPaths(buildStack(tree, { requireRetainedTables: false }))).toEqual([]);
  });

  it.each(ALL_CASES.map((c: Case) => [c.name, c] as const))(
    "%s: the synthesised template is identical with and without the aspect",
    (_name: string, c: Case) => {
      const withAspect = Template.fromStack(buildStack(c.tree, { requireRetainedTables: c.requireRetainedTables }));
      const withoutAspect = Template.fromStack(buildStack(c.tree, undefined));
      expect(withAspect.toJSON()).toEqual(withoutAspect.toJSON());
    },
  );

  // Synthesis itself adds nodes (BootstrapVersion, CheckBootstrapVersion), so the comparison is against a twin stack
  // synthesised without the aspect, not against the tree before synthesis.
  it.each(MODES)("adds no constructs to the tree (requireRetainedTables=%s)", (mode: boolean) => {
    const paths = (stack: Stack): string[] => {
      Annotations.fromStack(stack); // forces synth, which runs any registered aspect
      return stack.node.findAll().map((n: IConstruct) => n.node.path);
    };
    const withAspect = buildStack(mixedTree(), { requireRetainedTables: mode });
    const withoutAspect = buildStack(mixedTree(), undefined);
    expect(paths(withAspect)).toEqual(paths(withoutAspect));
  });
});
