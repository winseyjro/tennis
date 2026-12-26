#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { TennisNotifierStack } from "../lib/tennis-notifier-stack";
import { config } from "../config";

const app = new cdk.App();

new TennisNotifierStack(app, "TennisNotifierStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION, // Uses region from your AWS profile
  },
  description: "Tennis court availability notifier for Islington Tennis Centre",
  sesFromEmail: config.sesFromEmail,
});

app.synth();
