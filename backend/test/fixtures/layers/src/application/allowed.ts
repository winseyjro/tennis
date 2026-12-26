// Powertools is forbidden in domain only; application may use it.
import { Logger } from "@aws-lambda-powertools/logger";
import { leaf as domain } from "../domain/leaf.js";
import { leaf } from "./leaf.js";

export const value = [Logger, domain, leaf];
