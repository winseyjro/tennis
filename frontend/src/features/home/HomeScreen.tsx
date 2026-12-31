// Home at /home (S10 R17, R18.5): whether alerts are on and for what, a one-tap pause, the week being watched, the
// latest alert with its booking links, and a card with a share button and a "Buy me a coffee" link (S15). The route's guard has already read the preferences, so a
// signed-in load makes only the three reads of R12.7 (preferences, the first notifications page and the courts).
//
// Pausing is optimistic (R17.2): the cache takes the new `active` at once and the PUT follows with the stored choices,
// so the switch never waits on the network; a save that still fails after its retries puts the old value back.
//
// Court_Hours comes in as a prop because the count belongs to the alerts model and features don't import each other
// (R5.8); app/homeRoute.tsx passes it in.
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  CourtView,
  NotificationSlot,
  NotificationView,
  PreferencesBody,
  PreferencesResponse,
} from "@tennis/api-contracts";
import { ChevronRight } from "lucide-react";
import { lazy, Suspense, useId, useState, type ReactElement } from "react";
import { useSearchParams } from "react-router";
import type { Api } from "../../lib/api/Api";
import { useApi } from "../../lib/api/ApiContext";
import { ApiError } from "../../lib/api/errors";
import { queryKeys, useCourts, useNotifications, usePreferences } from "../../lib/api/queries";
import { useAuth } from "../../lib/auth/AuthProvider";
import { formatDate, formatDateTime, isTodayOrLater } from "../../lib/format/london";
import { Alert } from "../../ui/Alert";
import { Button } from "../../ui/Button";
import { buttonClasses } from "../../ui/buttonStyles";
import { Card } from "../../ui/Card";
import { cx } from "../../ui/cx";
import { EmptyState } from "../../ui/EmptyState";
import { LinkButton } from "../../ui/LinkButton";
import { Skeleton } from "../../ui/Skeleton";
import { Switch } from "../../ui/Switch";
import { useToast } from "../../ui/Toast";
import { WeekHeatmap, type WatchedHour } from "../../ui/WeekHeatmap";

// Only an email's pause link opens the dialog, so its React Aria modal code (about 12 kB gzipped) loads then rather
// than in the Home route's first load, which has a 210 KB budget (R25.1).
const ConfirmDialog = lazy(async () => ({ default: (await import("../../ui/ConfirmDialog")).ConfirmDialog }));

export interface HomeScreenProps {
  /** The stored preferences' Court_Hours, counted the way the Alerts_Editor counts them. */
  readonly courtHours: (preferences: PreferencesResponse) => number;
}

const HEADING = "text-2xl font-bold text-ink";
const SECTION_HEADING = "text-lg font-semibold text-ink";

/** What a shared link opens: the landing page on the Prod_Origin, whose Open Graph tags make the preview (D40). */
const SHARE_URL = "https://courtping.net/";
/** Where the "Buy me a coffee" link goes (S15). The public footer holds its own copy: features don't import each other. */
const COFFEE_URL = "https://buymeacoffee.com/courtping";
/**
 * The only booking pages a link may lead to (R18.4): Better's, and since S12 the LTA Play court pages ClubSpark
 * venues book through (S12 D13). A template that resolves anywhere else gets no link.
 */
const BOOKING_SITES: readonly string[] = [
  "https://bookings.better.org.uk/",
  "https://www.lta.org.uk/play/book-a-tennis-court/courts/",
];
/** S07's NOTIFICATIONS_PAGE_SIZE: a first page this long may have more recent alerts behind it (RI2). */
const PAGE_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const COUNT_WINDOW_MS = 30 * DAY_MS;

/** The query parameter an email's "Pause alerts" link adds (R17.7). */
const PAUSE_PARAM = "pause";

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Every (day, hour) the stored windows cover, and the hours that have any, ascending, as the heatmap's rows. */
function watchedWeek(preferences: PreferencesResponse): { watched: WatchedHour[]; hours: number[] } {
  const watched: WatchedHour[] = [];
  const hours: Set<number> = new Set<number>();
  for (const window of preferences.dayTimeWindows) {
    for (let hour: number = window.hourStart; hour < window.hourEnd; hour += 1) {
      watched.push({ day: window.day, hour });
      hours.add(hour);
    }
  }
  return { watched, hours: [...hours].sort((a: number, b: number) => a - b) };
}

/**
 * "N alerts in the last 30 days" from the first page only (RI2). A full page whose oldest alert is still recent may
 * have more recent ones behind it, so it reads "20+" rather than fetching further pages.
 */
