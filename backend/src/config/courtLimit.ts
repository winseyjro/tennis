// Nothing at runtime reads this (S05 D5): a runtime check would stop polling for every court in production, so the
// unit test courtLimit.test.ts is the guard instead, failing verify before an oversized catalogue is deployed.
/** The most courts COURTS may hold before the worker cost estimate is redone (INFRASTRUCTURE.md §6.4). */
export const COURT_LIMIT: number = 8;
