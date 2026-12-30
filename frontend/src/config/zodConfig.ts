// Turns Zod's JIT off before any schema is built (S10 R24.8, D43). Zod 4 decides whether to compile an object parser
// with `new Function` when the schema is constructed, and probes `Function("")` to find out unless `jitless` is set.
// The CSP has no 'unsafe-eval', so the probe fails quietly but the browser still reports a `script-src` violation.
// Every module that imports zod or @tennis/api-contracts as a value imports this file first, so it runs before the
// first schema in every bundle; zod keeps the setting on globalThis, so the copy api-contracts uses sees it too.
import { z } from "zod";

z.config({ jitless: true });
