// Stage configuration checks for Requirement 7.1 and 7.2 (design D11, Data Models "Stage configuration values").
// R7.3 (only bin/app.ts imports config, no process.env under lib/) is a source scan in app.test.ts (task 7.1).
// Blocks prefixed S06 use 06-matching-and-notification's requirement numbers (R10.5, R10.8–R10.11, R10.14, R15.3;
// S06 design D5, D6, D38, D40, D41, "Stage configuration values").
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ACCOUNT_ID, HOSTED_ZONE, REGION, stages, type StageConfig, type StageName } from "../lib/config";

interface ExpectedStage {
  readonly stage: StageName;
  readonly alarms: boolean;
  readonly retainData: boolean;
}

const EXPECTED_STAGES: readonly ExpectedStage[] = [
  { stage: "prod", alarms: true, retainData: true },
  { stage: "dev", alarms: false, retainData: false },
];

function stageNamed(name: StageName): StageConfig {
  const found = stages.find((s: StageConfig) => s.stage === name);
  if (found === undefined) throw new Error(`No stage named ${name}`);
  return found;
}

describe("R7.1 stages, account and region", () => {
  it("exports the account ID 711801599713", () => {
    expect(ACCOUNT_ID).toBe("711801599713");
  });

  it("exports the region eu-west-2", () => {
    expect(REGION).toBe("eu-west-2");
  });

  it("defines exactly the stages prod and dev, each once", () => {
    expect(stages.map((s: StageConfig) => s.stage).sort()).toEqual(["dev", "prod"]);
  });

  it.each(EXPECTED_STAGES.map((e: ExpectedStage) => e.stage))(
    "%s uses account 711801599713 and region eu-west-2",
    (name: StageName) => {
      expect(stageNamed(name).env).toEqual({ account: "711801599713", region: "eu-west-2" });
    },
  );
});

describe("R7.2 alarms and retainData per stage", () => {
  it.each(EXPECTED_STAGES)(
    "$stage has alarms $alarms and retainData $retainData",
    ({ stage, alarms, retainData }: ExpectedStage) => {
      const config = stageNamed(stage);
      expect(config.alarms).toBe(alarms);
      expect(config.retainData).toBe(retainData);
    },
  );
});

// S07 (07-auth-and-preferences-api) design "Stage configuration values", D2 and D21.
interface ExpectedS07Stage {
  readonly stage: StageName;
  readonly siteOrigins: readonly string[];
  readonly adminPasswordAuth: boolean;
}

const EXPECTED_S07_STAGES: readonly ExpectedS07Stage[] = [
  { stage: "prod", siteOrigins: [], adminPasswordAuth: false },
  { stage: "dev", siteOrigins: ["http://localhost:5173"], adminPasswordAuth: true },
];

