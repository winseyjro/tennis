// / shows the Landing_Page to everyone straight away, without waiting for the session check, and sends a
// Signed_In_User on to /home once the check finds the session (S10 R13.5, R30.4).
import type { ReactElement } from "react";
import { Navigate } from "react-router";
import { LandingPage } from "../features/landing/LandingPage";
import { useAuth } from "../lib/auth/AuthProvider";

export function LandingRoute(): ReactElement {
  const { status } = useAuth();
  if (status === "signedIn") return <Navigate to="/home" replace />;
  return <LandingPage />;
}
