// Queries for the alerts editor's parts by role and accessible name (S10 task 10.1): the court picker, the times
// editor, the presets and the Court_Hours_Meter. The Setup_Flow reuses those parts (R14.2), so its tests (task 11.1)
// can find them with the same helpers. Nothing here depends on how 10.2 splits the parts into components.
import { act, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** Monday first, as the editor lists the days (R16.2). */
export const DAY_NAMES: readonly string[] = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/** 00:00 to 23:00, the From options (R16.3). */
export const START_LABELS: readonly string[] = Array.from({ length: 24 }, (_, hour: number) => hourLabel(hour));

/** 01:00 to 23:00, then 24 as "Midnight": the To options (R16.3). */
export const END_LABELS: readonly string[] = Array.from({ length: 24 }, (_, index: number) => hourLabel(index + 1));

export function hourLabel(hour: number): string {
  return hour === 24 ? "Midnight" : `${String(hour).padStart(2, "0")}:00`;
}

/**
 * The Court_Finder (S17 R8.1) in place of S10's court picker: a text box named "Find courts", a Result_List of rows
 * (buttons with the checkbox role and aria-checked) and the chosen courts as "Remove <name>" chips.
 */
export function finderBox(): HTMLElement {
  return screen.getByRole("textbox", { name: "Find courts" });
}

/**
 * The finder's rows now listed. A row is a button with role checkbox; the day toggles are real checkbox inputs, so
 * they are told apart by tag.
 */
export function courtRows(): HTMLElement[] {
  return screen.queryAllByRole("checkbox").filter((element: HTMLElement) => element.tagName === "BUTTON");
}

/** One listed row by court name; its accessible name also carries the area, court count and provider. */
export function courtRow(name: string): HTMLElement {
  const exact: RegExp = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  return screen.getByRole("checkbox", { name: exact });
}

/** The chosen courts' chips, in order. "Remove it" and "Remove them" belong to the unknown-court warning. */
export function courtChips(): HTMLElement[] {
  return screen
    .queryAllByRole("button", { name: /^Remove / })
    .filter((chip: HTMLElement) => !["Remove it", "Remove them"].includes(chip.getAttribute("aria-label") ?? ""));
}

/** The names of the chosen courts, read from the chips, in chip order. */
export function chosenCourtNames(): string[] {
  return courtChips().map((chip: HTMLElement) => (chip.getAttribute("aria-label") ?? "").replace(/^Remove /, ""));
}

/** Types `name` into the finder's box, so only the matching court is listed. */
export async function findCourt(user: UserEvent, name: string): Promise<void> {
  const box: HTMLElement = finderBox();
  await user.clear(box);
  await user.type(box, name);
}

/** Finds the court by name and presses its row, which picks it or drops it. */
export async function toggleCourt(user: UserEvent, name: string): Promise<void> {
  await findCourt(user, name);
  await user.click(courtRow(name));
}

/** Removes every chosen court by pressing its chip. */
export async function removeAllCourts(user: UserEvent): Promise<void> {
  for (let chips: HTMLElement[] = courtChips(); chips.length > 0; chips = courtChips()) {
    await user.click(chips[0] as HTMLElement);
  }
}

/** The day toggles of "Same times every day" mode, a group named "Days" (R16.2). */
export function dayToggles(): HTMLElement {
  return screen.getByRole("group", { name: "Days" });
}

/** One day's row in "Per day" mode, a group named with the full day name (R16.2). */
export function dayRow(dayName: string): HTMLElement {
  return screen.getByRole("group", { name: dayName });
}

/**
 * The From selects in `container`. A TimeSelect trigger is named by its label and its value ("18:00 From"), so the
 * label is matched as a word.
 */
export function fromSelects(container: HTMLElement = document.body): HTMLElement[] {
  return within(container).queryAllByRole("button", { name: /\bFrom\b/ });
}

export function toSelects(container: HTMLElement = document.body): HTMLElement[] {
  return within(container).queryAllByRole("button", { name: /\bTo\b/ });
}

/** Each From–To pair in `container` as its shown values, for example [["18:00", "22:00"]]. */
export function shownRanges(container: HTMLElement = document.body): string[][] {
  const froms: HTMLElement[] = fromSelects(container);
  const tos: HTMLElement[] = toSelects(container);
  expect(tos).toHaveLength(froms.length);
  return froms.map((from: HTMLElement, index: number) => [shownHour(from), shownHour(tos[index] as HTMLElement)]);
}

function shownHour(trigger: HTMLElement): string {
  const match: RegExpMatchArray | null = /Midnight|\d{2}:00/.exec(trigger.textContent ?? "");
  return match?.[0] ?? "";
}

/** Opens a TimeSelect and picks the option shown as `label`, such as "18:00" or "Midnight". */
export async function chooseHour(user: UserEvent, trigger: HTMLElement, label: string): Promise<void> {
  await user.click(trigger);
  await user.click(screen.getByRole("option", { name: label }));
  await listClosed();
}

/** Closes the open TimeSelect with Escape and waits until its list has gone. */
export async function closeOptions(user: UserEvent): Promise<void> {
  await user.keyboard("{Escape}");
  await listClosed();
}

/**
 * Waits for the list to go and for React Aria's FocusScope to return focus to the trigger, which it does in an
 * animation frame; inside act, so that focus update doesn't land outside one.
 */
async function listClosed(): Promise<void> {
  await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}

/** The names of the open TimeSelect's options, and of those it disables. */
export function openOptions(): { readonly all: string[]; readonly disabled: string[] } {
  const options: HTMLElement[] = within(screen.getByRole("listbox")).getAllByRole("option");
  return {
    all: options.map((option: HTMLElement) => option.textContent ?? ""),
    disabled: options
      .filter((option: HTMLElement) => option.getAttribute("aria-disabled") === "true")
      .map((option: HTMLElement) => option.textContent ?? ""),
  };
}

/** The Court_Hours_Meter, a meter named "Court-hours" whose `data-tone` is normal, warning or error (R16.5). */
export function courtHoursMeter(): HTMLElement {
  return screen.getByRole("meter", { name: "Court-hours" });
}

export const TOO_MANY_COURT_HOURS: string = "Too many court-hours. Pick fewer courts or times.";

/**
 * Finds the innermost element whose text matches `pattern`, so a sentence still matches when part of it sits in its
 * own element (for example the hour in a <strong>).
 */
export function textMatcher(pattern: RegExp): (content: string, element: Element | null) => boolean {
  return (_content: string, element: Element | null): boolean => {
    if (element === null || !pattern.test(element.textContent ?? "")) return false;
    return !Array.from(element.children).some((child: Element) => pattern.test(child.textContent ?? ""));
  };
}

/** The text of every polite live region on the page: aria-live="polite" and role="status" (R16.4, R23.6). */
export function politeAnnouncements(): string {
  return Array.from(document.querySelectorAll('[aria-live="polite"], [role="status"]'))
    .map((region: Element) => region.textContent ?? "")
    .join("\n");
}

/** Fails unless `elements` appear in this order in the document. */
export function expectInDocumentOrder(elements: readonly HTMLElement[]): void {
  for (let i: number = 1; i < elements.length; i += 1) {
    const before: HTMLElement = elements[i - 1] as HTMLElement;
    const after: HTMLElement = elements[i] as HTMLElement;
    expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
}

/**
 * Makes the device's time zone `zone`, as `Intl.DateTimeFormat().resolvedOptions().timeZone` reports it, without
 * changing the process's TZ. Only formatters that resolve to the real device zone are changed, so a formatter made
 * with an explicit other zone still reports its own. Undo with jest.restoreAllMocks().
 */
export function stubDeviceTimeZone(zone: string): void {
  const realResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
  const deviceZone: string = realResolvedOptions.call(new Intl.DateTimeFormat()).timeZone;
  jest
    .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
    .mockImplementation(function resolvedOptions(this: Intl.DateTimeFormat): Intl.ResolvedDateTimeFormatOptions {
      const options: Intl.ResolvedDateTimeFormatOptions = realResolvedOptions.call(this);
      return options.timeZone === deviceZone ? { ...options, timeZone: zone } : options;
    });
}
