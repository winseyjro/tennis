// The PreferencesRepository contract (design D21): one set of cases that every implementation must pass, so the
// in-memory fake used by the use-case tests behaves like S04's DynamoDB repository. Not a test file itself: each
// implementation has a *.test.ts that calls preferencesRepositoryContract with a factory
// (inMemoryPreferencesRepository.test.ts here, and S04's DynamoDB Local test). The example cases are followed by
// Property 13, a model-based fast-check property whose run count each implementation chooses through the optional
// third `options` argument, as in slotRepository.contract.ts; two-argument callers get 100 runs.
//
// Feature: 03-domain-model, Property 13: The preferences repository returns the last save
// **Validates: Requirements 13.1, 13.2, 13.3, 13.5**
// fast-check 5 has no default export once Jest transpiles it to CommonJS (jest.config.mjs), so import the namespace.
import * as fc from "fast-check";
import type { PreferencesRepository } from "../../src/application/ports/PreferencesRepository";
import { CourtId } from "../../src/domain/courts/CourtId";
import type { CourtDayHour } from "../../src/domain/preferences/CourtDayHour";
import { DayTimeWindow, type DayTimeWindowProps } from "../../src/domain/preferences/DayTimeWindow";
import { Preferences } from "../../src/domain/preferences/Preferences";
import { UserId } from "../../src/domain/shared/UserId";
import { type GeneratedPreferences, preferencesArb } from "../unit/domain/preferences/arbitraries";

/** Builds the repository under test. Called before each case; may return the same backing store every time. */
export type PreferencesRepositoryFactory = () => PreferencesRepository | Promise<PreferencesRepository>;

/** The fields a caller can observe through the port, as plain values so a failing case prints a readable diff. */
interface PreferencesView {
  readonly userId: string;
  readonly email: string;
  readonly name: string | undefined;
  readonly courts: readonly string[];
  readonly windows: readonly DayTimeWindowProps[];
  readonly active: boolean;
  readonly subscriptionKeys: readonly string[];
}

// Windows keep their order (R13.2), so they are listed as returned, not sorted here.
function view(preferences: Preferences): PreferencesView {
  return {
    userId: preferences.userId.value,
    email: preferences.email,
    name: preferences.name,
    courts: preferences.courts.map((courtId: CourtId) => courtId.value),
    windows: preferences.windows.map((w: DayTimeWindow) => ({
      day: w.day,
      hourStart: w.hourStart,
      hourEnd: w.hourEnd,
    })),
    active: preferences.active,
    subscriptionKeys: preferences.subscriptionKeys().map((key: CourtDayHour) => key.toString()),
  };
}

// An implementation may keep one store across cases (S04's DynamoDB test uses one table per file, S02 D17), so each
// case works on user IDs no other case or earlier run uses. The first group comes from the clock, so a table reused
// across runs doesn't hold this run's IDs; the last group counts users within the run.
const RUN: string = Date.now().toString(16).slice(-8).padStart(8, "0");
let userCounter: number = 0;
function freshUser(): UserId {
  userCounter += 1;
  return UserId.of(`${RUN}-0000-4000-8000-${userCounter.toString(16).padStart(12, "0")}`);
}

const AT: Date = new Date("2026-12-27T10:00:00Z");
const LATER: Date = new Date("2026-12-27T10:15:00Z");

interface PreferencesFields {
  readonly email?: string;
  readonly name?: string | undefined;
  readonly courts?: readonly string[];
  readonly windows?: readonly DayTimeWindowProps[];
  readonly active?: boolean;
}

/**
 * Preferences built through `restore`, not `create`: a repository stores whatever valid preferences it is given,
 * with no catalogue or caps, and `restore` is what S04's mapper calls on the way back (D6).
 */
function preferencesFor(userId: UserId, fields: PreferencesFields = {}): Preferences {
  return Preferences.restore({
    userId,
    email: fields.email ?? "alex@example.com",
    name: "name" in fields ? fields.name : "Alex",
    courts: (fields.courts ?? ["highbury-tennis"]).map((id: string) => CourtId.of(id)),
    windows: (fields.windows ?? [{ day: 0, hourStart: 10, hourEnd: 12 }]).map((w: DayTimeWindowProps) =>
      DayTimeWindow.of(w),
    ),
    active: fields.active ?? true,
  });
}

