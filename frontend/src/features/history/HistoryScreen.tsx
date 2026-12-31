// History at /history (S10 R18): the alert emails sent, newest first, under London day headings, with a booking link
// for every slot still to come. Pages load only when "Load more" is pressed (R18.7, D13), so the page never grows or
// fetches behind the user's back. Every date and time goes through lib/format/london.ts, so the screen reads the same
// on a device in any time zone (R18.8).
import type { CourtView, NotificationSlot, NotificationView } from "@tennis/api-contracts";
import { ChevronRight } from "lucide-react";
import { useId, type ReactElement } from "react";
import { useCourts, useNotifications } from "../../lib/api/queries";
import { useAuth } from "../../lib/auth/AuthProvider";
import { formatDate, formatDayHeading, formatTime, isTodayOrLater, londonDate } from "../../lib/format/london";
import { Alert } from "../../ui/Alert";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { buttonClasses } from "../../ui/buttonStyles";
import { Card } from "../../ui/Card";
import { EmptyState } from "../../ui/EmptyState";
import { Skeleton } from "../../ui/Skeleton";

const HEADING = "text-2xl font-bold text-ink";

/**
 * The only booking pages a link may lead to (R18.4): Better's, and since S12 the LTA Play court pages ClubSpark
 * venues book through (S12 D13). A template that resolves anywhere else gets no link.
 */
const BOOKING_SITES: readonly string[] = [
  "https://bookings.better.org.uk/",
  "https://www.lta.org.uk/play/book-a-tennis-court/courts/",
];

/** A day heading's notifications, in the order the API sent them. */
interface Day {
  readonly date: string;
  readonly notifications: readonly NotificationView[];
}

/** Groups by London send date. Pages are joined first, so a day split across two pages keeps one heading. */
function byDay(notifications: readonly NotificationView[]): Day[] {
  const days: { date: string; notifications: NotificationView[] }[] = [];
  for (const notification of notifications) {
    const date: string = londonDate(new Date(notification.sentAt));
    const last = days.at(-1);
    if (last !== undefined && last.date === date) last.notifications.push(notification);
    else days.push({ date, notifications: [notification] });
  }
  return days;
}

/** The slots of one notification by court, courts in the order their first slot appears. */
function byCourt(slots: readonly NotificationSlot[]): Map<string, NotificationSlot[]> {
  const courts: Map<string, NotificationSlot[]> = new Map<string, NotificationSlot[]>();
  for (const slot of slots) {
    const list: NotificationSlot[] | undefined = courts.get(slot.courtId);
    if (list === undefined) courts.set(slot.courtId, [slot]);
    else list.push(slot);
  }
  return courts;
}

function bookingUrl(court: CourtView | undefined, date: string): string | null {
  if (court === undefined) return null;
  const url: string = court.bookingUrlTemplate.replaceAll("{date}", date);
  // replaceAll leaves a template without {date} as it is, as ClubSpark's are (S12 design Q8).
  return BOOKING_SITES.some((site: string) => url.startsWith(site)) ? url : null;
}

/** True when the device isn't on UK time, so the screen says which clock its times use. */
function deviceOutsideLondon(): boolean {
  return Intl.DateTimeFormat().resolvedOptions().timeZone !== "Europe/London";
}

