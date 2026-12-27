// R7.7 / D18: the fake the use-case tests rely on must pass the same contract as DynamoSlotRepository.
import { InMemorySlotRepository } from "../fakes/InMemorySlotRepository";
import { slotContractPatterns, slotRepositoryContract } from "./slotRepository.contract";
slotRepositoryContract("InMemorySlotRepository", () => new InMemorySlotRepository());

// S03 R12.5: with no `patterns` option (above), the fake runs every access pattern's cases.
describe("S03 R12.7 the slot contract's patterns option", () => {
    it("defaults to all four access patterns", () => {
        expect(slotContractPatterns()).toEqual(["AP-01", "AP-02", "AP-03", "AP-06"]);
        expect(slotContractPatterns({})).toEqual(["AP-01", "AP-02", "AP-03", "AP-06"]);
    });

    it("keeps a given list, as the DynamoDB Local run passes it", () => {
        expect(slotContractPatterns({ patterns: ["AP-01", "AP-02"] })).toEqual(["AP-01", "AP-02"]);
    });

    it.each([[["AP-01", "AP-03"] as const], [["AP-02", "AP-06"] as const]])(
        "rejects %j, because every case saves and lists slots",
        (patterns: readonly ("AP-01" | "AP-02" | "AP-03" | "AP-06")[]) => {
            expect(() => slotContractPatterns({ patterns })).toThrow(/needs AP-0[12]/);
        },
    );
});