export interface PreferencesRepositoryContractOptions {
  /** fast-check runs for Property 13: 100 by default, fewer (at least 25) on DynamoDB Local (S04). */
  readonly propertyRuns?: number;
}

export function preferencesRepositoryContract(
  implementation: string,
  create: PreferencesRepositoryFactory,
  options: PreferencesRepositoryContractOptions = {},
): void {
  describe(`${implementation} satisfies the PreferencesRepository contract`, () => {
    let repository: PreferencesRepository;

    beforeEach(async () => {
      repository = await create();
    });

    describe("R13.1 / AP-05, AP-09 get for a user who has never saved", () => {
      it("returns null", async () => {
        expect(await repository.get(freshUser())).toBeNull();
      });

      it("returns null while another user has saved preferences", async () => {
        await repository.save(preferencesFor(freshUser()), AT);

        expect(await repository.get(freshUser())).toBeNull();
      });
    });

    describe("R13.2 / AP-10 then AP-05 get returns what was saved", () => {
      it("returns Preferences equal in every field, including window order", async () => {
        const userId: UserId = freshUser();
        // Several courts in a non-alphabetical order, one of them in no catalogue (a repository doesn't check);
        // windows given out of order, two of them on one day and one a whole day, so the stored order is the
        // sorted order Preferences keeps and a repository that reorders or merges them is caught.
        const saved: Preferences = preferencesFor(userId, {
          email: "alex.smith+tennis@example.co.uk",
          name: "Alex Smith",
          courts: ["tennis-court-outdoor", "highbury-tennis", "closed-court"],
          windows: [
            { day: 6, hourStart: 18, hourEnd: 21 },
            { day: 0, hourStart: 0, hourEnd: 24 },
            { day: 6, hourStart: 7, hourEnd: 9 },
            { day: 3, hourStart: 12, hourEnd: 14 },
          ],
        });
        await repository.save(saved, AT);

        const got: Preferences | null = await repository.get(userId);

        expect(got).toBeInstanceOf(Preferences);
        expect(got?.userId.equals(userId)).toBe(true);
        expect(view(got as Preferences)).toEqual(view(saved));
        expect(view(got as Preferences).windows).toEqual([
          { day: 0, hourStart: 0, hourEnd: 24 },
          { day: 3, hourStart: 12, hourEnd: 14 },
          { day: 6, hourStart: 7, hourEnd: 9 },
          { day: 6, hourStart: 18, hourEnd: 21 },
        ]);
      });

      it("returns name undefined, not null or empty, for preferences saved without a name", async () => {
        const userId: UserId = freshUser();
        await repository.save(preferencesFor(userId, { name: undefined }), AT);

        const got: Preferences | null = await repository.get(userId);

        expect(got).not.toBeNull();
        expect(got?.name).toBeUndefined();
      });

      it("returns paused preferences with active false and no subscription keys", async () => {
        const userId: UserId = freshUser();
        const saved: Preferences = preferencesFor(userId, { active: false });
        await repository.save(saved, AT);

        const got: Preferences | null = await repository.get(userId);

        expect(got?.active).toBe(false);
        expect(got?.subscriptionKeys()).toEqual([]);
        expect(view(got as Preferences)).toEqual(view(saved));
      });
    });

    describe("R13.3 / AP-10 a second save replaces the stored preferences", () => {
      it("returns the last saved state, with every field replaced", async () => {
        const userId: UserId = freshUser();
        await repository.save(
          preferencesFor(userId, {
            courts: ["highbury-tennis", "tennis-court-outdoor"],
            windows: [
              { day: 0, hourStart: 10, hourEnd: 12 },
              { day: 1, hourStart: 18, hourEnd: 20 },
            ],
          }),
          AT,
        );
        // Fewer courts and windows, and no name: a repository that merged with the stored item instead of replacing
        // it would keep the old name or the second court.
        const last: Preferences = preferencesFor(userId, {
          email: "alex@example.org",
          name: undefined,
          courts: ["tennis-court-outdoor"],
          windows: [{ day: 5, hourStart: 7, hourEnd: 8 }],
          active: false,
        });
        await repository.save(last, LATER);

        const got: Preferences | null = await repository.get(userId);

        expect(view(got as Preferences)).toEqual(view(last));
        expect(got?.name).toBeUndefined();
      });

      it("leaves another user's preferences unchanged", async () => {
        const alex: UserId = freshUser();
        const sam: UserId = freshUser();
        const samsPreferences: Preferences = preferencesFor(sam, { email: "sam@example.com", name: "Sam" });
        await repository.save(samsPreferences, AT);

        await repository.save(preferencesFor(alex), AT);
        await repository.save(preferencesFor(alex, { courts: ["tennis-court-outdoor"] }), LATER);

        expect(view((await repository.get(sam)) as Preferences)).toEqual(view(samsPreferences));
      });
    });

    preferencesRepositoryLastSaveProperty(create, options.propertyRuns ?? 100);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Property 13: the preferences repository returns the last save.

// Indices into the run's 3 users, so saves often hit the same user (R13.3) while the others stay as neighbours whose
// preferences a save must not touch.
type UserIndex = 0 | 1 | 2;
const USER_INDICES: readonly UserIndex[] = [0, 1, 2];
interface SaveOp {
  readonly kind: "save";
  readonly user: UserIndex;
  /** Valid preferences from the shared generator; its own userId is replaced by the run's user before saving. */
  readonly generated: GeneratedPreferences;
  readonly at: Date;
}
interface GetOp {
  readonly kind: "get";
  readonly user: UserIndex;
}
type Op = SaveOp | GetOp;

const userIndexArb: fc.Arbitrary<UserIndex> = fc.constantFrom<UserIndex>(0, 1, 2);

const opArb: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("save" as const),
      user: userIndexArb,
      // Active and paused, built through create and restore (so off-catalogue courts too), with several
      // non-overlapping windows per day in shuffled input order: everything R13.2 says must come back unchanged.
      generated: preferencesArb(),
      at: fc.date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2100-12-31T23:59:59Z"), noInvalidDate: true }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("get" as const), user: userIndexArb }),
  },
);

/** The generated preferences re-owned by `userId`. restore, because a repository accepts any valid Preferences (D6). */
function ownedBy(userId: UserId, generated: GeneratedPreferences): Preferences {
  const p: Preferences = generated.preferences;
  return Preferences.restore({
    userId,
    email: p.email,
    name: p.name,
    courts: p.courts,
    windows: p.windows,
    active: p.active,
  });
}

function preferencesRepositoryLastSaveProperty(create: PreferencesRepositoryFactory, numRuns: number): void {
  describe("R13.1, R13.2, R13.3, R13.5 Property 13: returns the last save", () => {
    it(
      "gets, for every user, preferences equal to the last saved for that user, and null for one never saved",
      async () => {
        await fc.assert(
          fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 15 }), async (ops: Op[]) => {
            const repository: PreferencesRepository = await create();
            // Fresh user IDs per run (and per shrink replay), so a shared DynamoDB table holds nothing from earlier
            // runs. The fourth user is never saved, so R13.1 is checked in every run, not only when a generated
            // sequence happens to leave a user out.
            const users: readonly [UserId, UserId, UserId] = [freshUser(), freshUser(), freshUser()];
            const neverSaved: UserId = freshUser();

            // The oracle: a Map keyed by userId.value, where a later save replaces an earlier one. It holds the
            // plain view of what was saved, so the comparison doesn't depend on the repository returning the same
            // instance (the fake does; S04's DynamoDB repository rebuilds one from the stored item).
            const model: Map<string, PreferencesView> = new Map<string, PreferencesView>();

            async function check(userId: UserId): Promise<void> {
              const got: Preferences | null = await repository.get(userId);
              const expected: PreferencesView | undefined = model.get(userId.value);
              if (expected === undefined) {
                expect(got).toBeNull();
              } else {
                expect(got).toBeInstanceOf(Preferences);
                expect(view(got as Preferences)).toEqual(expected);
              }
            }

            for (const op of ops) {
              if (op.kind === "save") {
                const saved: Preferences = ownedBy(users[op.user], op.generated);
                await repository.save(saved, op.at);
                model.set(saved.userId.value, view(saved));
              } else {
                await check(users[op.user]);
              }
            }
            // After the whole sequence, every user in the run, including any never saved to.
            for (const user of USER_INDICES) {
              await check(users[user]);
            }
            await check(neverSaved);
          }),
          { numRuns },
        );
      },
      // DynamoDB Local serves each run's ~20 requests in milliseconds, but a cold container can be slower.
      120_000,
    );
  });
}
