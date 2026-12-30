// Everything the signed-in branch of routes.tsx renders before its lazy screens: the frame, the guards on
// preferences and Home. One module, so the build makes it one chunk, loaded when a signed-in route is first matched.
// TanStack Query, the shell's navigation and Home stay out of the public pages' first load this way (design
// "Performance budgets": React and the router only).
export { HomeRoute } from "./homeRoute";
export { RequireNoPreferences, RequireSavedPreferences } from "./preferenceGuards";
export { SignedInFrame } from "./SignedInFrame";