export function HistoryScreen(): ReactElement {
  const notifications = useNotifications();
  const courts = useCourts();
  const { user } = useAuth();

  const items: NotificationView[] = notifications.data?.pages.flatMap((page) => page.items) ?? [];
  // Without the catalogue the cards can't name their courts; a failed read still shows them, by court ID and with no
  // booking links, rather than hiding the history.
  const catalogueSettled: boolean = courts.data !== undefined || (courts.isError && !courts.isFetching);
  const newest: NotificationView | undefined = items[0];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className={HEADING}>History</h1>
        {deviceOutsideLondon() && <p className="text-sm text-ink-muted">Times are UK time.</p>}
      </div>

      {newest?.deliveryStatus === "bounced" && user !== null && (
        <Alert tone="warning" title={`Alert emails to ${user.email} are bouncing.`}>
          <p>Check that this address can receive email.</p>
        </Alert>
      )}

      {notifications.data === undefined || !catalogueSettled ? (
        notifications.isError && !notifications.isFetching ? (
          <Alert tone="danger" title="We couldn't load your history">
            <p>Check your connection and try again.</p>
            <Button variant="secondary" className="mt-3" onPress={() => void notifications.refetch()}>
              Retry
            </Button>
          </Alert>
        ) : (
          <div aria-busy="true" className="flex flex-col gap-3">
            <span className="sr-only">Loading your history</span>
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
          </div>
        )
      ) : items.length === 0 ? (
        <EmptyState title="No alerts yet">
          When a court you watch opens up at one of your times, the email we send you shows up here.
        </EmptyState>
      ) : (
        <History items={items} courts={courts.data?.courts ?? []} />
      )}

      {notifications.isFetchNextPageError && (
        <Alert tone="danger" title="We couldn't load more">
          <p>Check your connection and try again.</p>
        </Alert>
      )}

      {notifications.hasNextPage && catalogueSettled && (
        <Button
          variant="secondary"
          className="self-center"
          isPending={notifications.isFetchingNextPage}
          onPress={() => void notifications.fetchNextPage()}
        >
          Load more
        </Button>
      )}
    </div>
  );
}

function History({
  items,
  courts,
}: {
  readonly items: readonly NotificationView[];
  readonly courts: readonly CourtView[];
}): ReactElement {
  const now: Date = new Date();
  const catalogue: ReadonlyMap<string, CourtView> = new Map(courts.map((court: CourtView) => [court.id, court]));
  return (
    <div className="flex flex-col gap-8">
      {byDay(items).map((day: Day) => (
        <section key={day.date} className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-ink">{formatDayHeading(day.date, now)}</h2>
          {day.notifications.map((notification: NotificationView, index: number) => (
            <NotificationCard
              key={`${notification.sentAt} ${index}`}
              notification={notification}
              catalogue={catalogue}
              now={now}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function DeliveryStatus({ status }: { readonly status: NotificationView["deliveryStatus"] }): ReactElement {
  switch (status) {
    case "sent":
      return <span className="text-sm text-ink-muted">Sent</span>;
    case "failed":
      return <Badge tone="warning">Not delivered</Badge>;
    case "bounced":
      return <Badge tone="danger">Bounced</Badge>;
  }
}

function NotificationCard({
  notification,
  catalogue,
  now,
}: {
  readonly notification: NotificationView;
  readonly catalogue: ReadonlyMap<string, CourtView>;
  readonly now: Date;
}): ReactElement {
  const sentAt: Date = new Date(notification.sentAt);
  const count: number = notification.slotCount;
  return (
    <Card as="article" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-ink">
          <time dateTime={notification.sentAt}>{formatTime(sentAt)}</time>
          <span aria-hidden="true"> · </span>
          <span className="sr-only">, </span>
          {count} {count === 1 ? "slot" : "slots"}
        </p>
        <DeliveryStatus status={notification.deliveryStatus} />
      </div>
      {[...byCourt(notification.slots)].map(([courtId, slots]: [string, NotificationSlot[]]) => (
        <CourtSlots key={courtId} court={catalogue.get(courtId)} courtId={courtId} slots={slots} now={now} />
      ))}
    </Card>
  );
}

function CourtSlots({
  court,
  courtId,
  slots,
  now,
}: {
  readonly court: CourtView | undefined;
  readonly courtId: string;
  readonly slots: readonly NotificationSlot[];
  readonly now: Date;
}): ReactElement {
  const labelId: string = useId();
  const name: string = court?.name ?? courtId;
  return (
    <div className="flex flex-col gap-2">
      <p id={labelId} className="font-semibold text-ink">
        {name}
      </p>
      <ul aria-labelledby={labelId} className="flex flex-col divide-y divide-line">
        {slots.map((slot: NotificationSlot) => {
          const url: string | null = isTodayOrLater(slot.date, now) ? bookingUrl(court, slot.date) : null;
          const date: string = formatDate(slot.date);
          return (
            <li
              key={`${slot.date} ${slot.startTime}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="text-ink">
                <time dateTime={slot.date}>{date}</time>, <time dateTime={slot.startTime}>{slot.startTime}</time>
              </span>
              {url !== null && (
                // A plain anchor: the app's router would treat this absolute URL as an in-app path.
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
        })}
      </ul>
    </div>
  );
}
