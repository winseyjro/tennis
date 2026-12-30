// The API paths, shared so the HTTP API's route keys, the handlers' Routers and the SPA can't drift apart.
// PreferencesApi.test.ts reads this file with the TypeScript parser, so keep ROUTES a plain object literal.
export const ROUTES = { preferences: "/me/preferences", notifications: "/me/notifications", courts: "/courts" } as const;
