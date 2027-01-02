#!/usr/bin/env node
// The only reader of config.ts (INFRASTRUCTURE.md §2, D12): everything under lib/ gets its stage through props, so
// synthesis depends only on committed code.
import { App } from "aws-cdk-lib";
import { buildApp } from "../lib/app";
import {
  BUDGET_ALERT_EMAIL,
  FORWARDING_ADDRESS,
  SUPPORT_ADDRESS,
  SUPPORT_FORWARD_TO,
  stages,
} from "../lib/config";

buildApp(new App(), stages, {
  budgetAlertEmail: BUDGET_ALERT_EMAIL,
  supportAddress: SUPPORT_ADDRESS,
  forwardingAddress: FORWARDING_ADDRESS,
  supportForwardTo: SUPPORT_FORWARD_TO,
});
