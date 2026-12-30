// Applies the route's head data when its screen is shown (S10 R13.8, R30.5). It runs inside the screen rather than
// in RootLayout, so the head doesn't change while a guard is still checking the session or the preferences, or is
// about to redirect: the title and the <h1> always belong to the same screen.
import type { ComponentType, ReactElement } from "react";
import { useMatches } from "react-router";
import { headOfMatches } from "./routeHandle";
import { useDocumentHead } from "./useDocumentHead";

function ScreenHead(): null {
  useDocumentHead(headOfMatches(useMatches()));
  return null;
}

/** The route component for `Screen`: the screen itself, plus the head data from its route's `handle`. */
export function withScreenHead(Screen: ComponentType): ComponentType {
  function ScreenWithHead(): ReactElement {
    return (
      <>
        <ScreenHead />
        <Screen />
      </>
    );
  }
  ScreenWithHead.displayName = `WithScreenHead(${Screen.displayName ?? Screen.name})`;
  return ScreenWithHead;
}
