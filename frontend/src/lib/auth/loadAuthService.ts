// Loads the Cognito_Auth_Service, and with it the Auth_Library, only when start-up asks (S10 R30.3, R30.4): a public
// page asks in its idle session check, the App_Shell straight away. A dynamic import, so the build puts the library
// in its own chunk instead of the entry's.
import type { AuthService } from "./AuthService";
import type { CognitoPoolConfig } from "./cognitoAuthConfig";

export async function loadCognitoAuthService(): Promise<(config: CognitoPoolConfig) => AuthService> {
  return (await import("./cognitoAuthConfig")).createCognitoAuthService;
}
