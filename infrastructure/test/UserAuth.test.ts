// Tests for the UserAuth construct: S07 Requirements 1.1–1.17 and 2.1–2.9 (design "UserAuth (StatefulStack)",
// "Settings fixed at creation", D1, D2, D5, D6, D26; INFRASTRUCTURE.md §6.2, §8). Blocks prefixed S13 use
// 13-auth-email-from-domain's requirement numbers (R1.1–R1.7, R2.1–R2.4; S13 design "UserAuth", D1–D8), and replace
// S07's R1.13 case, which pinned the Cognito default sender.
//
// The construct is built alone in a bare stack, so every resource in the template belongs to it. Four stage configs
// are used: `retainData` and `adminPasswordAuth` are each set both ways for each stage name, so a construct that keys
// off `stage` instead of the flag it should read fails. The logical-ID locks in both Stateful stacks are in
// app.test.ts.
//
// Expected values are written from the requirements and the design's tables, not read from the implementation. Where
// CloudFormation has a default that means the same as the required value (an absent `AllowAdminCreateUserOnly` is
// false, an absent deletion protection is INACTIVE), either spelling passes.
import { type App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import type { StageConfig } from "../lib/config";
import { UserAuth } from "../lib/constructs/UserAuth";
import { type Acknowledgement, acknowledgements, newCliLikeApp } from "./helpers/cdkApp";

const ENV = { account: "111111111111", region: "eu-west-2" } as const;
const STACK_ID = "UserAuthTest";

const USER_POOL = "AWS::Cognito::UserPool";
const USER_POOL_CLIENT = "AWS::Cognito::UserPoolClient";

/**
 * The pool's and client's logical IDs (R1.17), captured at the first synthesis in task 11.2 (aws-cdk-lib 2.279.0)
 * from the construct paths `UserAuth/UserPool` and `UserAuth/SpaClient`. The stack name isn't part of a logical ID,
 * so the bare stack and both Stateful stacks share them. A changed ID means
 * CloudFormation replaces the pool (every account lost) or the client (new client ID); never update these to make a
 * test pass. app.test.ts pins the same values.
 */
const USER_POOL_LOGICAL_ID: string = "UserAuthUserPool8E40F092";
const SPA_CLIENT_LOGICAL_ID: string = "UserAuthSpaClient6594F4F7";

interface ConfigCase {
  readonly name: string;
  readonly config: StageConfig;
}

// Expected values below come from `retainData` and `adminPasswordAuth` only; the stage names are deliberately mixed.
// S06 added hostedZone, sesIdentity, senderAddress and opsEmail; UserAuth reads none (mechanical, S06 R15.10, D40).
const S06 = {
  hostedZone: { hostedZoneId: "Z0AUTHTEST", zoneName: "auth-test.test" },
  sesIdentity: "mail.auth-test.test",
  senderAddress: "notify@mail.auth-test.test",
  opsEmail: null,
  sandboxRecipients: [],
  // S09 added siteDomain and siteWwwRedirect; UserAuth reads neither (mechanical, S09 R15.6).
  siteDomain: "site.auth-test.test",
  siteWwwRedirect: false,
  // S13 added authSenderAddress (read here) and allowedRecipients (not read). The four configs send through SES;
  // the S13 R1.3 block below covers null.
  authSenderAddress: "no-reply@mail.auth-test.test",
  allowedRecipients: null,
} as const;
const CONFIGS: readonly ConfigCase[] = [
  {
    name: "prod, retainData true, adminPasswordAuth false",
    config: {
      stage: "prod",
      env: ENV,
      alarms: true,
      retainData: true,
      siteOrigins: [],
      adminPasswordAuth: false,
      ...S06,
    },
  },
  {
    name: "dev, retainData false, adminPasswordAuth true",
    config: {
      stage: "dev",
      env: ENV,
      alarms: false,
      retainData: false,
      siteOrigins: ["http://localhost:5173"],
      adminPasswordAuth: true,
      ...S06,
    },
  },
  {
    name: "prod, retainData false, adminPasswordAuth true",
    config: {
      stage: "prod",
      env: ENV,
      alarms: true,
      retainData: false,
      siteOrigins: [],
      adminPasswordAuth: true,
      ...S06,
    },
  },
  {
    name: "dev, retainData true, adminPasswordAuth false",
    config: {
      stage: "dev",
      env: ENV,
      alarms: false,
      retainData: true,
      siteOrigins: ["http://localhost:5173"],
      adminPasswordAuth: false,
      ...S06,
    },
  },
];

type Json = Record<string, unknown>;

interface CfnResource {
  readonly Type: string;
  readonly Properties: Json;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
}

interface SchemaEntry {
  readonly Name: string;
  readonly Required?: boolean;
  readonly Mutable?: boolean;
  readonly AttributeDataType?: string;
}

interface ConstructBuild {
  readonly stack: Stack;
  readonly userAuth: UserAuth;
  readonly template: Template;
  readonly resources: Readonly<Record<string, CfnResource>>;
}

function buildConstruct(config: StageConfig): ConstructBuild {
  const app: App = newCliLikeApp();
  const stack = new Stack(app, STACK_ID, { env: ENV });
  const userAuth = new UserAuth(stack, "UserAuth", { config });
  const template = Template.fromStack(stack);
  const resources = (template.toJSON() as { Resources: Record<string, CfnResource> }).Resources;
  return { stack, userAuth, template, resources };
}

/** The one resource of `type`, with its logical ID; anything other than exactly one is a failure. */
function only(build: ConstructBuild, type: string): [string, CfnResource] {
  const found = Object.entries(build.resources).filter(([, r]: [string, CfnResource]) => r.Type === type);
  if (found.length !== 1) throw new Error(`expected one ${type}, found ${found.length}`);
  return found[0] as [string, CfnResource];
}

/** A token validity in minutes. CloudFormation's units default to hours for ID and access tokens, days for refresh. */
function validityMinutes(client: Json, token: "IdToken" | "AccessToken" | "RefreshToken"): number {
  const value = client[`${token}Validity`];
  if (typeof value !== "number") throw new Error(`${token}Validity is not a number: ${String(value)}`);
  const units = (client["TokenValidityUnits"] ?? {}) as Readonly<Record<string, string>>;
  const unit: string = units[token] ?? (token === "RefreshToken" ? "days" : "hours");
  const perUnit: Readonly<Record<string, number>> = { seconds: 1 / 60, minutes: 1, hours: 60, days: 24 * 60 };
  const factor = perUnit[unit];
  if (factor === undefined) throw new Error(`unknown token validity unit ${unit}`);
  return value * factor;
}

/** Construct path without CDK's trailing `/Resource`, so an acknowledgement on an L2 or its L1 compares equal. */
function withoutResource(p: string): string {
  return p.replace(/\/Resource$/, "");
}

function sorted(values: unknown): string[] {
  expect(Array.isArray(values)).toBe(true);
  return [...(values as string[])].sort();
}

/** S13 R2.2 and R2.3, written from the requirements rather than read from UserAuth.ts. */
const EXPECTED_SUBJECT = "Your CourtPing verification code";
const EXPECTED_BODY =
  "Your CourtPing verification code is {####}. Enter it in CourtPing to continue. If you didn't ask for this code, " +
  "you can ignore this email.";

/**
 * An ARN as a plain string. CDK's formatArn writes `{ "Fn::Join": ["", ["arn:", { Ref: "AWS::Partition" }, ...]] }`,
 * and the stack's partition is `aws` in every region this app uses.
 */
function arnString(value: unknown): string {
  if (typeof value === "string") return value;
  const join = (value as { "Fn::Join"?: [string, unknown[]] } | undefined)?.["Fn::Join"];
  if (join === undefined) throw new Error(`not an ARN: ${JSON.stringify(value)}`);
  const [separator, parts] = join;
  return parts
    .map((part: unknown) => {
      if (typeof part === "string") return part;
      if (JSON.stringify(part) === JSON.stringify({ Ref: "AWS::Partition" })) return "aws";
      throw new Error(`unexpected ARN part ${JSON.stringify(part)}`);
    })
    .join(separator);
}

describe.each(CONFIGS)("UserAuth ($name)", ({ config }: ConfigCase) => {
  let build: ConstructBuild;
  let poolId: string;
  let pool: Json;
  let poolResource: CfnResource;
  let clientId: string;
  let client: Json;

  beforeAll(() => {
    build = buildConstruct(config);
    [poolId, poolResource] = only(build, USER_POOL);
    pool = poolResource.Properties;
    let clientResource: CfnResource;
    [clientId, clientResource] = only(build, USER_POOL_CLIENT);
    client = clientResource.Properties;
  });

  function schemaEntry(name: string): SchemaEntry | undefined {
    return (pool["Schema"] as SchemaEntry[] | undefined)?.find((e: SchemaEntry) => e.Name === name);
  }

  describe("R1.1 / R2.1 / R1.17 resources, construct IDs and logical IDs", () => {
    it("R1.1 creates exactly one user pool, at UserAuth/UserPool, with no UserPoolName", () => {
      expect(build.userAuth.userPool.node.path).toBe(`${STACK_ID}/UserAuth/UserPool`);
      expect(pool["UserPoolName"]).toBeUndefined();
    });

    it("R2.1 creates exactly one app client, at UserAuth/SpaClient (a sibling of the pool, D6), for this pool", () => {
      expect(build.userAuth.spaClient.node.path).toBe(`${STACK_ID}/UserAuth/SpaClient`);
      expect(client["UserPoolId"]).toEqual({ Ref: poolId });
    });

    it("R1.17 the pool and the client have the locked logical IDs", () => {
      expect(poolId).toEqual(USER_POOL_LOGICAL_ID);
      expect(clientId).toEqual(SPA_CLIENT_LOGICAL_ID);
    });

    it("exposes userPool and spaClient as the synthesised pool and client", () => {
      expect(build.stack.resolve(build.userAuth.userPool.userPoolId)).toEqual({ Ref: poolId });
      expect(build.stack.resolve(build.userAuth.spaClient.userPoolClientId)).toEqual({ Ref: clientId });
    });
  });

  // One case per row of the design's "Settings fixed at creation" table: none of these can change once deployed.
  describe("settings fixed at creation", () => {
    it("R1.2 sign-in identifier: UsernameAttributes exactly [email], no AliasAttributes", () => {
      expect(pool["UsernameAttributes"]).toEqual(["email"]);
      expect(pool["AliasAttributes"]).toBeUndefined();
    });

    it("R1.3 case sensitivity: UsernameConfiguration.CaseSensitive false", () => {
      expect(pool["UsernameConfiguration"]).toEqual({ CaseSensitive: false });
    });

    it("R1.4 required attributes: email only", () => {
      const required = ((pool["Schema"] ?? []) as SchemaEntry[])
        .filter((e: SchemaEntry) => e.Required === true)
        .map((e: SchemaEntry) => e.Name);
      expect(required).toEqual(["email"]);
    });

    it("R1.4 email: required and mutable", () => {
      expect(schemaEntry("email")).toEqual({ Name: "email", Required: true, Mutable: true });
    });

    it("R1.4 name: optional and mutable (Q1, D1)", () => {
      const name = schemaEntry("name");
      expect(name).toBeDefined();
      expect(name?.Required ?? false).toBe(false);
      expect(name?.Mutable ?? true).toBe(true);
    });

    it("R1.5 custom attributes: none, and no schema entry beyond email and name", () => {
      const names = ((pool["Schema"] ?? []) as SchemaEntry[]).map((e: SchemaEntry) => e.Name);
      expect(names.filter((n: string) => n.startsWith("custom:"))).toEqual([]);
      expect([...names].sort()).toEqual(["email", "name"]);
    });

    it("R1.12 SMS: no SmsConfiguration, no SMS role and no SMS second factor", () => {
      expect(pool["SmsConfiguration"]).toBeUndefined();
      expect(build.template.findResources("AWS::IAM::Role")).toEqual({});
      expect(pool["EnabledMfas"] ?? []).not.toContain("SMS_MFA");
    });

    it("R2.1 client secret: none (GenerateSecret false)", () => {
      expect(client["GenerateSecret"]).toBe(false);
    });
  });

  // R1.13 (the Cognito default sender) moved to the S13 blocks below.
  describe("R1.6–R1.11 pool settings", () => {
    it("R1.6 uses the Essentials feature plan", () => {
      expect(pool["UserPoolTier"]).toBe("ESSENTIALS");
    });

    it("R1.7 allows self sign-up", () => {
      expect((pool["AdminCreateUserConfig"] as Json | undefined)?.["AllowAdminCreateUserOnly"] ?? false).toBe(false);
    });

    it("R1.7 verifies email addresses automatically", () => {
      expect(pool["AutoVerifiedAttributes"]).toEqual(["email"]);
    });

    it("R1.8 keeps the previous email address until the new one is verified", () => {
      expect(pool["UserAttributeUpdateSettings"]).toEqual({ AttributesRequireVerificationBeforeUpdate: ["email"] });
    });

    it("R1.9 requires 12+ characters with a lowercase letter, an uppercase letter, a digit and a symbol", () => {
      expect((pool["Policies"] as Json | undefined)?.["PasswordPolicy"]).toMatchObject({
        MinimumLength: 12,
        RequireLowercase: true,
        RequireUppercase: true,
        RequireNumbers: true,
        RequireSymbols: true,
      });
    });

    it("R1.10 offers account recovery by verified email only", () => {
      expect(pool["AccountRecoverySetting"]).toEqual({
        RecoveryMechanisms: [{ Name: "verified_email", Priority: 1 }],
      });
    });

    it("R1.11 makes MFA optional, with TOTP (SOFTWARE_TOKEN_MFA) as the only second factor", () => {
      expect(pool["MfaConfiguration"]).toBe("OPTIONAL");
      expect(pool["EnabledMfas"]).toEqual(["SOFTWARE_TOKEN_MFA"]);
    });

  });

  describe("S13 R1.1 / R1.2 the pool sends from the stage's SES identity", () => {
    it("R1.1 EmailConfiguration is DEVELOPER, From `CourtPing <authSenderAddress>`, SourceArn the sesIdentity", () => {
      const email = pool["EmailConfiguration"] as Json;
      expect(email["EmailSendingAccount"]).toBe("DEVELOPER");
      expect(email["From"]).toBe(`CourtPing <${config.authSenderAddress ?? ""}>`);
      expect(arnString(email["SourceArn"])).toBe(
        `arn:aws:ses:${ENV.region}:${ENV.account}:identity/${config.sesIdentity}`,
      );
    });

    it("R1.2 EmailConfiguration has no ReplyToEmailAddress and no ConfigurationSet", () => {
      const email = pool["EmailConfiguration"] as Json;
      expect(Object.keys(email).sort()).toEqual(["EmailSendingAccount", "From", "SourceArn"]);
    });
  });

  describe("S13 R1.7 / R2.1–R2.4 second factors and the verification email", () => {
    it("R1.7 keeps TOTP as the only second factor and has no Lambda trigger", () => {
      expect(pool["EnabledMfas"]).toEqual(["SOFTWARE_TOKEN_MFA"]);
      expect(pool["LambdaConfig"]).toBeUndefined();
    });

    it("R2.1 sends verification messages as codes (CONFIRM_WITH_CODE)", () => {
      expect((pool["VerificationMessageTemplate"] as Json)["DefaultEmailOption"]).toBe("CONFIRM_WITH_CODE");
    });

    it("R2.2 the subject is `Your CourtPing verification code`", () => {
      expect((pool["VerificationMessageTemplate"] as Json)["EmailSubject"]).toBe(EXPECTED_SUBJECT);
      expect(pool["EmailVerificationSubject"]).toBe(EXPECTED_SUBJECT);
    });

    it("R2.3 the body is the CourtPing code text", () => {
      expect((pool["VerificationMessageTemplate"] as Json)["EmailMessage"]).toBe(EXPECTED_BODY);
      expect(pool["EmailVerificationMessage"]).toBe(EXPECTED_BODY);
    });

    it("R2.4 the body states no expiry time", () => {
      const body = String((pool["VerificationMessageTemplate"] as Json)["EmailMessage"]).toLowerCase();
      for (const word of ["hour", "minute", "day", "expire"]) expect(body).not.toContain(word);
    });
  });

  describe("R1.14 / R1.15 retention and deletion protection follow retainData", () => {
    const policy: string = config.retainData ? "Retain" : "Delete";

    it(`has DeletionPolicy and UpdateReplacePolicy ${policy}`, () => {
      expect(poolResource.DeletionPolicy).toBe(policy);
      expect(poolResource.UpdateReplacePolicy).toBe(policy);
    });

    it(`has deletion protection ${config.retainData ? "ACTIVE" : "INACTIVE"}`, () => {
      // Off may be written as INACTIVE or left out; both leave the pool deletable.
      expect(pool["DeletionProtection"] ?? "INACTIVE").toBe(config.retainData ? "ACTIVE" : "INACTIVE");
    });
  });

  describe("R1.16 nothing else", () => {
    it("the template holds exactly the pool and the client", () => {
      // newCliLikeApp turns version reporting on (S01 D19), so the bare stack also holds AWS::CDK::Metadata.
      const types = Object.values(build.resources)
        .map((r: CfnResource) => r.Type)
        .filter((t: string) => t !== "AWS::CDK::Metadata");
      expect(types.sort()).toEqual(
        [USER_POOL, USER_POOL_CLIENT].sort(),
      );
    });

    it.each([
      "AWS::Cognito::UserPoolDomain",
      "AWS::Cognito::UserPoolIdentityProvider",
      "AWS::Cognito::UserPoolResourceServer",
      "AWS::Cognito::UserPoolGroup",
      "AWS::Cognito::IdentityPool",
    ])("creates no %s", (type: string) => {
      expect(build.template.findResources(type)).toEqual({});
    });

    it("has no Lambda trigger (no LambdaConfig)", () => {
      expect(pool["LambdaConfig"]).toBeUndefined();
    });
  });

  describe("R2.2 / R2.3 auth flows follow adminPasswordAuth", () => {
    const expectedFlows: string[] = config.adminPasswordAuth
      ? ["ALLOW_ADMIN_USER_PASSWORD_AUTH", "ALLOW_USER_SRP_AUTH"]
      : ["ALLOW_USER_SRP_AUTH"];

    it(`ExplicitAuthFlows is exactly ${expectedFlows.join(" and ")} (any order)`, () => {
      expect(sorted(client["ExplicitAuthFlows"])).toEqual(expectedFlows);
    });

    it("never allows ALLOW_REFRESH_TOKEN_AUTH (refresh-token rotation, D5)", () => {
      expect(client["ExplicitAuthFlows"]).not.toContain("ALLOW_REFRESH_TOKEN_AUTH");
    });
  });

  describe("R2.5–R2.9 client settings", () => {
    it("R2.5 has no OAuth flow, scope, callback URL or logout URL", () => {
      expect(client["AllowedOAuthFlowsUserPoolClient"] ?? false).toBe(false);
      const oauthKeys = ["AllowedOAuthFlows", "AllowedOAuthScopes", "CallbackURLs", "LogoutURLs", "DefaultRedirectURI"];
      for (const key of oauthKeys) expect(client[key]).toBeUndefined();
    });

    it("R2.5 has COGNITO as its only identity provider", () => {
      expect(client["SupportedIdentityProviders"]).toEqual(["COGNITO"]);
    });

    it("R2.6 prevents user-existence errors", () => {
      expect(client["PreventUserExistenceErrors"]).toBe("ENABLED");
    });

    it("R2.6 has token revocation enabled", () => {
      expect(client["EnableTokenRevocation"]).toBe(true);
    });

    it("R2.7 rotates refresh tokens with a 10-second grace period", () => {
      expect(client["RefreshTokenRotation"]).toEqual({ Feature: "ENABLED", RetryGracePeriodSeconds: 10 });
    });

    it("R2.8 ID and access tokens last 60 minutes, refresh tokens 30 days", () => {
      expect(validityMinutes(client, "IdToken")).toBe(60);
      expect(validityMinutes(client, "AccessToken")).toBe(60);
      expect(validityMinutes(client, "RefreshToken")).toBe(30 * 24 * 60);
    });

    it("R2.9 reads only email, email_verified and name (D6)", () => {
      expect(sorted(client["ReadAttributes"])).toEqual(["email", "email_verified", "name"]);
    });

    it("R2.9 writes only email and name (D6)", () => {
      expect(sorted(client["WriteAttributes"])).toEqual(["email", "name"]);
    });
  });

  describe("D26 cdk-nag acknowledgements", () => {
    it("acknowledges exactly AwsSolutions-COG2 and AwsSolutions-COG8, both on the pool", () => {
      const acks: Acknowledgement[] = acknowledgements(build.userAuth);
      expect(acks.map((a: Acknowledgement) => `${withoutResource(a.path)} ${a.id}`).sort()).toEqual([
        `${STACK_ID}/UserAuth/UserPool AwsSolutions-COG2`,
        `${STACK_ID}/UserAuth/UserPool AwsSolutions-COG8`,
      ]);
    });

    it("gives each acknowledgement a non-empty reason", () => {
      const acks: Acknowledgement[] = acknowledgements(build.userAuth);
      expect(acks).toHaveLength(2);
      for (const ack of acks) expect(ack.reason.trim()).not.toBe("");
    });
  });
});

// S13 R1.3 / R1.4 / R1.6: the other value of authSenderAddress, and a From outside the identity. The configs are the
// first of CONFIGS with one field changed, so everything else is covered above.
describe("S13 UserAuth with authSenderAddress null or outside sesIdentity", () => {
  const base: StageConfig = (CONFIGS[0] as ConfigCase).config;

  it("R1.3 a null authSenderAddress keeps the Cognito default sender, exactly", () => {
    const build = buildConstruct({ ...base, authSenderAddress: null });
    const [poolId, poolResource] = only(build, USER_POOL);
    expect(poolResource.Properties["EmailConfiguration"]).toEqual({ EmailSendingAccount: "COGNITO_DEFAULT" });
    // R1.6: the logical IDs don't depend on the sender either.
    expect(poolId).toBe(USER_POOL_LOGICAL_ID);
    expect(only(build, USER_POOL_CLIENT)[0]).toBe(SPA_CLIENT_LOGICAL_ID);
  });

  it("R1.3 / R2.1–R2.3 a null authSenderAddress still sends the CourtPing verification text", () => {
    const build = buildConstruct({ ...base, authSenderAddress: null });
    const template = only(build, USER_POOL)[1].Properties["VerificationMessageTemplate"] as Json;
    expect(template).toMatchObject({
      DefaultEmailOption: "CONFIRM_WITH_CODE",
      EmailSubject: EXPECTED_SUBJECT,
      EmailMessage: EXPECTED_BODY,
    });
  });

  it.each(["no-reply@auth-test.test", "no-reply@other.mail.auth-test.test", "no-reply@mail.elsewhere.test"])(
    "R1.4 synthesis fails when authSenderAddress is %s, outside sesIdentity mail.auth-test.test",
    (address: string) => {
      expect(() => buildConstruct({ ...base, authSenderAddress: address })).toThrow(/sesVerifiedDomain/);
    },
  );
});
