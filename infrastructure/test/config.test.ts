// Stage configuration checks for Requirement 7.1 and 7.2 (design D11, Data Models "Stage configuration values").
// R7.3 (only bin/app.ts imports config, no process.env under lib/) is a source scan in app.test.ts (task 7.1).
import { ACCOUNT_ID, REGION, stages, type StageConfig, type StageName } from "../lib/config";

interface ExpectedStage {
  readonly stage: StageName;
  readonly alarms: boolean;
  readonly retainData: boolean;
}

const EXPECTED_STAGES: readonly ExpectedStage[] = [
  { stage: "prod", alarms: true, retainData: true },
  { stage: "dev", alarms: false, retainData: false },
];

function stageNamed(name: StageName): StageConfig {
  const found = stages.find((s: StageConfig) => s.stage === name);
  if (found === undefined) throw new Error(`No stage named ${name}`);
  return found;
}

describe("R7.1 stages, account and region", () => {
  it("exports the account ID 711801599713", () => {
    expect(ACCOUNT_ID).toBe("711801599713");
  });

  it("exports the region eu-west-2", () => {
    expect(REGION).toBe("eu-west-2");
  });

  it("defines exactly the stages prod and dev, each once", () => {
    expect(stages.map((s: StageConfig) => s.stage).sort()).toEqual(["dev", "prod"]);
  });

  it.each(EXPECTED_STAGES.map((e: ExpectedStage) => e.stage))(
    "%s uses account 711801599713 and region eu-west-2",
    (name: StageName) => {
      expect(stageNamed(name).env).toEqual({ account: "711801599713", region: "eu-west-2" });
    },
  );
});

describe("R7.2 alarms and retainData per stage", () => {
  it.each(EXPECTED_STAGES)(
    "$stage has alarms $alarms and retainData $retainData",
    ({ stage, alarms, retainData }: ExpectedStage) => {
      const config = stageNamed(stage);
      expect(config.alarms).toBe(alarms);
      expect(config.retainData).toBe(retainData);
    },
  );
});

// S07 (07-auth-and-preferences-api) design "Stage configuration values", D2 and D21.
interface ExpectedS07Stage {
  readonly stage: StageName;
  readonly siteOrigins: readonly string[];
  readonly adminPasswordAuth: boolean;
}

const EXPECTED_S07_STAGES: readonly ExpectedS07Stage[] = [
  { stage: "prod", siteOrigins: [], adminPasswordAuth: false },
  { stage: "dev", siteOrigins: ["http://localhost:5173"], adminPasswordAuth: true },
];

describe("S07 R2.4 / R4.7 siteOrigins and adminPasswordAuth per stage", () => {
  it.each(EXPECTED_S07_STAGES)(
    "$stage has siteOrigins $siteOrigins and adminPasswordAuth $adminPasswordAuth",
    ({ stage, siteOrigins, adminPasswordAuth }: ExpectedS07Stage) => {
      const config = stageNamed(stage);
      expect(config.siteOrigins).toEqual(siteOrigins);
      expect(config.adminPasswordAuth).toBe(adminPasswordAuth);
    },
  );
});
