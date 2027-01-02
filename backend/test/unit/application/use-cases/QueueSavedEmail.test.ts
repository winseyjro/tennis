import { QueueSavedEmail } from "../../../../src/application/use-cases/QueueSavedEmail";
import { UserId } from "../../../../src/domain/shared/UserId";
import { RecordingUserNotificationQueue } from "../../../fakes/RecordingUserNotificationQueue";

const USER: UserId = UserId.of("8c1f2e9a-3b4d-4a6e-9f10-2d7c5b8e1a23");

describe("S19 R1.1 QueueSavedEmail", () => {
  it("makes one enqueueKind(saved) call for the user, and no welcome and no alert enqueue", async () => {
    const queue: RecordingUserNotificationQueue = new RecordingUserNotificationQueue();
    await new QueueSavedEmail(queue).execute(USER);
    expect(queue.savedCalls.map((userId: UserId) => userId.value)).toEqual([USER.value]);
    expect(queue.welcomeCalls).toEqual([]);
    expect(queue.calls).toEqual([]);
  });

  it("propagates the queue's error unchanged, so the caller decides whether a failure matters (R1.4)", async () => {
    const failure: Error = new Error("queue unavailable");
    class RejectingQueue extends RecordingUserNotificationQueue {
      override enqueueKind(): Promise<void> {
        return Promise.reject(failure);
      }
    }
    await expect(new QueueSavedEmail(new RejectingQueue()).execute(USER)).rejects.toBe(failure);
  });
});