describe("S07 R2.4 / R4.7 siteOrigins and adminPasswordAuth per stage", () => {
  it.each(EXPECTED_S07_STAGES)(
    "$stage has siteOrigins $siteOrigins and adminPasswordAuth $adminPasswordAuth",
    ({ stage, siteOrigins, adminPasswordAuth }: ExpectedS07Stage) => {
      const config = stageNamed(stage);
      expect(config.siteOrigins).toEqual(siteOrigins);
      expect(config.adminPasswordAuth).toBe(adminPasswordAuth);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------
// S06 (06-matching-and-notification): the hosted zone, the sending identities and the ops address (design "Stage
// configuration values", D5, D6, D38, D40). The rules of R10.9 and R10.10 are small functions so each can be shown
// failing on a value that breaks it, then applied to the real stages.
// ---------------------------------------------------------------------------------------------------------------

/** The public zone the domain registration created, read by the user with `route53 list-hosted-zones-by-name`. */
const COURTPING_ZONE_ID = "Z06216701Z8B7HOAH2L28";

/** True when `address` is a mailbox in exactly the domain `identity` (not a parent or a subdomain of it). */
function isAddressInDomain(address: string, identity: string): boolean {
  const at = address.lastIndexOf("@");
  return at > 0 && address.indexOf("@") === at && address.slice(at + 1) === identity;
}

/** True when `name` is a proper subdomain of `zone`: it ends in `.<zone>` and is longer than the zone. */
function isSubdomainOf(name: string, zone: string): boolean {
  return name.endsWith(`.${zone}`) && name.length > zone.length + 1 && !name.startsWith(".");
}

/** True when no two stages share an SES identity, so dev's sending reputation can't touch prod's. */
function identitiesDiffer(list: ReadonlyArray<{ readonly sesIdentity: string }>): boolean {
  return new Set(list.map((s) => s.sesIdentity)).size === list.length;
}

const RESERVED_DOMAINS: readonly string[] = ["example.com", "example.net", "example.org"];
const RESERVED_SUFFIXES: readonly string[] = ["example", "invalid", "test", "localhost"];

/**
 * R10.9: a real address on a real domain. One `@`, a non-empty local part, a dotted domain with no spaces, and not
 * a reserved example domain (RFC 2606 and RFC 6761 names, or a subdomain of one).
 */
function isAcceptableOpsEmail(value: string): boolean {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return false;
  const domain = value.slice(value.indexOf("@") + 1).toLowerCase();
  const labels = domain.split(".");
  if (labels.some((label: string) => label === "")) return false;
  if (RESERVED_DOMAINS.some((d: string) => domain === d || domain.endsWith(`.${d}`))) return false;
  const tld = labels[labels.length - 1] ?? "";
  return !RESERVED_SUFFIXES.includes(tld);
}

describe("S06 R10.11 the hosted zone", () => {
  it("HOSTED_ZONE is courtping.net with the zone ID the user read from Route 53", () => {
    expect(HOSTED_ZONE).toEqual({ hostedZoneId: COURTPING_ZONE_ID, zoneName: "courtping.net" });
    expect(HOSTED_ZONE.hostedZoneId).toMatch(/^Z[A-Z0-9]+$/);
  });

  it.each(EXPECTED_STAGES.map((e: ExpectedStage) => e.stage))(
    "%s's hostedZone is HOSTED_ZONE (D40)",
    (name: StageName) => {
      expect(stageNamed(name).hostedZone).toEqual({ hostedZoneId: COURTPING_ZONE_ID, zoneName: "courtping.net" });
      expect(stageNamed(name).hostedZone).toEqual(HOSTED_ZONE);
    },
  );
});

interface ExpectedS06Stage {
  readonly stage: StageName;
  readonly sesIdentity: string;
  readonly senderAddress: string;
}

const EXPECTED_S06_STAGES: readonly ExpectedS06Stage[] = [
  { stage: "prod", sesIdentity: "mail.courtping.net", senderAddress: "alerts@mail.courtping.net" },
  { stage: "dev", sesIdentity: "mail.dev.courtping.net", senderAddress: "alerts@mail.dev.courtping.net" },
];

describe("S06 R10.5 sending identity and sender per stage", () => {
  it.each(EXPECTED_S06_STAGES)(
    "$stage sends as $senderAddress from the identity $sesIdentity",
    ({ stage, sesIdentity, senderAddress }: ExpectedS06Stage) => {
      const config = stageNamed(stage);
      expect(config.sesIdentity).toBe(sesIdentity);
      expect(config.senderAddress).toBe(senderAddress);
    },
  );

  // Dev's isn't pinned: task 15.2 sets the address the user gives.
  it("prod's opsEmail is null until S11", () => {
    expect(stageNamed("prod").opsEmail).toBeNull();
  });
});

describe("S06 R10.10 the sender, identity and zone fit together", () => {
  it.each([
    ["alerts@mail.courtping.net", "mail.courtping.net", true],
    ["alerts@courtping.net", "mail.courtping.net", false],
    ["alerts@mail.dev.courtping.net", "mail.courtping.net", false],
    ["alerts@x.mail.courtping.net", "mail.courtping.net", false],
    ["mail.courtping.net", "mail.courtping.net", false],
    ["a@b@mail.courtping.net", "mail.courtping.net", false],
  ] as const)("isAddressInDomain(%s, %s) is %s", (address: string, identity: string, expected: boolean) => {
    expect(isAddressInDomain(address, identity)).toBe(expected);
  });

  it.each([
    ["mail.courtping.net", "courtping.net", true],
    ["mail.dev.courtping.net", "courtping.net", true],
    ["courtping.net", "courtping.net", false],
    ["mailcourtping.net", "courtping.net", false],
    ["mail.courtping.net.evil.example", "courtping.net", false],
    [".courtping.net", "courtping.net", false],
  ] as const)("isSubdomainOf(%s, %s) is %s", (name: string, zone: string, expected: boolean) => {
    expect(isSubdomainOf(name, zone)).toBe(expected);
  });

  it("identitiesDiffer rejects two stages with the same identity", () => {
    expect(identitiesDiffer([{ sesIdentity: "mail.courtping.net" }, { sesIdentity: "mail.courtping.net" }])).toBe(
      false,
    );
    expect(identitiesDiffer([{ sesIdentity: "mail.courtping.net" }, { sesIdentity: "mail.dev.courtping.net" }])).toBe(
      true,
    );
  });

  it.each(EXPECTED_S06_STAGES.map((e: ExpectedS06Stage) => e.stage))(
    "%s's senderAddress is an address in its sesIdentity domain",
    (name: StageName) => {
      const config = stageNamed(name);
      expect(isAddressInDomain(config.senderAddress, config.sesIdentity)).toBe(true);
    },
  );

  it.each(EXPECTED_S06_STAGES.map((e: ExpectedS06Stage) => e.stage))(
    "%s's sesIdentity is a subdomain of the HOSTED_ZONE zone name",
    (name: StageName) => {
      expect(isSubdomainOf(stageNamed(name).sesIdentity, HOSTED_ZONE.zoneName)).toBe(true);
    },
  );

  it("the stages' sesIdentity values differ", () => {
    expect(identitiesDiffer(stages)).toBe(true);
  });
});

describe("S06 R10.9 opsEmail is a real address on no reserved domain", () => {
  it.each(["", "ops", "ops@", "@courtping.net", "ops@courtping", "o ps@courtping.net", "a@@courtping.net"])(
    "rejects the malformed value %j",
    (value: string) => {
      expect(isAcceptableOpsEmail(value)).toBe(false);
    },
  );

  it.each([
    "ops@example.com",
    "ops@example.net",
    "ops@example.org",
    "ops@sub.example.org",
    "a@b.example",
    "a@b.invalid",
    "a@b.test",
    "a@b.localhost",
    "a@localhost",
    "a@B.TEST",
  ])("rejects the reserved-domain value %s", (value: string) => {
    expect(isAcceptableOpsEmail(value)).toBe(false);
  });

  it.each(["jane.doe@outlook.com", "ops+tennis@mail.co.uk"])("accepts %s", (value: string) => {
    expect(isAcceptableOpsEmail(value)).toBe(true);
  });

  // Only the config.ts stages: R10.9 is about the Stage_Config, and the variant stages in app.test.ts use `.test`
  // addresses on purpose, so a synthesised test template can never subscribe a real mailbox.
  it.each(stages.map((s: StageConfig) => [s.stage, s] as const))(
    "%s's opsEmail is null or passes the validator",
    (_name: StageName, config: StageConfig) => {
      const value: unknown = config.opsEmail;
      expect(value === null || (typeof value === "string" && isAcceptableOpsEmail(value))).toBe(true);
    },
  );
});

// D41: SES checks ses:SendEmail against a sandbox recipient's identity, so dev names its verified recipients and the
// Notifier's grant covers them. Prod's list is empty: S11 sends prod only after production access.
describe("S06 R10.14 sandboxRecipients per stage", () => {
  it("prod's sandboxRecipients is empty", () => {
    expect(stageNamed("prod").sandboxRecipients).toEqual([]);
  });

  it("every dev sandbox recipient passes the R10.9 validator", () => {
    const recipients: readonly unknown[] = stageNamed("dev").sandboxRecipients;
    for (const r of recipients) {
      expect(typeof r === "string" && isAcceptableOpsEmail(r)).toBe(true);
    }
  });
});

// D30: added at the dev deploy task, so `npm run verify` (which R17.3 runs just before the deploy) can't pass while
// dev's address is unset. It isn't pinned to a value, so changing the address needs no test edit; prod has no such
// guard because its value is S11's.
describe("S06 R17.13 dev has an ops address before its deploy", () => {
  it("dev's opsEmail is set and passes the R10.9 validator", () => {
    const value: unknown = stageNamed("dev").opsEmail;
    expect(typeof value).toBe("string");
    expect(isAcceptableOpsEmail(value as string)).toBe(true);
  });
});

// R10.8 and R15.3: the domain lives in config.ts only, so moving it is a config change, and the legacy identity
// appears nowhere S06 builds. The scan reads raw text, comments included, because a comment naming the domain is
// also a place to forget when it moves.
const INFRA_ROOT: string = path.resolve(__dirname, "..");
const REPO_ROOT: string = path.resolve(INFRA_ROOT, "..");
const CONFIG_FILE: string = path.join(INFRA_ROOT, "lib", "config.ts");
const LEGACY_IDENTITY = "winseyjro.uk";

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile())
    .map((d) => path.join(d.parentPath, d.name))
    .sort();
}

/** Every `file: needle` pair where the file's text contains the needle. */
function domainMentions(files: readonly string[], needles: readonly string[]): string[] {
  return files.flatMap((f: string) => {
    const text = readFileSync(f, "utf8");
    return needles.filter((n: string) => text.includes(n)).map((n: string) => `${path.relative(REPO_ROOT, f)}: ${n}`);
  });
}

describe("S06 R10.8 / R15.3 the sending domain appears only in config.ts", () => {
  const scanned: string[] = [
    ...filesUnder(path.join(INFRA_ROOT, "lib")).filter((f: string) => f !== CONFIG_FILE),
    ...filesUnder(path.join(REPO_ROOT, "backend", "src")),
  ];

  it("scans the constructs, the stacks and the backend's config and entrypoints", () => {
    const relative = scanned.map((f: string) => path.relative(REPO_ROOT, f));
    expect(relative).toEqual(
      expect.arrayContaining([
        "infrastructure/lib/app.ts",
        "infrastructure/lib/constructs/NotificationEngine.ts",
        "infrastructure/lib/stacks/StatefulStack.ts",
        "backend/src/config/env.ts",
        "backend/src/entrypoints/engine/stream-handler.ts",
      ]),
    );
    expect(relative).not.toContain("infrastructure/lib/config.ts");
  });

  it("finds a mention when a file holds one", () => {
    expect(domainMentions([CONFIG_FILE], [HOSTED_ZONE.zoneName])).toEqual([
      `infrastructure/lib/config.ts: ${HOSTED_ZONE.zoneName}`,
    ]);
  });

  it("no scanned file contains a stage's sesIdentity, the zone name or winseyjro.uk", () => {
    const identities: unknown[] = stages.map((s: StageConfig) => s.sesIdentity as unknown);
    expect(identities.every((v: unknown) => typeof v === "string" && v.length > 0)).toBe(true);
    const needles: string[] = [...(identities as string[]), HOSTED_ZONE.zoneName, LEGACY_IDENTITY];
    expect(domainMentions(scanned, needles)).toEqual([]);
  });
});
