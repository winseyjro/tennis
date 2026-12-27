// R14.6 / D21: the fake the use-case tests rely on must pass the same contract as S04's DynamoDB repository.
import { CourtDayHour } from "../../src/domain/preferences/CourtDayHour";
import { ValidationError } from "../../src/domain/shared/errors";
import { UserId } from "../../src/domain/shared/UserId";
import { type AppliedSubscription, InMemorySubscriptionRepository } from "../fakes/InMemorySubscriptionRepository";
import { subscriptionRepositoryContract } from "./subscriptionRepository.contract";

subscriptionRepositoryContract("InMemorySubscriptionRepository", () => new InMemorySubscriptionRepository());

// What the fake records beyond the port, for the SyncSubscriptions and FindSubscribersForOpenedSlots tests.
describe("InMemorySubscriptionRepository records its calls", () => {
  const USER: UserId = UserId.of("0b6f4c1e-8d2a-4f3b-9c5d-7e8f9a0b1c2d");
  const K10: CourtDayHour = CourtDayHour.parse("highbury-tennis#0#10");
  const K11: CourtDayHour = CourtDayHour.parse("highbury-tennis#0#11");

  describe("applies", () => {
    it("records each accepted apply with copies of its lists", async () => {
      const repository: InMemorySubscriptionRepository = new InMemorySubscriptionRepository();
      const add: CourtDayHour[] = [K10, K11];
      await repository.apply(USER, add, []);
      // A caller that reuses its array mustn't change what was recorded.
      add.length = 0;
      await repository.apply(USER, [], [K10]);
      expect(
        repository.applies.map((a: AppliedSubscription) => ({
          userId: a.userId.toString(),
          add: a.add.map((k: CourtDayHour) => k.toString()),
          remove: a.remove.map((k: CourtDayHour) => k.toString()),
        })),
      ).toEqual([
        { userId: USER.toString(), add: ["highbury-tennis#0#10", "highbury-tennis#0#11"], remove: [] },
        { userId: USER.toString(), add: [], remove: ["highbury-tennis#0#10"] },
      ]);
    });

    it("records nothing for a rejected apply", async () => {
      const repository: InMemorySubscriptionRepository = new InMemorySubscriptionRepository();
      await expect(repository.apply(USER, [K10], [CourtDayHour.parse("highbury-tennis#0#10")])).rejects.toBeInstanceOf(
        ValidationError,
      );
      expect(repository.applies).toEqual([]);
    });
  });

  describe("R16.5 journal", () => {
    it("pushes one entry per method call at call time, including a rejected apply", async () => {
      const journal: string[] = [];
      const repository: InMemorySubscriptionRepository = new InMemorySubscriptionRepository({ journal });
      // Not awaited before the checks, so the entries must be pushed when each method is called.
      const pending: Promise<unknown>[] = [repository.userIdsFor(K10)];
      expect(journal).toEqual(["userIdsFor highbury-tennis#0#10"]);
      pending.push(repository.keysFor(USER));
      pending.push(repository.apply(USER, [K10], []));
      pending.push(repository.apply(USER, [K11], [K11]).catch((error: unknown) => error));
      expect(journal).toEqual([
        "userIdsFor highbury-tennis#0#10",
        `keysFor ${USER.toString()}`,
        `apply ${USER.toString()}`,
        `apply ${USER.toString()}`,
      ]);
      await Promise.all(pending);
    });
  });
});
