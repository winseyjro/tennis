// @aws-sdk/client-dynamodb is not installed: the rule must match the bare specifier, not only node_modules paths.
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";

export const value = DynamoDBClient;
