import type { Page, PageRequest } from "../../../../src/application/ports/Page";
import { ListNotifications, NOTIFICATIONS_PAGE_SIZE } from "../../../../src/application/use-cases/ListNotifications";
import { CourtId } from "../../../../src/domain/courts/CourtId";
import { Notification } from "../../../../src/domain/notifications/Notification";
import { ValidationError } from "../../../../src/domain/shared/errors";
import { LondonDate } from "../../../../src/domain/shared/LondonDate";
import { UserId } from "../../../../src/domain/shared/UserId";
import { SlotId } from "../../../../src/domain/slots/SlotId";
import { InMemoryNotificationRepository } from "../../../fakes/InMemoryNotificationRepository";

const ALEX: UserId = UserId.of("0b9a2c4e-1d3f-4a5b-8c7d-9e0f1a2b3c4d");
const SAM: UserId = UserId.of("5f6e7d8c-9b0a-4c1d-8e2f-3a4b5c6d7e8f");
const START: number = Date.parse("2026-12-27T08:00:00.000Z");
const MINUTE: number = 60_000;

/** `count` notifications for `userId`, one a minute from START, so the newest has the highest index. */
function history(userId: UserId, count: number): Notification[] {
  return Array.from({ length: count }, (_unused: unknown, index: number) =>
    Notification.create({
      userId,
      sentAt: new Date(START + index * MINUTE),
      slotIds: [SlotId.of(CourtId.of("highbury-tennis"), LondonDate.parse("2026-12-28"), "10:00")],
      deliveryStatus: "sent",
      messageId: `msg-${index}`,
    }),
  );
}

function sentAtTimes(page: Page<Notification>): string[] {
  return page.items.map((n: Notification) => n.sentAt.toISOString());
}

interface ListCall {
  readonly userId: string;
  readonly page: PageRequest;
}

/**
 * The real fake, with each listFor call and the page it returned recorded, so a test can check what the use case
 * asked for (limit and cursor) and that it hands back the repository's page as is.
 */
class RecordingListFor extends InMemoryNotificationRepository {
  readonly listCalls: ListCall[] = [];
  readonly returned: Page<Notification>[] = [];

  override listFor(userId: UserId, page: PageRequest): Promise<Page<Notification>> {
    // A copy, so a caller reusing its request object can't change what was recorded.
    this.listCalls.push({ userId: userId.value, page: { ...page } });
    return super.listFor(userId, page).then((result: Page<Notification>) => {
      this.returned.push(result);
      return result;
    });
  }
}

describe("R20.4 / AP-11 the notifications page size is 20", () => {
  it("exports NOTIFICATIONS_PAGE_SIZE as 20 (DATA_MODEL.md AP-11 Limit 20)", () => {
    expect(NOTIFICATIONS_PAGE_SIZE).toBe(20);
  });
});

describe("R20.4 / AP-11 ListNotifications calls listFor with limit 20 and the given cursor", () => {
  it("asks for the first page with limit 20 and no cursor when none is given", async () => {
    const repository: RecordingListFor = new RecordingListFor({ initial: history(ALEX, 25) });

    await new ListNotifications(repository).execute(ALEX);

    expect(repository.listCalls).toHaveLength(1);
    expect(repository.listCalls[0]?.userId).toBe(ALEX.value);
    expect(repository.listCalls[0]?.page.limit).toBe(20);
    expect(repository.listCalls[0]?.page.cursor).toBeUndefined();
  });

  it("returns the repository's page unchanged: the 20 newest, newest first, with a cursor", async () => {
    const repository: RecordingListFor = new RecordingListFor({ initial: [...history(ALEX, 25), ...history(SAM, 3)] });

    const page: Page<Notification> = await new ListNotifications(repository).execute(ALEX);

    expect(page).toBe(repository.returned[0]);
    expect(page.items).toHaveLength(20);
    expect(sentAtTimes(page)[0]).toBe(new Date(START + 24 * MINUTE).toISOString());
    expect(page.items.every((n: Notification) => n.userId.equals(ALEX))).toBe(true);
    expect(page.nextCursor).not.toBeNull();
  });

  it("passes the cursor through unchanged and returns the next page as is", async () => {
    const repository: RecordingListFor = new RecordingListFor({ initial: history(ALEX, 25) });
    const useCase: ListNotifications = new ListNotifications(repository);
    const first: Page<Notification> = await useCase.execute(ALEX);
    const cursor: string = first.nextCursor as string;

    const second: Page<Notification> = await useCase.execute(ALEX, cursor);

    expect(repository.listCalls[1]).toEqual({ userId: ALEX.value, page: { limit: 20, cursor } });
    expect(second).toBe(repository.returned[1]);
    // Together the two pages are the whole history, newest first, with no repeats or gaps.
    expect([...sentAtTimes(first), ...sentAtTimes(second)]).toEqual(
      Array.from({ length: 25 }, (_unused: unknown, i: number) => new Date(START + (24 - i) * MINUTE).toISOString()),
    );
    expect(second.nextCursor).toBeNull();
  });

  it("returns an empty page with a null cursor for a user with no history", async () => {
    const repository: RecordingListFor = new RecordingListFor({ initial: history(SAM, 3) });

    const page: Page<Notification> = await new ListNotifications(repository).execute(ALEX);

    expect(page).toEqual({ items: [], nextCursor: null });
  });
});

describe("R20.5 ListNotifications rejects with the repository's error", () => {
  it("propagates a listFor failure as the same object", async () => {
    const failure: Error = new Error("DynamoDB throttled");
    class FailingListFor extends InMemoryNotificationRepository {
      override listFor(): Promise<Page<Notification>> {
        return Promise.reject(failure);
      }
    }

    await expect(new ListNotifications(new FailingListFor()).execute(ALEX)).rejects.toBe(failure);
  });

  it("passes on the repository's ValidationError for another user's cursor (rule 6), not a page of their history", async () => {
    const repository: InMemoryNotificationRepository = new InMemoryNotificationRepository({
      initial: [...history(ALEX, 25), ...history(SAM, 25)],
    });
    const useCase: ListNotifications = new ListNotifications(repository);
    const samsCursor: string = (await useCase.execute(SAM)).nextCursor as string;

    await expect(useCase.execute(ALEX, samsCursor)).rejects.toThrow(ValidationError);
  });
});
