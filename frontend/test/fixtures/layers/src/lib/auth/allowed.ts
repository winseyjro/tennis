// lib/auth/ may import its own files, React and the Auth_Library (R6.1).
import { CognitoAuth } from "amazon-cognito-identity-js";
import { createContext } from "react";
import { leaf } from "./leaf";
export const value = [CognitoAuth, createContext, leaf];
