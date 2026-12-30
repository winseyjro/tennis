// `npm run synth`: `cdk synth --strict` in infrastructure/ with the same credential-free environment as the verify
// synth step (D8, D22). Extra arguments are passed to cdk, e.g. `npm run synth -- TennisDev-App`.
//
// S10 R5.5: the App stacks package the built app, so synth stops with a plain message when the build is missing
// instead of failing deep inside CDK.
import { existsSync } from "node:fs";
import path from "node:path";
import { CREDENTIAL_FREE_ENV, REPO_ROOT, spawnExec, type Exec } from "./verify";

export const FRONTEND_INDEX_HTML: string = path.join(REPO_ROOT, "frontend", "dist", "index.html");

export const MISSING_FRONTEND_BUILD = "Run npm run build -w frontend first";

export interface SynthDeps {
  readonly exec: Exec;
  /** The built app's index.html; synth runs only when it exists. */
  readonly indexHtml: string;
  readonly writeError: (text: string) => void;
}

/** Resolves to the exit code: cdk's, or 1 without running cdk when the frontend build is missing. */
export async function runSynth(args: readonly string[], deps: SynthDeps): Promise<number> {
  if (!existsSync(deps.indexHtml)) {
    deps.writeError(`synth: ${path.relative(REPO_ROOT, deps.indexHtml)} is missing. ${MISSING_FRONTEND_BUILD}.\n`);
    return 1;
  }
  return deps.exec({
    name: "synth",
    command: "npm",
    args: ["exec", "-w", "infrastructure", "--", "cdk", "synth", "--strict", ...args],
    env: CREDENTIAL_FREE_ENV,
  });
}

// Only run when executed as the entry script, so tests can import runSynth without starting cdk.
if (require.main === module) {
  const writeError = (text: string): void => {
    process.stderr.write(text);
  };
  runSynth(process.argv.slice(2), { exec: spawnExec, indexHtml: FRONTEND_INDEX_HTML, writeError }).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      writeError(`synth could not run: ${String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