function recentCount(items: readonly NotificationView[], now: Date): string {
  const since: number = now.getTime() - COUNT_WINDOW_MS;
  const recent: number = items.filter((item: NotificationView) => Date.parse(item.sentAt) >= since).length;
  const oldest: NotificationView | undefined = items.at(-1);
  const more: boolean = items.length >= PAGE_SIZE && oldest !== undefined && Date.parse(oldest.sentAt) >= since;
  return `${more ? `${PAGE_SIZE}+` : String(recent)} ${recent === 1 && !more ? "alert" : "alerts"} in the last 30 days`;
}

function bookingUrl(court: CourtView | undefined, date: string): string | null {
  if (court === undefined) return null;
  const url: string = court.bookingUrlTemplate.replaceAll("{date}", date);
  // replaceAll leaves a template without {date} as it is, as ClubSpark's are (S12 design Q8).
  return BOOKING_SITES.some((site: string) => url.startsWith(site)) ? url : null;
}

function saveFailureMessage(error: unknown, active: boolean): string {
  const what: string = active ? "resumed" : "paused";
  if (error instanceof ApiError && error.status === 429) {
    return `CourtPing is busy, so alerts weren't ${what}. Try again in a moment.`;
  }
  return `Alerts weren't ${what}. Check your connection and try again.`;
}

export function HomeScreen({ courtHours }: HomeScreenProps): ReactElement {
  const preferences = usePreferences();
  // The guard waits for the preferences and sends a first-run user to /setup, so data is here unless the read failed.
  if (preferences.data) return <Home stored={preferences.data} courtHours={courtHours} />;
  return (
    <div className="flex flex-col gap-6">
      <h1 className={HEADING}>Home</h1>
      {preferences.isError && !preferences.isFetching ? (
        <Alert tone="danger" title="We couldn't load your alerts">
          <p>Check your connection and try again.</p>
          <Button variant="secondary" className="mt-3" onPress={() => void preferences.refetch()}>
            Retry
          </Button>
        </Alert>
      ) : (
        <div aria-busy="true">
          <span className="sr-only">Loading your alerts</span>
          <Skeleton className="h-48" />
        </div>
      )}
    </div>
  );
}

interface Save {
  readonly body: PreferencesBody;
  /** The cache's value before the optimistic update, put back if the save fails. */
  readonly previous: PreferencesResponse;
}

function Home({
  stored,
  courtHours,
}: {
  readonly stored: PreferencesResponse;
  readonly courtHours: (preferences: PreferencesResponse) => number;
}): ReactElement {
  const api: Api = useApi();
  const queryClient: QueryClient = useQueryClient();
  const toast = useToast();
  const courts = useCourts();
  const notifications = useNotifications();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const save = useMutation({
    // One at a time, in order, so two quick taps reach the server in the order they were made.
    scope: { id: "preferences" },
    mutationFn: ({ body }: Save) => api.savePreferences(body),
    onSuccess: (response: PreferencesResponse) => queryClient.setQueryData(queryKeys.preferences, response),
    onError: (error: unknown, { body, previous }: Save) => {
      queryClient.setQueryData(queryKeys.preferences, previous);
      toast.show({
        message: saveFailureMessage(error, body.active),
        tone: "error",
        action: { label: "Retry", onAction: () => setActive(body.active) },
      });
    },
  });

  function clearPauseParam(): void {
    if (!searchParams.has(PAUSE_PARAM)) return;
    setSearchParams(
      (current: URLSearchParams) => {
        const next: URLSearchParams = new URLSearchParams(current);
        next.delete(PAUSE_PARAM);
        return next;
      },
      { replace: true },
    );
  }

  function setActive(active: boolean): void {
    // Any answer to the pause question settles it, so resuming later doesn't bring the dialog back.
    clearPauseParam();
    const previous: PreferencesResponse | null | undefined = queryClient.getQueryData<PreferencesResponse | null>(
      queryKeys.preferences,
    );
    if (previous === null || previous === undefined || previous.active === active) return;
    // A read landing now would overwrite the optimistic value with the old one.
    void queryClient.cancelQueries({ queryKey: queryKeys.preferences });
    queryClient.setQueryData(queryKeys.preferences, { ...previous, active });
    save.mutate({ body: { courts: [...previous.courts], dayTimeWindows: [...previous.dayTimeWindows], active }, previous });
  }

  // Asked only while alerts are on; once paused there is nothing to confirm (R17.7).
  const askingToPause: boolean = searchParams.get(PAUSE_PARAM) === "1" && stored.active;
  // Kept mounted once shown, so closing it runs the dialog's own exit and focus return instead of unmounting it.
  const [dialogShown, setDialogShown] = useState<boolean>(false);
  if (askingToPause && !dialogShown) setDialogShown(true);
  const newest: NotificationView | undefined = notifications.data?.pages[0]?.items[0];

  return (
    <div className="flex flex-col gap-6">
      <h1 className={HEADING}>Home</h1>

      {newest?.deliveryStatus === "bounced" && user !== null && (
        <Alert tone="warning" title={`Alert emails to ${user.email} are bouncing.`}>
          <p>Check that this address can receive email.</p>
        </Alert>
      )}

      <StatusCard
        stored={stored}
        courtHours={courtHours(stored)}
        courts={courts.data?.courts}
        onActiveChange={setActive}
      />

      <Week stored={stored} />

      <LatestAlert notifications={notifications} courts={courts.data?.courts ?? []} />

      <Share />

      {dialogShown && (
        <Suspense fallback={null}>
          <ConfirmDialog
            isOpen={askingToPause}
            title="Pause alerts?"
            confirmLabel="Pause alerts"
            cancelLabel="Keep alerts on"
            onConfirm={() => setActive(false)}
            onCancel={clearPauseParam}
          >
            You won't get alert emails until you resume. Your choices are saved.
          </ConfirmDialog>
        </Suspense>
      )}
    </div>
  );
}

