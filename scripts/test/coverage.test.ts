// Coverage settings for R23.1 and R23.2 (S03 design D23): Jest collects coverage from the domain and application
// layers and fails when backend/src/domain/ drops below the threshold. The verify `unit` step's `--coverage` flag
// (R23.3) is checked in verify.test.ts with the other step commands.
//
// The settings are read from `jest --showConfig`, not by importing jest.config.mjs: the config is ESM and this test
// runs in Jest's CommonJS runtime, and the resolved config is what Jest actually applies. Coverage collection and
// thresholds are global options (the coverage reporter reads globalConfig.collectCoverageFrom), so a value set only
// inside one of the projects would not take effect and must not pass here.
import { spawnSync } from "node:child_process";
import path from "node:path";

const REPO_ROOT: string = path.resolve(__dirname, "..", "..");
const JEST_BIN: string = path.join(REPO_ROOT, "node_modules", "jest", "bin", "jest.js");

interface CoverageThresholdValues {
  readonly lines?: number;
  readonly functions?: number;
  readonly statements?: number;
  readonly branches?: number;
}

interface ShownConfig {
  readonly globalConfig: {
    readonly rootDir: string;
    readonly collectCoverageFrom: readonly string[];
    readonly coverageThreshold?: Readonly<Record<string, CoverageThresholdValues>>;
  };
}

function showConfig(): ShownConfig {
  const child = spawnSync(process.execPath, [JEST_BIN, "--showConfig"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (child.status !== 0) throw new Error(`jest --showConfig failed: ${child.stderr}`);
  return JSON.parse(child.stdout) as ShownConfig;
}

const CONFIG: ShownConfig = showConfig();

/** A collectCoverageFrom glob as a path relative to the repo root, without a leading `<rootDir>/` or `./`. */
function relativeGlob(glob: string): string {
  return glob.replace(/^<rootDir>\//, "").replace(/^\.\//, "");
}

describe("R23.1 Jest collects coverage from backend/src/domain/ and backend/src/application/", () => {
  it.each(["backend/src/domain", "backend/src/application"])("a collectCoverageFrom glob covers %s/**", (folder) => {
    const globs: string[] = CONFIG.globalConfig.collectCoverageFrom.map(relativeGlob);
    expect(globs.some((g: string) => g.startsWith(`${folder}/**`))).toBe(true);
  });

  it("excludes neither folder with a negated glob", () => {
    const negated: string[] = CONFIG.globalConfig.collectCoverageFrom
      .filter((g: string) => g.startsWith("!"))
      .map((g: string) => relativeGlob(g.slice(1)))
      .filter((g: string) => g.startsWith("backend/src/domain/") || g.startsWith("backend/src/application/"))
      // Excluding test-only files inside the folders would be fine; excluding source files would hide gaps.
      .filter((g: string) => !/\.test\.ts$|\.d\.ts$/.test(g));
    expect(negated).toEqual([]);
  });
});

describe("R23.2 the coverage threshold for backend/src/domain/", () => {
  // Jest resolves each threshold key against rootDir, so "./backend/src/domain" and "./backend/src/domain/" both
  // name the folder.
  function domainThreshold(): CoverageThresholdValues | undefined {
    const thresholds: Readonly<Record<string, CoverageThresholdValues>> = CONFIG.globalConfig.coverageThreshold ?? {};
    const domainDir: string = path.join(REPO_ROOT, "backend", "src", "domain");
    const key: string | undefined = Object.keys(thresholds).find(
      (k: string) => path.resolve(CONFIG.globalConfig.rootDir, k) === domainDir,
    );
    return key === undefined ? undefined : thresholds[key];
  }

  it("is set for ./backend/src/domain/", () => {
    expect(domainThreshold()).toBeDefined();
  });

  it.each(["lines", "functions", "statements"] as const)("requires 100 %% %s", (metric) => {
    expect(domainThreshold()?.[metric]).toBe(100);
  });

  it("requires at least 95 % branches", () => {
    const branches: number | undefined = domainThreshold()?.branches;
    expect(branches).toBeGreaterThanOrEqual(95);
    expect(branches).toBeLessThanOrEqual(100);
  });
});
