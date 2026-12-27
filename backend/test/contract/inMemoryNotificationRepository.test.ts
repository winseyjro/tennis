// R15.6 / D21: the fake that NotifyUser and ListNotifications are tested with must pass the same contract as S04's
// DynamoDB repository.
import { InMemoryNotificationRepository } from "../fakes/InMemoryNotificationRepository";
import { notificationRepositoryContract } from "./notificationRepository.contract";

notificationRepositoryContract("InMemoryNotificationRepository", () => new InMemoryNotificationRepository());