function StatusCard({
  stored,
  courtHours,
  courts,
  onActiveChange,
}: {
  readonly stored: PreferencesResponse;
  readonly courtHours: number;
  /** The catalogue, or undefined while it loads or when it couldn't be read: the card then leaves out the names. */
  readonly courts: readonly CourtView[] | undefined;
  readonly onActiveChange: (active: boolean) => void;
}): ReactElement {
  const headingId: string = useId();
  const on: boolean = stored.active;
  const names: string[] | undefined =
    courts === undefined
      ? undefined
      : stored.courts.map((id: string) => courts.find((court: CourtView) => court.id === id)?.name ?? id);
  return (
    <Card
      as="section"
      aria-labelledby={headingId}
      data-tone={on ? "on" : "paused"}
      className={cx(
        "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 border-2",
        on ? "border-grass" : "border-dashed border-control-border bg-canvas",
      )}
    >
      <div className="col-start-1 row-start-1 flex flex-col gap-1">
        <h2 id={headingId} className={cx("text-xl font-bold", on ? "text-grass" : "text-ink")}>
          {on ? "Alerts on" : "Alerts paused"}
        </h2>
        {/* RI1: the stored preferences carry no time, so the card can't say how long alerts have been paused. */}
        {!on && <p className="text-ink">Your choices are saved.</p>}
      </div>
      <Switch isSelected={on} onChange={onActiveChange} className="col-start-2 row-start-1">
        <span className="sr-only">Alerts</span>
      </Switch>
      <div className="col-span-2 flex flex-col gap-1">
        <p className="text-ink">
          {plural(stored.courts.length, "court", "courts")}
          <span aria-hidden="true"> · </span>
          <span className="sr-only">, </span>
          {plural(courtHours, "court-hour", "court-hours")}
        </p>
        {names !== undefined && <p className="text-ink-muted">{names.join(", ")}</p>}
      </div>
      <div className="col-span-2 flex flex-wrap gap-2">
        {!on && <Button onPress={() => onActiveChange(true)}>Resume</Button>}
        <LinkButton href="/alerts" variant="secondary">
          Edit alerts
        </LinkButton>
      </div>
    </Card>
  );
}

function Week({ stored }: { readonly stored: PreferencesResponse }): ReactElement {
  const { watched, hours } = watchedWeek(stored);
  return (
    <section>
      <WeekHeatmap caption="Your week" hours={hours} watched={watched} />
    </section>
  );
}

function LatestAlert({
  notifications,
  courts,
}: {
  readonly notifications: ReturnType<typeof useNotifications>;
  readonly courts: readonly CourtView[];
}): ReactElement {
  const headingId: string = useId();
  const now: Date = new Date();
  const items: readonly NotificationView[] | undefined = notifications.data?.pages[0]?.items;
  const newest: NotificationView | undefined = items?.[0];

  let body: ReactElement;
  if (items === undefined) {
    body =
      notifications.isError && !notifications.isFetching ? (
        <Alert tone="danger" title="We couldn't load your alerts">
          <p>Check your connection and try again.</p>
          <Button variant="secondary" className="mt-3" onPress={() => void notifications.refetch()}>
            Retry
          </Button>
        </Alert>
      ) : (
        <div aria-busy="true">
          <span className="sr-only">Loading your latest alert</span>
          <Skeleton className="h-32" />
        </div>
      );
  } else if (newest === undefined) {
    body = (
      <EmptyState title="No alerts yet" headingLevel={3}>
        When a court you watch opens up at one of your times, we'll email you and it shows up here.
      </EmptyState>
    );
  } else {
    body = <LatestCard notification={newest} courts={courts} now={now} />;
  }

  return (
    <div className="flex flex-col gap-3">
      {items !== undefined && items.length > 0 && <p className="font-semibold text-ink">{recentCount(items, now)}</p>}
      <section aria-labelledby={headingId} className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id={headingId} className={SECTION_HEADING}>
            Latest alert
          </h2>
          <LinkButton href="/history" variant="ghost" className="text-sm">
            See all
          </LinkButton>
        </div>
        {body}
      </section>
    </div>
  );
}

