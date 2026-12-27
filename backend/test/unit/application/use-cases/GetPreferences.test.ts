import { GetPreferences } from "../../../../src/application/use-cases/GetPreferences";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { DayTimeWindow } from "../../../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../../../src/domain/preferences/Preferences";
import { NotFoundError } from "../../../../src/domain/shared/errors";
import { UserId } from "../../../../src/domain/shared/UserId";
import { InMemoryPreferencesRepository } from "../../../fakes/InMemoryPreferencesRepository";

const ALEX: UserId = UserId.of("0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d");
const SAM: UserId = UserId.of("5f6e7d8c-9b0a-4c1d-8e2f-3a4b5c6d7e8f");

// Built with restore: GetPreferences returns whatever the repository holds, catalogue or caps aside (D6).
function storedPreferences(userId: UserId, email: string): Preferences {
  return Preferences.restore({
    userId,
    email,
    name: "Alex",
    courts: [CourtId.of("highbury-tennis")],
    windows: [DayTimeWindow.of({ day: 0, hourStart: 10, hourEnd: 12 })],
    active: true,
  });
}

describe("R20.1 / AP-09 GetPreferences returns the stored preferences", () => {
  it("returns the user's stored preferences after one read", async () => {
    const journal: string[] = [];
    const alex: Preferences = storedPreferences(ALEX, "alex@example.com");
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({
      journal,
      initial: [alex, storedPreferences(SAM, "sam@example.com")],
    });

    const result: Preferences = await new GetPreferences(repository).execute(ALEX);

    // The repository's instance, unchanged: the use case adds nothing to AP-09.
    expect(result).toBe(alex);
    expect(journal).toEqual([`get preferences ${ALEX.value}`]);
  });

  it("returns paused preferences as they are, since the API shows them to the user (D7 applies to matching only)", async () => {
    const paused: Preferences = storedPreferences(ALEX, "alex@example.com").pause();
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({ initial: [paused] });

    await expect(new GetPreferences(repository).execute(ALEX)).resolves.toBe(paused);
  });
});

describe("R20.1 / AP-09 GetPreferences throws NotFoundError when the user has never saved", () => {
  it("rejects with a NotFoundError (S07 maps it to 404)", async () => {
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository();

    const rejection: Promise<Preferences> = new GetPreferences(repository).execute(ALEX);

    await expect(rejection).rejects.toThrow(NotFoundError);
    await expect(rejection).rejects.toHaveProperty("name", "NotFoundError");
  });

  it("doesn't fall back to another user's preferences", async () => {
    const repository: InMemoryPreferencesRepository = new InMemoryPreferencesRepository({
      initial: [storedPreferences(SAM, "sam@example.com")],
    });

    await expect(new GetPreferences(repository).execute(ALEX)).rejects.toThrow(NotFoundError);
  });
});

describe("R20.5 GetPreferences rejects with the repository's error", () => {
  it("propagates a get failure as the same object", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    class FailingGet extends InMemoryPreferencesRepository {
      override get(): Promise<Preferences | null> {
        return Promise.reject(failure);
      }
    }

    await expect(new GetPreferences(new FailingGet()).execute(ALEX)).rejects.toBe(failure);
  });
});
