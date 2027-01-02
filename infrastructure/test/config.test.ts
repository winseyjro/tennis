// Stage configuration checks for Requirement 7.1 and 7.2 (design D11, Data Models "Stage configuration values").
// R7.3 (only bin/app.ts imports config, no process.env under lib/) is a source scan in app.test.ts (task 7.1).
// Blocks prefixed S06 use 06-matching-and-notification's requirement numbers (R10.5, R10.8–R10.11, R15.3;
// S06 design D5, D6, D38, D40, "Stage configuration values"). S06 R10.14's sandboxRecipients case is now S13 R9.5
// (S13 D17).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  ACCOUNT_ID,
  BUDGET_ALERT_EMAIL,
  FORWARDING_ADDRESS,
  HOSTED_ZONE,
  REGION,
  stages,
  type StageConfig,
  type StageName,
  SUPPORT_ADDRESS,
  SUPPORT_FORWARD_TO,
} from "../lib/config";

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

// S09 D14 added each stage's site origin (09-web-hosting design "Existing tests that change", R12.1).
const EXPECTED_S07_STAGES: readonly ExpectedS07Stage[] = [
  { stage: "prod", siteOrigins: ["https://courtping.net"], adminPasswordAuth: false },
  { stage: "dev", siteOrigins: ["http://localhost:5173", "https://dev.courtping.net"], adminPasswordAuth: true },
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

// S13 D17 amends S06 R10.14, which kept dev's verified recipient here until S11. In the SES sandbox, SES checks
// ses:SendEmail against the recipient's identity too (S06 D41), so dev's Notifier grant named it. AWS granted
// production access on 2026-12-30 (S13 task 13), so SES no longer checks the recipient and both lists are empty.
// Dev still emails only its allow-list (S13 R6, D14). The grant itself is checked in app.test.ts.
describe("S13 R9.5 sandboxRecipients is empty in every stage", () => {
  it.each(EXPECTED_STAGES.map((e: ExpectedStage) => e.stage))("%s's sandboxRecipients is []", (name: StageName) => {
    expect(stageNamed(name).sandboxRecipients).toEqual([]);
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

// S12 R5.2 fixes ClubSpark's User-Agent as this literal, so Clubspark can see who is calling (S12 D11). Only this
// exact string is removed before the scan; any other mention of the domain in that file still fails.
const ALLOWED_MENTIONS: Readonly<Record<string, readonly string[]>> = {
  "backend/src/adapters/booking-providers/clubspark/ClubSparkApiClient.ts": ["CourtPing/1.0 (+https://courtping.net)"],
};

/** Every `file: needle` pair where the file's text, less its ALLOWED_MENTIONS, contains the needle. */
function domainMentions(files: readonly string[], needles: readonly string[]): string[] {
  return files.flatMap((f: string) => {
    const allowed: readonly string[] = ALLOWED_MENTIONS[path.relative(REPO_ROOT, f)] ?? [];
    const text = allowed.reduce((t: string, a: string) => t.split(a).join(""), readFileSync(f, "utf8"));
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

// ---------------------------------------------------------------------------------------------------------------
// S09 (09-web-hosting): the site names and the site origins (design "`StageConfig`", D14, Q1, Q2). As in S06, each
// rule is a small function shown failing on a value that breaks it, then applied to the real stages. The examples
// use a `.test` zone so each rule is checked apart from the project domain.
// ---------------------------------------------------------------------------------------------------------------

/** True when `name` is the zone apex or a proper subdomain of it (R1.2). */
function isInZone(name: string, zone: string): boolean {
  return name === zone || isSubdomainOf(name, zone);
}

/**
 * True when `name` is where S06's SendingDomain writes, or would write, mail records: a stage's sesIdentity, a name
 * under one, or `mail.<zone>` (R1.3). A site there would collide with the DKIM, MAIL FROM or DMARC records.
 */
function isMailName(name: string, zone: string, identities: readonly string[]): boolean {
  return (
    name === `mail.${zone}` || identities.some((identity: string) => name === identity || isSubdomainOf(name, identity))
  );
}

/** True when no two stages share a site name, so each stage's distribution and certificate stay its own (R1.4). */
function siteDomainsDiffer(list: ReadonlyArray<{ readonly siteDomain: string }>): boolean {
  return new Set(list.map((s) => s.siteDomain)).size === list.length;
}

/**
 * True when `value` is a browser origin: a scheme, a host and an optional port, with no path, trailing slash, query,
 * fragment or user info (R1.5). HTTP API CORS compares origins as exact strings, so `https://a.test/` matches nothing.
 */
function isOrigin(value: string): boolean {
  const label = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?";
  return new RegExp(`^[a-z][a-z0-9+.-]*://${label}(?:\\.${label})*(?::[0-9]{1,5})?$`).test(value);
}

/** The number of times `value` appears in `list`. */
function occurrences(list: readonly string[], value: string): number {
  return list.filter((v: string) => v === value).length;
}

/** False when the www redirect is asked for on a name that isn't the zone apex: `www.dev.<zone>` is pointless (R1.6). */
function wwwRedirectFits(siteDomain: string, siteWwwRedirect: boolean, zone: string): boolean {
  return !siteWwwRedirect || siteDomain === zone;
}

/** True when `origin` is a CloudFront default domain, which Q2 keeps out of the CORS list (R12.3). */
function isCloudFrontOrigin(origin: string): boolean {
  const host = origin.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[:/].*$/, "").toLowerCase();
  return host === "cloudfront.net" || host.endsWith(".cloudfront.net");
}

/** The site names of the real stages, checked to be strings first so an unset field fails rather than passing. */
function siteDomainOf(config: StageConfig): string {
  const value: unknown = config.siteDomain;
  expect(typeof value).toBe("string");
  return value as string;
}

interface ExpectedS09Stage {
  readonly stage: StageName;
  readonly siteDomain: string;
  readonly siteWwwRedirect: boolean;
  readonly siteOrigins: readonly string[];
}

const EXPECTED_S09_STAGES: readonly ExpectedS09Stage[] = [
  { stage: "prod", siteDomain: "courtping.net", siteWwwRedirect: true, siteOrigins: ["https://courtping.net"] },
  {
    stage: "dev",
    siteDomain: "dev.courtping.net",
    siteWwwRedirect: false,
    siteOrigins: ["http://localhost:5173", "https://dev.courtping.net"],
  },
];

const S09_STAGE_NAMES: readonly StageName[] = EXPECTED_S09_STAGES.map((e: ExpectedS09Stage) => e.stage);

describe("S09 R1.1 siteDomain, siteWwwRedirect and siteOrigins per stage", () => {
  it.each(EXPECTED_S09_STAGES)(
    "$stage serves $siteDomain with siteWwwRedirect $siteWwwRedirect and siteOrigins $siteOrigins",
    ({ stage, siteDomain, siteWwwRedirect, siteOrigins }: ExpectedS09Stage) => {
      const config = stageNamed(stage);
      expect(config.siteDomain).toBe(siteDomain);
      expect(config.siteWwwRedirect).toBe(siteWwwRedirect);
      expect(config.siteOrigins).toEqual(siteOrigins);
    },
  );
});

describe("S09 R1.2 siteDomain is the zone or a subdomain of it", () => {
  it.each([
    ["zone.test", "zone.test", true],
    ["dev.zone.test", "zone.test", true],
    ["a.b.zone.test", "zone.test", true],
    ["zone.example", "zone.test", false],
    ["devzone.test", "zone.test", false],
    ["zone.test.evil.example", "zone.test", false],
    [".zone.test", "zone.test", false],
  ] as const)("isInZone(%s, %s) is %s", (name: string, zone: string, expected: boolean) => {
    expect(isInZone(name, zone)).toBe(expected);
  });

  it.each(S09_STAGE_NAMES)("%s's siteDomain is in its hostedZone", (name: StageName) => {
    const config = stageNamed(name);
    expect(isInZone(siteDomainOf(config), config.hostedZone.zoneName)).toBe(true);
  });
});

describe("S09 R1.3 siteDomain is no mail name", () => {
  const identities: readonly string[] = ["mail.zone.test", "mail.dev.zone.test"];

  it.each([
    ["mail.zone.test", true],
    ["mail.dev.zone.test", true],
    ["bounce.mail.dev.zone.test", true],
    ["_dmarc.mail.zone.test", true],
    ["zone.test", false],
    ["dev.zone.test", false],
    ["mailzone.test", false],
  ] as const)("isMailName(%s) with the zone and both identities is %s", (name: string, expected: boolean) => {
    expect(isMailName(name, "zone.test", identities)).toBe(expected);
  });

  it("isMailName rejects mail.<zone> even when no stage's identity is there", () => {
    expect(isMailName("mail.zone.test", "zone.test", ["mail.dev.zone.test"])).toBe(true);
  });

  it.each(S09_STAGE_NAMES)("%s's siteDomain is no stage's sesIdentity, mail.<zone> or name under one", (name: StageName) => {
    const config = stageNamed(name);
    const allIdentities: string[] = stages.map((s: StageConfig) => s.sesIdentity);
    expect(isMailName(siteDomainOf(config), config.hostedZone.zoneName, allIdentities)).toBe(false);
  });
});

describe("S09 R1.4 the stages' siteDomain values differ", () => {
  it("siteDomainsDiffer rejects two stages with the same site", () => {
    expect(siteDomainsDiffer([{ siteDomain: "zone.test" }, { siteDomain: "zone.test" }])).toBe(false);
    expect(siteDomainsDiffer([{ siteDomain: "zone.test" }, { siteDomain: "dev.zone.test" }])).toBe(true);
  });

  it("the real stages' siteDomain values differ", () => {
    for (const s of stages) siteDomainOf(s);
    expect(siteDomainsDiffer(stages)).toBe(true);
  });
});

describe("S09 R1.5 siteOrigins holds the site origin once and only origins", () => {
  it.each(["https://a.test", "http://localhost:5173", "https://dev.a.test:8443"])("isOrigin accepts %s", (v: string) => {
    expect(isOrigin(v)).toBe(true);
  });

  it.each([
    "https://a.test/",
    "https://a.test/x",
    "https://a.test?x=1",
    "https://a.test#x",
    "https://user@a.test",
    "https://a.test:",
    "https://",
    "a.test",
    "*",
    "",
  ])("isOrigin rejects %j", (v: string) => {
    expect(isOrigin(v)).toBe(false);
  });

  it("occurrences counts an origin missing, once and twice", () => {
    expect(occurrences([], "https://a.test")).toBe(0);
    expect(occurrences(["http://localhost:5173", "https://a.test"], "https://a.test")).toBe(1);
    expect(occurrences(["https://a.test", "https://a.test"], "https://a.test")).toBe(2);
  });

  it.each(S09_STAGE_NAMES)("%s's siteOrigins holds https://<siteDomain> exactly once", (name: StageName) => {
    const config = stageNamed(name);
    expect(occurrences(config.siteOrigins, `https://${siteDomainOf(config)}`)).toBe(1);
  });

  it.each(S09_STAGE_NAMES)("every entry of %s's siteOrigins is an origin", (name: StageName) => {
    const config = stageNamed(name);
    expect(config.siteOrigins.filter((o: string) => !isOrigin(o))).toEqual([]);
  });
});

describe("S09 R1.6 siteWwwRedirect only on the zone apex", () => {
  it.each([
    ["zone.test", true, true],
    ["zone.test", false, true],
    ["dev.zone.test", false, true],
    ["dev.zone.test", true, false],
  ] as const)(
    "wwwRedirectFits(%s, %s) in zone.test is %s",
    (siteDomain: string, siteWwwRedirect: boolean, expected: boolean) => {
      expect(wwwRedirectFits(siteDomain, siteWwwRedirect, "zone.test")).toBe(expected);
    },
  );

  it.each(S09_STAGE_NAMES)("%s's siteWwwRedirect is a boolean and fits its siteDomain", (name: StageName) => {
    const config = stageNamed(name);
    const redirect: unknown = config.siteWwwRedirect;
    expect(typeof redirect).toBe("boolean");
    expect(wwwRedirectFits(siteDomainOf(config), redirect as boolean, config.hostedZone.zoneName)).toBe(true);
  });
});

describe("S09 R1.8 hostedZone stays HOSTED_ZONE", () => {
  it.each(S09_STAGE_NAMES)("%s's hostedZone is HOSTED_ZONE", (name: StageName) => {
    expect(stageNamed(name).hostedZone).toEqual(HOSTED_ZONE);
  });
});

describe("S09 R12.3 no CloudFront default domain in siteOrigins", () => {
  it.each([
    ["https://d111111abcdef8.cloudfront.net", true],
    ["https://D111111ABCDEF8.CloudFront.net", true],
    ["https://d111111abcdef8.cloudfront.net:443", true],
    ["https://cloudfront.net.zone.test", false],
    ["https://notcloudfront.net", false],
    ["https://zone.test", false],
  ] as const)("isCloudFrontOrigin(%s) is %s", (origin: string, expected: boolean) => {
    expect(isCloudFrontOrigin(origin)).toBe(expected);
  });

  it.each(S09_STAGE_NAMES)("%s's siteOrigins holds no *.cloudfront.net origin", (name: StageName) => {
    expect(stageNamed(name).siteOrigins.filter(isCloudFrontOrigin)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// S13 (13-auth-email-from-domain): the user pool's From address, the Notifier's allow-list and the budget address
// (design "StageConfig", D2, D8, D14, Q7). As in S06 and S09, each rule is a small function shown failing on a value
// that breaks it, then applied to the real stages.
// ---------------------------------------------------------------------------------------------------------------

/** R3.4: a non-empty list of lower-case email addresses with no repeats. */
function isAcceptableAllowList(list: readonly string[]): boolean {
  return (
    list.length > 0 &&
    new Set(list).size === list.length &&
    list.every((entry: string) => entry === entry.toLowerCase() && /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(entry))
  );
}

interface ExpectedS13Stage {
  readonly stage: StageName;
  readonly authSenderAddress: string | null;
  readonly allowedRecipients: readonly string[] | null;
}

const EXPECTED_S13_STAGES: readonly ExpectedS13Stage[] = [
  { stage: "prod", authSenderAddress: "no-reply@mail.courtping.net", allowedRecipients: null },
  {
    stage: "dev",
    authSenderAddress: "no-reply@mail.dev.courtping.net",
    allowedRecipients: ["winseyjro@googlemail.com"],
  },
];

describe("S13 R3.1 / R3.2 / R3.5 authSenderAddress and allowedRecipients per stage", () => {
  it.each(EXPECTED_S13_STAGES)(
    "$stage has authSenderAddress $authSenderAddress and allowedRecipients $allowedRecipients",
    ({ stage, authSenderAddress, allowedRecipients }: ExpectedS13Stage) => {
      const config = stageNamed(stage);
      expect(config.authSenderAddress).toBe(authSenderAddress);
      expect(config.allowedRecipients).toEqual(allowedRecipients);
    },
  );

  it("R3.5 prod's allowedRecipients is null", () => {
    expect(stageNamed("prod").allowedRecipients).toBeNull();
  });
});

describe("S13 R3.3 authSenderAddress is in the stage's sesIdentity and isn't its senderAddress", () => {
  it.each(stages.map((s: StageConfig) => [s.stage, s] as const))(
    "%s's authSenderAddress is null or an address in its sesIdentity domain, apart from senderAddress",
    (_name: StageName, config: StageConfig) => {
      const value: unknown = config.authSenderAddress;
      if (value === null) return;
      expect(typeof value).toBe("string");
      expect(isAddressInDomain(value as string, config.sesIdentity)).toBe(true);
      expect(value).not.toBe(config.senderAddress);
    },
  );
});

describe("S13 R3.4 allowedRecipients is null or a non-empty, lower-case list of addresses with no repeats", () => {
  it.each([
    [[], false],
    [["Jane@outlook.com"], false],
    [["jane@outlook.com", "jane@outlook.com"], false],
    [["jane"], false],
    [["jane@outlook.com,bob@outlook.com"], false],
    [[""], false],
    [["jane@outlook.com"], true],
    [["jane@outlook.com", "bob+x@mail.co.uk"], true],
  ] as const)("isAcceptableAllowList(%j) is %s", (list: readonly string[], expected: boolean) => {
    expect(isAcceptableAllowList(list)).toBe(expected);
  });

  it.each(stages.map((s: StageConfig) => [s.stage, s] as const))(
    "%s's allowedRecipients is null or passes the rule",
    (_name: StageName, config: StageConfig) => {
      const value: unknown = config.allowedRecipients;
      expect(value === null || (Array.isArray(value) && isAcceptableAllowList(value as string[]))).toBe(true);
    },
  );
});

describe("S13 R3.6 BUDGET_ALERT_EMAIL", () => {
  // Where it goes (bin/app.ts → buildApp → TennisAccount's budget) is checked in app.test.ts.
  it("is winseyjro@googlemail.com", () => {
    expect(BUDGET_ALERT_EMAIL).toBe("winseyjro@googlemail.com");
  });
});

// S16 R8.1: the support inbox's addresses live in config.ts, on the hosted zone's apex, and mail is forwarded to the
// same personal address the budget uses (S16 Q2).
describe("S16 R8.1 support inbox addresses", () => {
  it("SUPPORT_ADDRESS is help@courtping.net, on HOSTED_ZONE", () => {
    expect(SUPPORT_ADDRESS).toBe("help@courtping.net");
    expect(isAddressInDomain(SUPPORT_ADDRESS, HOSTED_ZONE.zoneName)).toBe(true);
  });

  it("FORWARDING_ADDRESS is forwarding@courtping.net, on HOSTED_ZONE", () => {
    expect(FORWARDING_ADDRESS).toBe("forwarding@courtping.net");
    expect(isAddressInDomain(FORWARDING_ADDRESS, HOSTED_ZONE.zoneName)).toBe(true);
  });

  it("SUPPORT_FORWARD_TO equals BUDGET_ALERT_EMAIL", () => {
    expect(SUPPORT_FORWARD_TO).toBe(BUDGET_ALERT_EMAIL);
  });
});
