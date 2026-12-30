import { Duration, RemovalPolicy, Validations } from "aws-cdk-lib";
import {
  AccountRecovery,
  ClientAttributes,
  FeaturePlan,
  type IUserPool,
  type IUserPoolClient,
  Mfa,
  UserPool,
  UserPoolClient,
  UserPoolClientIdentityProvider,
  UserPoolEmail,
  VerificationEmailStyle,
} from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";
import type { StageConfig } from "../config";

/**
 * One template serves the sign-up, email-change and forgot-password codes, which expire at different times, so the
 * text states no expiry (S13 D6). One paragraph, because Cognito sends it as HTML and would collapse line breaks.
 */
const VERIFICATION_SUBJECT = "Your CourtPing verification code";
const VERIFICATION_BODY =
  "Your CourtPing verification code is {####}. Enter it in CourtPing to continue. If you didn't ask for this code, " +
  "you can ignore this email.";

export interface UserAuthProps {
  readonly config: StageConfig;
}

/**
 * The stage's Cognito user pool and its one public SPA client (S07 R1, R2; INFRASTRUCTURE.md §6.2).
 *
 * Several pool settings can't change once the pool exists (the sign-in identifier, case sensitivity, the schema, SMS),
 * and changing them means a new pool: every account lost, and every `sub`, which keys UserPreferences, changes. Those
 * lines are marked "fixed at creation" (design "Settings fixed at creation"). The construct IDs `UserAuth`,
 * `UserPool` and `SpaClient` are part of the logical IDs that UserAuth.test.ts and app.test.ts lock (R1.17).
 *
 * The pool's email goes through the stage's SES identity when `authSenderAddress` is set (S13 R1, D1), which amends
 * S07 R1.13's Cognito default sender. The email settings and the verification text can be updated in place.
 */
export class UserAuth extends Construct {
  readonly userPool: IUserPool;
  readonly spaClient: IUserPoolClient;

  constructor(scope: Construct, id: string, props: UserAuthProps) {
    super(scope, id);
    const { retainData, adminPasswordAuth, authSenderAddress, sesIdentity } = props.config;

    // No userPoolName, so a replacement or a second stage never clashes on a physical name (R1.1).
    const userPool = new UserPool(this, "UserPool", {
      // Essentials has the 10,000-MAU free tier and the features this app needs; Plus has no free tier (D26).
      featurePlan: FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: true,
      signInAliases: { email: true }, // fixed at creation
      signInCaseSensitive: false, // fixed at creation
      // fixed at creation; `fullname` is CDK's name for the `name` attribute (Q1, D1)
      standardAttributes: {
        email: { required: true, mutable: true },
        fullname: { required: false, mutable: true },
      },
      autoVerify: { email: true },
      // A typo in a changed address mustn't lock the user out of their notifications (R1.8).
      keepOriginal: { email: true },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      mfa: Mfa.OPTIONAL,
      // CDK's default second factor with `mfa` set is SMS, which can never be turned off once on (R1.11, R1.12).
      mfaSecondFactor: { otp: true, sms: false, email: false },
      enableSmsRole: false,
      // DEVELOPER mode lifts the Cognito sender's 50-a-day limit and sends from our domain (S13 D1). No reply-to,
      // because nothing receives mail on the domain (D4), and no configuration set (Q3, D5).
      email:
        authSenderAddress === null
          ? UserPoolEmail.withCognito()
          : UserPoolEmail.withSES({
              fromEmail: authSenderAddress,
              fromName: "CourtPing",
              // The identity is the stage's mail subdomain, not the address, so SourceArn must name the domain; CDK
              // also fails synthesis if the From address is outside it (D3).
              sesVerifiedDomain: sesIdentity,
            }),
      userVerification: {
        emailStyle: VerificationEmailStyle.CODE,
        emailSubject: VERIFICATION_SUBJECT,
        emailBody: VERIFICATION_BODY,
      },
      // Keyed off retainData, not the stage name, as DataTables is (R1.14, R1.15).
      deletionProtection: retainData,
      removalPolicy: retainData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    // A sibling of the pool rather than `userPool.addClient`, so its path is `UserAuth/SpaClient` (D6).
    const spaClient = new UserPoolClient(this, "SpaClient", {
      userPool,
      generateSecret: false, // fixed at creation: a browser can't keep a secret
      // The CLI can't do SRP, so dev also allows admin password auth, which needs IAM credentials (D2).
      authFlows: { userSrp: true, adminUserPassword: adminPasswordAuth },
      disableOAuth: true,
      supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      // Rotation makes Cognito refuse ALLOW_REFRESH_TOKEN_AUTH, and CDK leaves it out when this is set (D5).
      refreshTokenRotationGracePeriod: Duration.seconds(10),
      idTokenValidity: Duration.minutes(60),
      accessTokenValidity: Duration.minutes(60),
      refreshTokenValidity: Duration.days(30),
      readAttributes: new ClientAttributes().withStandardAttributes({
        email: true,
        emailVerified: true,
        fullname: true,
      }),
      writeAttributes: new ClientAttributes().withStandardAttributes({ email: true, fullname: true }),
    });

    Validations.of(userPool).acknowledge({
      id: "AwsSolutions-COG2",
      reason:
        "MFA is optional with TOTP as the only second factor. The pool guards notification preferences, not money or " +
        "sensitive data, so required MFA would add sign-up friction for little gain (INFRASTRUCTURE.md §8, S07 D26).",
    });
    Validations.of(userPool).acknowledge({
      id: "AwsSolutions-COG8",
      reason:
        "The Plus plan's threat protection has no free tier and would cost more than the whole app. Essentials covers " +
        "this app's handful of users for free (INFRASTRUCTURE.md §8, S07 D26).",
    });

    this.userPool = userPool;
    this.spaClient = spaClient;
  }
}
