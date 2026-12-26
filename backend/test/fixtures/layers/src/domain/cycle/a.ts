// a.ts and b.ts import each other inside one layer, so only no-circular applies.
import { b } from "./b.js";

export const a = (): string => b();
