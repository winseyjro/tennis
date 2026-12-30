// One-tap times (S10 R15.8): each preset replaces the times and leaves the courts alone, and each fits the cap with
// up to two courts, so a first save just works. The Setup_Flow's times step uses it too (R14.2).
import { useId, type ReactElement } from "react";
import { Button } from "../../../ui/Button";
import { LABEL } from "../../../ui/fieldStyles";
import type { EditorState } from "../model/editorState";
import { applyPreset, PRESETS, type Preset } from "../model/presets";

export interface TimePresetsProps {
  readonly state: EditorState;
  readonly onChange: (state: EditorState) => void;
}

export function TimePresets({ state, onChange }: TimePresetsProps): ReactElement {
  const labelId: string = useId();
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
      <p id={labelId} className={LABEL}>
        Quick picks
      </p>
      <div className="flex flex-wrap gap-2">
        {PRESETS.map((preset: Preset) => (
          <Button key={preset.id} variant="secondary" onPress={() => onChange(applyPreset(state, preset.id))}>
            {preset.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
