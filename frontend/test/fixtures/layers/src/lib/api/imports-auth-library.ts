// R6.1 violation: a file outside lib/auth/ imports the Auth_Library.
import { CognitoAuth } from "amazon-cognito-identity-js";
export const value = CognitoAuth;
