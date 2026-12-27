// The fake-only parts of InMemoryNotificationRepository, which the shared contract suite doesn't cover: the shared
// journal (R16.5, so NotifyUser's test can check send before record) and the `initial` seed.
import { Notification } from "../../../src/domain/notifications/Notification";
import { UserId } from "../../../src/domain/shared/UserId";
import { SlotId } from "../../../src/domain/slots/SlotId";
import { InMemoryNotificationRepository } from "../../fakes/InMemoryNotificationRepository";

const USER: UserId = UserId.of("0f8fad5b-d9cb-469f-a165-70867728950e");

function notification(sentAt: string): Notification {
  return Notification.create({
    userId: USER,
    sentAt: new Date(sentAt),
    slotIds: [SlotId.parse("highbury-tennis#2026-12-27#10:00")],
    deliveryStatus: "sent",
    messageId: "msg-1",
  });
}

describe("R16.5 InMemoryNotificationRepository journal", () => {
  it("journals each call at call time, before it settles, rejected calls included", async () => {
    const journal: string[] = [];
    const repository: InMemoryNotificationRepository = new InMemoryNotificationRepository({ journal });

    const pending: Promise<unknown>[] = [
      repository.latestFor(USER),
      repository.record(notification("2026-12-24T10:15:09.412Z")),
      repository.listFor(USER, { limit: 0 }),
    ];
    expect(journal).toEqual([
      `latestFor ${USER.value}`,
      `record ${USER.value} 2026-12-24T10:15:09.412Z`,
      `listFor ${USER.value}`,
    ]);
    await Promise.allSettled(pending);
  });

  it("works without a journal", async () => {
    const repository: InMemoryNotificationRepository = new InMemoryNotificationRepository();

    expect(await repository.record(notification("2026-12-24T10:15:09.412Z"))).toBe(true);
  });
});

describe("InMemoryNotificationRepository initial", () => {
  it("stores the seeded notifications without journalling them", async () => {
    const journal: string[] = [];
    const seeded: Notification = notification("2026-12-24T10:15:09.412Z");
    const repository: InMemoryNotificationRepository = new InMemoryNotificationRepository({
      journal,
      initial: [notification("2026-12-20T07:00:00.000Z"), seeded],
    });
    expect(journal).toEqual([]);

    expect(await repository.latestFor(USER)).toBe(seeded);
    // A seeded sentAt counts for AP-08, so NotifyUser's test can make record return false.
    expect(await repository.record(notification("2026-12-24T10:15:09.412Z"))).toBe(false);
  });

  it("throws when the seed repeats a user and sentAt", () => {
    expect(
      () =>
        new InMemoryNotificationRepository({
          initial: [notification("2026-12-24T10:15:09.412Z"), notification("2026-12-24T10:15:09.412Z")],
        }),
    ).toThrow("initial repeats");
  });
});
