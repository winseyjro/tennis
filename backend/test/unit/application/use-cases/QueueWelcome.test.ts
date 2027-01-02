import { QueueWelcome } from "../../../../src/application/use-cases/QueueWelcome";
import { UserId } from "../../../../src/domain/shared/UserId";
import { RecordingUserNotificationQueue } from "../../../fakes/RecordingUserNotificationQueue";

const USER: UserId = UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23");

describe("S14 R1.1 QueueWelcome", () => {
  it("makes one enqueueKind(welcome) call for the user and no alert enqueue", async () => {
    const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue();

    await new QueueWelcome(queue).execute(USER);

    expect(queue.welcomeCalls.map((userId: UserId) => userId.value)).toEqual([USER.value]);
    expect(queue.calls).toEqual([]);
  });

  it("propagates the queue's error unchanged", async () => {
    const failure: Error = new Error("queue unavailable");
    class RejectingQueue extends RecordingUserNotificationQueue {
      override enqueueKind(): Promise<void> {
        return Promise.reject(failure);
      }
    }

    await expect(new QueueWelcome(new RejectingQueue()).execute(USER)).rejects.toBe(failure);
  });
});
