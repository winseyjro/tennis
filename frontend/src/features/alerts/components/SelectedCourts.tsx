// The Selected_Strip: the courts the Player has chosen, as removable chips (S17 R7.6, R7.7). It renders nothing when
// no court is chosen. Removing a chip would drop the focused element from the page, so focus moves on by hand: to the
// next chip, or to the heading when none follows.
import type { CourtView } from "@tennis/api-contracts";
import { X } from "lucide-react";
import { useEffect, useRef, type ReactElement } from "react";
import { Button as AriaButton } from "react-aria-components";

export interface SelectedCourtsProps {
  /** The chosen courts, in the order to show them. */
  readonly courts: readonly CourtView[];
  readonly maxCourts: number;
  readonly onRemove: (id: string) => void;
}

/** Where focus goes once the removed chip is gone: a court's chip, or the heading. */
type FocusTarget = { readonly id: string } | "heading";

export function SelectedCourts({ courts, maxCourts, onRemove }: SelectedCourtsProps): ReactElement | null {
  const heading = useRef<HTMLHeadingElement>(null);
  const chips = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pending = useRef<FocusTarget | undefined>(undefined);

  // After the render that dropped the chip, so the target exists. Runs on every change of `courts` and does nothing
  // unless a removal asked for focus, so the strip never takes focus by itself (R9.5).
  useEffect(() => {
    const target: FocusTarget | undefined = pending.current;
    pending.current = undefined;
    if (target === undefined) return;
    if (target === "heading") heading.current?.focus();
    else (chips.current.get(target.id) ?? heading.current)?.focus();
  }, [courts]);

  if (courts.length === 0) return null;

  function remove(index: number): void {
    const next: CourtView | undefined = courts[index + 1];
    pending.current = next === undefined ? "heading" : { id: next.id };
    onRemove((courts[index] as CourtView).id);
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 ref={heading} tabIndex={-1} className="text-sm font-semibold text-ink">
        Your courts ({courts.length} of {maxCourts})
      </h2>
      <ul className="flex flex-wrap gap-2">
        {courts.map((court: CourtView, index: number) => (
          <li key={court.id} className="max-w-full">
            <AriaButton
              aria-label={`Remove ${court.name}`}
              onPress={() => remove(index)}
              ref={(el: HTMLButtonElement | null) => {
                if (el === null) chips.current.delete(court.id);
                else chips.current.set(court.id, el);
              }}
              className="inline-flex min-h-11 min-w-11 max-w-full cursor-pointer items-center gap-2 rounded-full border border-grass bg-surface px-4 py-2 text-left text-ink transition-colors duration-150 hover:bg-canvas motion-reduce:transition-none"
            >
              <span className="min-w-0 break-words">{court.name}</span>
              <X aria-hidden="true" className="size-4 shrink-0" />
            </AriaButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