function LatestCard({
  notification,
  courts,
  now,
}: {
  readonly notification: NotificationView;
  readonly courts: readonly CourtView[];
  readonly now: Date;
}): ReactElement {
  const count: number = notification.slotCount;
  return (
    <Card className="flex flex-col gap-3">
      <p className="font-semibold text-ink">
        <time dateTime={notification.sentAt}>{formatDateTime(new Date(notification.sentAt))}</time>
        <span aria-hidden="true"> · </span>
        <span className="sr-only">, </span>
        {plural(count, "slot", "slots")}
      </p>
      <ul className="flex flex-col divide-y divide-line">
        {notification.slots.map((slot: NotificationSlot) => (
          <SlotRow
            key={`${slot.courtId} ${slot.date} ${slot.startTime}`}
            slot={slot}
            court={courts.find((court: CourtView) => court.id === slot.courtId)}
            now={now}
          />
        ))}
      </ul>
    </Card>
  );
}

function SlotRow({
  slot,
  court,
  now,
}: {
  readonly slot: NotificationSlot;
  readonly court: CourtView | undefined;
  readonly now: Date;
}): ReactElement {
  const name: string = court?.name ?? slot.courtId;
  const date: string = formatDate(slot.date);
  const url: string | null = isTodayOrLater(slot.date, now) ? bookingUrl(court, slot.date) : null;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="text-ink">
        {name}, <time dateTime={slot.date}>{date}</time>, <time dateTime={slot.startTime}>{slot.startTime}</time>
      </span>
      {url !== null && (
        // A plain anchor, as History's: the booking site is another origin, so the app's router has no part in it.
        <a
          href={url}
          target="_blank"
          // A new tab gets no window.opener and no Referer, so the booking site can't script or track this page.
          rel="noopener noreferrer"
          className={buttonClasses("secondary", "text-sm")}
        >
          Book on {court?.providerName}
          <span className="sr-only">
            {" "}
            for {slot.startTime} on {date} at {name} (opens in a new tab)
          </span>
          <ChevronRight aria-hidden="true" className="size-4" />
        </a>
      )}
    </li>
  );
}

function Share(): ReactElement {
  const toast = useToast();
  // Phones have the Web Share API and show the system share sheet; elsewhere the button copies the link (D40).
  const canShare: boolean = "share" in navigator;

  async function share(): Promise<void> {
    if (canShare) {
      try {
        await navigator.share({ title: "CourtPing", text: "London tennis court alerts", url: SHARE_URL });
      } catch {
        // Closing the share sheet rejects too; either way there is nothing to tell the user.
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(SHARE_URL);
      toast.show({ message: "Link copied", tone: "success" });
    } catch {
      toast.show({ message: `Couldn't copy the link. It's ${SHARE_URL}`, tone: "error" });
    }
  }

  return (
    // The card's two ways to help CourtPing: tell a friend, or buy a coffee (S15 D5). One card with a row each keeps
    // every prompt beside its own control.
    <Card className="flex flex-col gap-3">
      {/* No flex-wrap: on a narrow phone the button wrapped under the text. The text (min-w-0) wraps within itself
          instead, and the wrapper keeps the button at its natural width. */}
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 font-semibold text-ink">Know someone who plays?</p>
        <div className="shrink-0 whitespace-nowrap">
          <Button variant="secondary" onPress={() => void share()}>
            {canShare ? "Share CourtPing" : "Copy link"}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <p className="font-semibold text-ink">Like CourtPing?</p>
        {/* A plain anchor, as the booking links (S15 D1): another origin, so the router has no part in it. A new tab
            gets no window.opener and no Referer. */}
        <a href={COFFEE_URL} target="_blank" rel="noopener noreferrer" className={buttonClasses("secondary")}>
          Buy me a coffee<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    </Card>
  );
}
