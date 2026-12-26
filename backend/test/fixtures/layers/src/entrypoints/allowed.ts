import { Logger } from "@aws-lambda-powertools/logger";
import { leaf as application } from "../application/leaf.js";
import { leaf as composition } from "../composition/leaf.js";
import { leaf as config } from "../config/leaf.js";
import { leaf as domain } from "../domain/leaf.js";
import { leaf } from "./leaf.js";

export const value = [Logger, application, composition, config, domain, leaf];
