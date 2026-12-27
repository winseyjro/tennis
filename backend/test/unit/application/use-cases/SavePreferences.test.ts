import { SavePreferences } from "../../../../src/application/use-cases/SavePreferences";
import { CourtCatalogue } from "../../../../src/domain/courts/CourtCatalogue";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow, type DayTimeWindowProps } from "../../../../src/domain/preferences/DayTimeWindow";
import {
  Preferences,
  type PreferencePolicy,
  type PreferencesInput,
} from "../../../../src/domain/preferences/Preferences";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { UserId } from "../../../../src/domain/shared/UserId";
import { FixedClock } from "../../../fakes/FixedClock";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";
import { testCourt } from "../courts";

const ALEX: UserId = UserId.of("0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d");
// 00:30 London on a clock-change Sunday: an instant that is easy to get wrong if the use case rebuilt it.
const NOW: Date = new Date("2026-10-24T23:30:00.000Z");

const CATALOGUE: CourtCatalogue = new CourtCatalogue([testCourt("court-a"), testCourt("court-b"), testCourt("court-c")]);
// Small caps, so a test can reach them with a few courts and hours; the values come only from the policy (D10).
const POLICY: PreferencePolicy = { catalogue: CATALOGUE, maxCourts: 3, maxSubscriptionRows: 20 };

function input(overrides: Partial<PreferencesInput> = {}): PreferencesInput {
  return {
    userId: ALEX,
    email: "alex@example.com",
    name: "Alex",
    courts: ["court-b", "court-a"],
    // Out of order, so the saved windows show create's sorting.
    windows: [
      { day: 6, hourStart: 9, hourEnd: 10 },
      { day: 0, hourStart: 10, hourEnd: 12 },
    ],
    active: true,
    ...overrides,
  };
}

interface Harness {
  readonly journal: string[];
  readonly repository: InMemoryPreferencesRepository;
  readonly useCase: SavePreferences;
}

function harness(
  options: { policy?: PreferencePolicy; repository?: InMemoryPreferencesRepository; journal?: string[] } = {},
): Harness {
  const journal: string[] = options.journal ?? [];
  const repository: InMemoryPreferencesRepository =
    options.repository ?? new InMemoryPreferencesRepository({ journal });
  return {
    journal,
    repository,
    useCase: new SavePreferences(repository, options.policy ?? POLICY, new FixedClock(NOW)),
  };
}

/** The ValidationError Preferences.create gives for the same input, which SavePreferences must pass on (R20.3). */
function createError(value: PreferencesInput, policy: PreferencePolicy): ValidationError {
  try {
    Preferences.create(value, policy);
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      return error;
    }
    throw error;
  }
  throw new Error("test bug: the input is valid under the policy");
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

function windowProps(preferences: Preferences): DayTimeWindowProps[] {
  return preferences.windows.map((w: DayTimeWindow) => ({ day: w.day, hourStart: w.hourStart, hourEnd: w.hourEnd }));
}

