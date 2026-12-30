// Shown in place of the court picker when GET /courts has failed even after its retries (S10 R16.11), in the
// Alerts_Editor and the Setup_Flow alike. Retry starts a fresh fetch with the same retries.
import type { ReactElement } from "react";
import { Alert } from "../../../ui/Alert";
import { Button } from "../../../ui/Button";

export interface CourtsUnavailableProps {
  readonly onRetry: () => void;
}

export function CourtsUnavailable({ onRetry }: CourtsUnavailableProps): ReactElement {
  return (
    <Alert tone="danger" title="We couldn't load the courts">
      <p>Check your connection and try again.</p>
      <Button variant="secondary" className="mt-3" onPress={onRetry}>
        Retry
      </Button>
    </Alert>
  );
}
