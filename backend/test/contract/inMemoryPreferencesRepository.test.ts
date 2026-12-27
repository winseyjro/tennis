// R13.5 / D21: the fake the use-case tests rely on must pass the same contract as S04's DynamoDB repository. The
// cases after the contract cover what only the fake has: its `saves` record, the shared journal and `initial`.
import { CourtId } from "../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../src/domain/preferences/Preferences";
import { UserId } from "../../src/domain/shared/UserId";
import { InMemoryPreferencesRepository, type SavedPreferences } from "../fakes/InMemoryPreferencesRepository";
import { preferencesRepositoryContract } from "./preferencesRepository.contract";

preferencesRepositoryContract("InMemoryPreferencesRepository", () => new InMemoryPreferencesRepository());

const ALEX: UserId = UserId.of("1b4e28ba-2fa1-11d2-883f-0016d3cca427");
const SAM: UserId = UserId.of("6fa459ea-ee8a-3ca4-894e-db77e160355e");
const AT: Date = new Date("2026-12-27T10:00:00Z");
const LATER: Date = new Date("2026-12-27T10:15:00Z");

function preferencesFor(userId: UserId, court: string = "highbury-tennis"): Preferences {
  return Preferences.restore({
    userId,
    email: "alex@example.com",
    name: "Alex",
    courts: [CourtId.of(court)],
    windows: [DayTimeWindow.of({ day: 0, hourStart: 10, hourEnd: 12 })],
    active: true,
  });
}

describe("R13.4 InMemoryPreferencesRepository records every save with its time", () => {
  it("records each save's Preferences and `at`, in call order", async () => {
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository();
    const first: Preferences = preferencesFor(ALEX);
    const second: Preferences = preferencesFor(ALEX, "tennis-court-outdoor");
    const sams: Preferences = preferencesFor(SAM);

    await repository.save(first, AT);
    await repository.save(sams, AT);
    await repository.save(second, LATER);

    expect(repository.saves).toHaveLength(3);
    // The same instances the caller passed, so a use-case test can check exactly what SavePreferences saved.
    expect(repository.saves.map((s: SavedPreferences) => s.preferences)).toEqual([first, sams, second]);
    expect(repository.saves[0]?.preferences).toBe(first);
    expect(repository.saves.map((s: SavedPreferences) => s.at)).toEqual([AT, AT, LATER]);
  });

  it("records nothing for a get", async () => {
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository();

    await repository.get(ALEX);

    expect(repository.saves).toEqual([]);
  });
});

describe("R16.5 InMemoryPreferencesRepository writes to a shared journal at call time", () => {
  it("pushes one entry per get and save, before the returned promise settles, in call order", () => {
    const journal: string[] = [];
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({ journal });

    // Not awaited: the entries must already be there when each call returns (as the S02 fakes do), so a use-case
    // test sees the order the use case called in.
    const pending: Promise<unknown>[] = [
      repository.get(ALEX),
      repository.save(preferencesFor(SAM), AT),
      repository.get(SAM),
    ];

    expect(journal).toEqual([
      `get preferences ${ALEX.value}`,
      `save preferences ${SAM.value}`,
      `get preferences ${SAM.value}`,
    ]);
    return Promise.all(pending);
  });
});

describe("InMemoryPreferencesRepository `initial` seeds the store without recording", () => {
  // Use-case tests (NotifyUser, GetPreferences) start from stored preferences; seeding keeps those out of `saves`
  // and the journal, so the test's assertions see only the use case's own calls, as InMemorySlotRepository does.
  it("returns seeded preferences from get, with no save or journal entry for the seeding", async () => {
    const journal: string[] = [];
    const seeded: Preferences = preferencesFor(ALEX);
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({
      journal,
      initial: [seeded],
    });

    expect(journal).toEqual([]);
    expect(repository.saves).toEqual([]);
    expect(await repository.get(ALEX)).toBe(seeded);
    expect(await repository.get(SAM)).toBeNull();
  });
});
