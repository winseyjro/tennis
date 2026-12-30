// R5.9 violation: frontend code imports a node: module.
import { readFileSync } from "node:fs";
export const value = readFileSync;
