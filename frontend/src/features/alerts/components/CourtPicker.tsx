// The court picker (S10 R16.1): one card per court of GET /courts, in the response's order, so the list is the
// backend's catalogue and nothing here copies it. The Setup_Flow's courts step uses it too (R14.2).
import type { CourtView } from "@tennis/api-contracts";
import type { ReactElement } from "react";
import { Alert } from "../../../ui/Alert";
import { Button } from "../../../ui/Button";
import { CheckboxCard, CheckboxCardGroup } from "../../../ui/CheckboxCard";
import type { Problem } from "../model/validate";

export interface CourtPickerProps {
  readonly courts: readonly CourtView[];
  readonly value: ReadonlySet<string>;
  readonly onChange: (courts: ReadonlySet<string>) => void;
  /** validate's problems for the whole state; the picker shows the ones about courts. */
  readonly problems: readonly Problem[];
}

function courtsMessage(problems: readonly Problem[]): string | undefined {
  for (const problem of problems) {
    if (problem.code === "noCourts") return "Pick at least one court";
    if (problem.code === "tooManyCourts") return `Pick up to ${problem.max} courts`;
  }
  return undefined;
}

export function CourtPicker({ courts, value, onChange, problems }: CourtPickerProps): ReactElement {
  const known: ReadonlySet<string> = new Set(courts.map((court: CourtView) => court.id));
  // A saved court the catalogue no longer lists has no card to untick, so it gets its own way out; otherwise it
  // would keep Save disabled for good (validate's unknownCourt).
  const unknown: string[] = [...value].filter((id: string) => !known.has(id));
  return (
    <div className="flex flex-col gap-3">
      <CheckboxCardGroup
        label="Courts"
        value={[...value]}
        onChange={(ids: string[]) => onChange(new Set(ids))}
        errorMessage={courtsMessage(problems)}
      >
        {courts.map((court: CourtView) => (
          <CheckboxCard key={court.id} value={court.id}>
            {court.name}
          </CheckboxCard>
        ))}
      </CheckboxCardGroup>
      {unknown.length > 0 && (
        <Alert
          tone="warning"
          title={unknown.length === 1 ? "A court you chose is no longer watched" : "Some courts you chose are no longer watched"}
        >
          <p>Remove {unknown.length === 1 ? "it" : "them"} to save your other choices.</p>
          <Button
            variant="secondary"
            className="mt-3"
            onPress={() => onChange(new Set([...value].filter((id: string) => known.has(id))))}
          >
            {unknown.length === 1 ? "Remove it" : "Remove them"}
          </Button>
        </Alert>
      )}
    </div>
  );
}
