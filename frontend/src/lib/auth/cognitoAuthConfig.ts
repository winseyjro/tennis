// The Auth_Library's settings from the Runtime_Config (S10 R7.4), and the one factory start-up calls to build the
// Cognito_Auth_Service. Only lib/auth/ may import the library (R6.1), so main.tsx gets the service from here.
import { CognitoAuth } from "amazon-cognito-identity-js";
import type { CognitoAuthConfig } from "amazon-cognito-identity-js";
import type { AuthService } from "./AuthService";
import { CognitoAuthService } from "./CognitoAuthService";

/** The Runtime_Config fields the library needs; the RuntimeConfig type fits it. */
export interface CognitoPoolConfig {
  readonly userPoolId: string;
  readonly userPoolClientId: string;
  readonly region: string;
}

/**
 * Refreshing 5 minutes before expiry, rather than the library's 1 minute, leaves room for a slow phone network
 * before API Gateway sees an expired ID token (R7.4).
 */
const TOKEN_REFRESH_THRESHOLD_SECONDS: number = 300;

export function cognitoAuthConfig(config: CognitoPoolConfig): CognitoAuthConfig {
  return {
    userPoolId: config.userPoolId,
    clientId: config.userPoolClientId,
    region: config.region,
    tokenRefreshThreshold: TOKEN_REFRESH_THRESHOLD_SECONDS,
  };
}

/**
 * Builds the page's one CognitoAuth and its adapter. Start-up calls it once per page load (R7.4); a second instance
 * would run a second refresh and cross-tab channel against the same stored tokens.
 */
export function createCognitoAuthService(config: CognitoPoolConfig): AuthService {
  return new CognitoAuthService(new CognitoAuth(cognitoAuthConfig(config)));
}
