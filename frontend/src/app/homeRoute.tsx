// The /home route's screen: Home with the alerts model's Court_Hours count (S10 R17.1). Features may not import each
// other (R5.8), so the two meet here, in app/, and Home's status card counts court-hours exactly as the Alerts_Editor
// and its meter do. Home is not a lazy chunk (routes.tsx), so this pulls in only the pure model files it names.
import type { PreferencesResponse } from "@tennis/api-contracts";
import type { ReactElement } from "react";
import { courtHours } from "../features/alerts/model/courtHours";
import { fromResponse } from "../features/alerts/model/fromResponse";
import { HomeScreen } from "../features/home/HomeScreen";

function storedCourtHours(preferences: PreferencesResponse): number {
  return courtHours(fromResponse(preferences));
}

export function HomeRoute(): ReactElement {
  return <HomeScreen courtHours={storedCourtHours} />;
}