describe("R20.2 / AP-10 SavePreferences saves the validated preferences at the clock's time", () => {
  it("calls save once with the created preferences and at = clock.now(), and returns them", async () => {
    const { journal, repository, useCase } = harness();

    const result: Preferences = await useCase.execute(input());

    expect(repository.saves).toHaveLength(1);
    expect(repository.saves[0]?.preferences).toBe(result);
    expect(repository.saves[0]?.at).toEqual(NOW);
    expect(journal.filter((entry: string) => entry.startsWith("save"))).toEqual([`save preferences ${ALEX.value}`]);
  });

  it("returns what Preferences.create builds: input fields, courts in input order, windows sorted", async () => {
    const { useCase } = harness();

    const result: Preferences = await useCase.execute(input());

    expect(result.userId.value).toBe(ALEX.value);
    expect(result.email).toBe("alex@example.com");
    expect(result.name).toBe("Alex");
    expect(result.courts.map((courtId: CourtId) => courtId.value)).toEqual(["court-b", "court-a"]);
    expect(windowProps(result)).toEqual([
      { day: 0, hourStart: 10, hourEnd: 12 },
      { day: 6, hourStart: 9, hourEnd: 10 },
    ]);
    expect(result.active).toBe(true);
  });

  it("saves inactive input too, because active: false is how a user pauses emails (D8)", async () => {
    const { repository, useCase } = harness();

    const result: Preferences = await useCase.execute(input({ active: false }));

    expect(result.active).toBe(false);
    expect(repository.saves.map((saved) => saved.preferences)).toEqual([result]);
  });

  it("replaces the user's earlier preferences, so a later get returns the new ones", async () => {
    const earlier: Preferences = Preferences.restore({
      userId: ALEX,
      email: "old@example.com",
      name: undefined,
      courts: [CourtId.of("court-c")],
      windows: [DayTimeWindow.of({ day: 3, hourStart: 18, hourEnd: 21 })],
      active: true,
    });
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({ initial: [earlier] });
    const { useCase } = harness({ repository });

    const result: Preferences = await useCase.execute(input());

    await expect(repository.get(ALEX)).resolves.toBe(result);
  });
});

describe("R20.3 SavePreferences rejects invalid input with create's ValidationError and saves nothing", () => {
  interface InvalidCase {
    readonly title: string;
    readonly value: PreferencesInput;
    readonly policy: PreferencePolicy;
  }
  const cases: readonly InvalidCase[] = [
    { title: "a court not in the policy's catalogue", value: input({ courts: ["court-a", "court-z"] }), policy: POLICY },
    {
      // The same input is valid under POLICY (first describe), so this shows the policy's cap is the one applied.
      title: "more courts than the policy's maxCourts",
      value: input(),
      policy: { ...POLICY, maxCourts: 1 },
    },
    {
      title: "more subscription rows than the policy's maxSubscriptionRows",
      value: input(),
      // 2 courts × 3 (day, hour) pairs = 6 rows.
      policy: { ...POLICY, maxSubscriptionRows: 5 },
    },
    { title: "no windows", value: input({ windows: [] }), policy: POLICY },
    {
      title: "several problems at once (bad email, empty name, overlapping windows)",
      value: input({
        email: "alex at example.com",
        name: "  ",
        windows: [
          { day: 0, hourStart: 10, hourEnd: 12 },
          { day: 0, hourStart: 11, hourEnd: 13 },
        ],
      }),
      policy: POLICY,
    },
  ];

  it.each(cases)("rejects $title with the same message and details as Preferences.create", async (c: InvalidCase) => {
    const expected: ValidationError = createError(c.value, c.policy);
    const { useCase } = harness({ policy: c.policy });

    const error: unknown = await rejectionOf(useCase.execute(c.value));

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).message).toBe(expected.message);
    expect((error as ValidationError).details).toEqual(expected.details);
  });

  it.each(cases)("makes no save call for $title", async (c: InvalidCase) => {
    const { journal, repository, useCase } = harness({ policy: c.policy });

    await expect(useCase.execute(c.value)).rejects.toThrow(ValidationError);

    expect(repository.saves).toEqual([]);
    expect(journal.filter((entry: string) => entry.startsWith("save"))).toEqual([]);
  });

  it("reports every problem of the several-problems case, one detail each (R5.11 through the use case)", async () => {
    const several: InvalidCase = cases[cases.length - 1] as InvalidCase;
    const { useCase } = harness();

    const error: unknown = await rejectionOf(useCase.execute(several.value));

    expect((error as ValidationError).details).toHaveLength(3);
  });
});

describe("R20.5 SavePreferences rejects with the repository's error", () => {
  it("propagates a save failure as the same object", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    class FailingSave extends InMemoryPreferencesRepository {
      override save(): Promise<void> {
        return Promise.reject(failure);
      }
    }
    const { useCase } = harness({ repository: new FailingSave() });

    await expect(useCase.execute(input())).rejects.toBe(failure);
  });
});
