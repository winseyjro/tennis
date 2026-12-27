// R7.7 / D18: the fake the use-case tests rely on must pass the same contract as DynamoSlotRepository.
import { InMemorySlotRepository } from "../fakes/InMemorySlotRepository";
import { slotRepositoryContract } from "./slotRepository.contract";

slotRepositoryContract("InMemorySlotRepository", () => new InMemorySlotRepository());
