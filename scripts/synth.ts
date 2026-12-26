// `npm run synth`: `cdk synth --strict` in infrastructure/ with the same credential-free environment as the verify
// synth step (D8, D22). Extra arguments are passed to cdk, e.g. `npm run synth -- TennisDev-App`.
import { CREDENTIAL_FREE_ENV, spawnExec } from "./verify";

spawnExec({
  name: "synth",
  command: "npm",
  args: ["exec", "-w", "infrastructure", "--", "cdk", "synth", "--strict", ...process.argv.slice(2)],
  env: CREDENTIAL_FREE_ENV,
}).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`synth could not run: ${String(error)}\n`);
    process.exitCode = 1;
  },
);
