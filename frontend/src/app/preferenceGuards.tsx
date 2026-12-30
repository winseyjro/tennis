// The first-run guards on saved preferences (S10 R13.6), layout routes inside the signed-in branch. They read the
// preferences query, so they live apart from the session guards in guards.tsx and load with the signed-in branch's
// chunk (signedInBranch.ts) rather than with the public pages.
import { useState, type ReactElement } from "react";
import { Navigate, Outlet } from "react-router";
import { usePreferences } from "../lib/api/queries";
import { ContentSkeleton } from "./ContentSkeleton";

/** /home, /alerts and /history need saved preferences; a first-run user goes to /setup (R13.6). */
export function RequireSavedPreferences(): ReactElement {
  const preferences = usePreferences();
  if (preferences.isPending) return <ContentSkeleton />;
  // A failed read is the screen's to show, with its own error and Retry; only a known "none saved" redirects.
  if (preferences.isSuccess && preferences.data === null) return <Navigate to="/setup" replace />;
  return <Outlet />;
}

/**
 * /setup is for a first run only; a user who arrives with saved preferences goes to /alerts (R13.6). The answer the
 * user arrived with decides: setup's own save fills the preferences cache just before it moves on to Home, and that
 * mustn't send the user to /alerts instead.
 */
export function RequireNoPreferences(): ReactElement {
  const preferences = usePreferences();
  const [arrivedWithout, setArrivedWithout] = useState<boolean>(false);
  if (preferences.isPending) return <ContentSkeleton />;
  if (preferences.isSuccess && preferences.data === null) {
    if (!arrivedWithout) setArrivedWithout(true);
    return <Outlet />;
  }
  if (!arrivedWithout && preferences.isSuccess) return <Navigate to="/alerts" replace />;
  return <Outlet />;
}
