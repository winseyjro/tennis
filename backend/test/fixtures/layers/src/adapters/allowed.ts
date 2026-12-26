import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { leaf as application } from "../application/leaf.js";
import { leaf as config } from "../config/leaf.js";
import { leaf as domain } from "../domain/leaf.js";
import { leaf as streams } from "./dynamodb/streams/leaf.js";
import { leaf } from "./leaf.js";

export const value = [DynamoDBClient, application, config, domain, streams, leaf];
