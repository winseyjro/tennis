// R7.7 / D18: the fake the use-case tests rely on must pass the same contract as DynamoSlotRepository.
// S04 D14 removed the contract's `patterns` option and the S03 R12.7 cases that tested it: every run covers all four
// access patterns.
import { InMemorySlotRepository } from "../fakes/InMemorySlotRepository";
import { slotRepositoryContract } from "./slotRepository.contract";
slotRepositoryContract("InMemorySlotRepository", () => new InMemorySlotRepository());
