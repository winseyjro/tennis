// The Auth_Library settings and the factory start-up calls (S10 R7.4). Added in task 8.2 at your request, so
// lib/auth/ meets the R4.6 coverage bar without waiting for start-up's tests. The factory builds a real CognitoAuth;
// with nothing in jsdom's localStorage it has no session and makes no request.
import { CognitoAuth } from "amazon-cognito-identity-js";
import { CognitoAuthService } from "../../../src/lib/auth/CognitoAuthService";
import { cognitoAuthConfig, createCognitoAuthService } from "../../../src/lib/auth/cognitoAuthConfig";

// S09's documented dev example (S09 D13); all four values are public by design.
const CONFIG = {
  apiUrl: "https://pxdmgzhg42.execute-api.eu-west-2.amazonaws.com",
  userPoolId: "eu-west-2_hHAKjxxDr",
  userPoolClientId: "1leqn50rieaqguluotski84j2a",
  region: "eu-west-2",
} as const;

afterEach(() => {
  window.localStorage.clear();
});

describe("R7.4 cognitoAuthConfig", () => {
  it("is the pool, the client, the region and a 300-second refresh threshold, and nothing else", () => {
    expect(cognitoAuthConfig(CONFIG)).toEqual({
      userPoolId: CONFIG.userPoolId,
      clientId: CONFIG.userPoolClientId,
      region: CONFIG.region,
      tokenRefreshThreshold: 300,
    });
    expect(new CognitoAuth(cognitoAuthConfig(CONFIG))).toBeInstanceOf(CognitoAuth);
  });
});

describe("R7.4 createCognitoAuthService", () => {
  it("builds a Cognito_Auth_Service over a new CognitoAuth, with no session when storage is empty", async () => {
    const service = createCognitoAuthService(CONFIG);
    expect(service).toBeInstanceOf(CognitoAuthService);
    await expect(service.getIdToken({ forceRefresh: false })).resolves.toBeNull();
    await expect(service.currentUser()).resolves.toBeNull();
  });
});
