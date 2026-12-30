// lib/api/ may import the contracts and lib/auth/'s own files (the token source).
import { ROUTES } from "@tennis/api-contracts";
import { leaf } from "../auth/leaf";
export const value = [ROUTES, leaf];
