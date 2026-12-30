// `npm run synth` checks for S10 R5.5: synth packages the built app (`frontend/dist`), so it stops with a plain
// message when the build is missing instead of failing deep inside CDK.
//
// `runSynth` takes the Exec and the index.html path, so the cases run against a temporary folder and never start cdk.
// spawnExec is replaced as well, so importing ../synth can't start a real synth even if the entry guard is missing.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FRONTEND_INDEX_HTML, runSynth } from "../synth";
import { CREDENTIAL_FREE_ENV, spawnExec, type Exec, type VerifyStep } from "../verify";

jest.mock("../verify", () => ({
  ...jest.requireActual<typeof import("../verify")>("../verify"),
  spawnExec: jest.fn(async () => 0),
}));

const REPO_ROOT: string = path.resolve(__dirname, "..", "..");
const MISSING_BUILD = "Run npm run build -w frontend first";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(path.join(os.tmpdir(), "synth-test-"));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function recordingExec(code: number): { readonly exec: Exec; readonly calls: VerifyStep[] } {
  const calls: VerifyStep[] = [];
  return {
    calls,
    exec: async (step) => {
      calls.push(step);
      return code;
    },
  };
}

describe("S10 R5.5 synth needs the frontend build", () => {
  it("checks frontend/dist/index.html", () => {
    expect(FRONTEND_INDEX_HTML).toBe(path.join(REPO_ROOT, "frontend", "dist", "index.html"));
  });

  it(`fails with "${MISSING_BUILD}" and runs no cdk command when index.html is missing`, async () => {
    const { exec, calls } = recordingExec(0);
    const errors: string[] = [];
    const code = await runSynth([], {
      exec,
      indexHtml: path.join(tempDir, "dist", "index.html"),
      writeError: (text) => errors.push(text),
    });
    expect(code).not.toBe(0);
    expect(errors.join("")).toContain(MISSING_BUILD);
    expect(calls).toEqual([]);
  });

  it("runs cdk synth --strict in infrastructure without credentials, with the extra arguments", async () => {
    const indexHtml = path.join(tempDir, "index.html");
    writeFileSync(indexHtml, "<!doctype html>");
    const { exec, calls } = recordingExec(3);
    const errors: string[] = [];
    const code = await runSynth(["TennisDev-App"], { exec, indexHtml, writeError: (text) => errors.push(text) });
    expect(calls).toEqual([
      {
        name: "synth",
        command: "npm",
        args: ["exec", "-w", "infrastructure", "--", "cdk", "synth", "--strict", "TennisDev-App"],
        env: CREDENTIAL_FREE_ENV,
      },
    ]);
    expect(code).toBe(3);
    expect(errors).toEqual([]);
  });

  it("importing synth.ts starts no synth run", () => {
    expect(spawnExec).not.toHaveBeenCalled();
  });
});
