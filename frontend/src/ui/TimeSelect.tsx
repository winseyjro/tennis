// An hour picker on React Aria's Select (S10 R16.3): starts are 00:00 to 23:00 and ends 01:00 to 24:00, with 24
// shown as "Midnight". On a touch screen the list opens as a tray from the bottom, within thumb reach; elsewhere as
// a popover under the trigger.
import { Check, ChevronDown } from "lucide-react";
import { useSyncExternalStore } from "react";
import {
  Button,
  Label,
  ListBox,
  ListBoxItem,
  Modal,
  ModalOverlay,
  Popover,
  Select,
  SelectValue,
} from "react-aria-components";
import { cx } from "./cx";
import { FIELD, LABEL } from "./fieldStyles";

export interface TimeSelectProps {
  readonly label: string;
  readonly kind: "start" | "end";
  /** An hour, 0 to 23 for a start and 1 to 24 for an end. */
  readonly value: number;
  readonly onChange: (hour: number) => void;
  /** Disables every hour at or before this one, so an end can't come before its start. */
  readonly after?: number;
  readonly isDisabled?: boolean;
  readonly className?: string;
}

function hourLabel(hour: number): string {
  return hour === 24 ? "Midnight" : `${String(hour).padStart(2, "0")}:00`;
}

function hoursFor(kind: TimeSelectProps["kind"]): number[] {
  const first = kind === "start" ? 0 : 1;
  return Array.from({ length: 24 }, (_, index) => first + index);
}

const COARSE_POINTER = "(pointer: coarse)";

function subscribeToPointer(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(COARSE_POINTER);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isCoarsePointer(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(COARSE_POINTER).matches;
}

export function TimeSelect({ label, kind, value, onChange, after, isDisabled, className }: TimeSelectProps) {
  const isTouch = useSyncExternalStore(subscribeToPointer, isCoarsePointer, () => false);
  const hours = hoursFor(kind);
  const disabledKeys = after === undefined ? [] : hours.filter((hour) => hour <= after);
  const list = (
    <ListBox className="flex flex-col py-1">
      {hours.map((hour) => (
        <ListBoxItem
          key={hour}
          id={hour}
          textValue={hourLabel(hour)}
          className={cx(
            "group flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 tabular-nums text-ink",
            "data-[focused]:bg-canvas data-[selected]:font-bold",
            "data-[disabled]:cursor-not-allowed data-[disabled]:text-ink-muted data-[disabled]:line-through",
          )}
        >
          {hourLabel(hour)}
          <Check aria-hidden="true" className="hidden size-4 text-grass group-data-[selected]:block" />
        </ListBoxItem>
      ))}
    </ListBox>
  );
  return (
    <Select
      value={value}
      onChange={(key) => {
        if (typeof key === "number") onChange(key);
      }}
      disabledKeys={disabledKeys}
      isDisabled={isDisabled}
      className={cx(FIELD, className)}
    >
      <Label className={LABEL}>{label}</Label>
      <Button
        className={cx(
          "inline-flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-control border",
          "border-control-border bg-surface px-3 tabular-nums text-ink",
          "disabled:cursor-not-allowed disabled:opacity-50",
        )}
      >
        <SelectValue />
        <ChevronDown aria-hidden="true" className="size-4 text-ink-muted" />
      </Button>
      {isTouch ? (
        <>
          {/*
           * Select builds its option list from the ListBox it finds while rendering its children in a hidden tree.
           * A Popover passes its children through there, but a closed Modal renders nothing, so this never-open
           * Popover supplies the list and the tray below shows it.
           */}
          <Popover isOpen={false}>{list}</Popover>
          <ModalOverlay isDismissable className="fixed inset-0 z-50 flex items-end bg-black/50">
            <Modal className="max-h-[70dvh] w-full overflow-auto rounded-t-card bg-surface pb-safe-2 shadow-float">
              {list}
            </Modal>
          </ModalOverlay>
        </>
      ) : (
        <Popover className="max-h-72 w-(--trigger-width) overflow-auto rounded-control border border-line bg-surface shadow-float">
          {list}
        </Popover>
      )}
    </Select>
  );
}
