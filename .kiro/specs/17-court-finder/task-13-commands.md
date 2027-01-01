# Task 13 commands: check the seven New_Courts live (USER-RUN)

Prepared by the Agent in task 12.3. The Agent does not run these: they call Better live (R14.3).

## What the app sends

From `backend/src/adapters/booking-providers/better/BetterApiClient.ts`:

- `GET https://better-admin.org.uk/api/activities/venue/{venueSlug}/activity/{activitySlug}/v2/times?date=YYYY-MM-DD`
- Headers: `Accept: application/json`, `Origin: https://bookings.better.org.uk`,
  `Referer: https://bookings.better.org.uk/`, `User-Agent: Mozilla/5.0 (compatible; TennisCourtNotifier/1.0)`
- Timeout 10 s. A 422 with `errors.date` means "date not released yet" (only expected for today + 6, which these
  commands don't request).

## Run

Needs `curl` and `jq`. Paste into a zsh session. One request per second: 7 courts x 6 days = 42 requests, about 45 s.
Dates are London dates, today to today + 5 (macOS `date -v`).

```zsh
# One curl per request, with the app's headers. Prints: court, date, HTTP status, BOOK slot count, largest spaces.
bt() {  # usage: bt <venueSlug> <activitySlug>
  for i in 0 1 2 3 4 5; do
    d=$(TZ=Europe/London date -v+${i}d +%F)
    f="/tmp/better-$1-$2-$d.json"
    code=$(curl -sS -m 10 -o "$f" -w '%{http_code}' \
      -H 'Accept: application/json' \
      -H 'Origin: https://bookings.better.org.uk' \
      -H 'Referer: https://bookings.better.org.uk/' \
      -H 'User-Agent: Mozilla/5.0 (compatible; TennisCourtNotifier/1.0)' \
      "https://better-admin.org.uk/api/activities/venue/$1/activity/$2/v2/times?date=$d")
    sum=$(jq -c '[.data[]? | select(.action_to_show.status=="BOOK")] | {book: length, maxSpaces: (map(.spaces) | max), dates: (map(.date) | unique)}' "$f" 2>/dev/null || echo 'not JSON')
    echo "$1/$2 $d HTTP $code $sum"
    sleep 1
  done
}

bt islington-tennis-centre tennis-court-indoor                     # islington-indoor-tennis, courtCount 6
bt lee-valley-hockey-and-tennis-centre tennis-court-indoor         # lee-valley-indoor-tennis, courtCount 4
bt islington-tennis-centre rosemary-gardens-tennis                 # rosemary-gardens-tennis, courtCount 2
bt gunnersbury-park-sports-hub tennis-court-outdoor                # gunnersbury-park-tennis, courtCount 8
bt lee-valley-hockey-and-tennis-centre tennis-court-outdoor        # lee-valley-outdoor-tennis, courtCount 6
bt whitton-sports-and-fitness-centre tennis-court-outdoor          # whitton-tennis, courtCount 3
bt hackney-parks tennis-court-outdoor                              # haggerston-tennis, courtCount 3
```

Raw responses are kept in `/tmp/better-<venue>-<activity>-<date>.json` for a closer look, for example
`jq '.data[0]' /tmp/better-hackney-parks-tennis-court-outdoor-$(date +%F).json`.

## What to look for, for each court

| Court | Venue / activity | `courtCount` |
| --- | --- | --- |
| islington-indoor-tennis | islington-tennis-centre / tennis-court-indoor | 6 |
| lee-valley-indoor-tennis | lee-valley-hockey-and-tennis-centre / tennis-court-indoor | 4 |
| rosemary-gardens-tennis | islington-tennis-centre / rosemary-gardens-tennis | 2 |
| gunnersbury-park-tennis | gunnersbury-park-sports-hub / tennis-court-outdoor | 8 |
| lee-valley-outdoor-tennis | lee-valley-hockey-and-tennis-centre / tennis-court-outdoor | 6 |
| whitton-tennis | whitton-sports-and-fitness-centre / tennis-court-outdoor | 3 |
| haggerston-tennis | hackney-parks / tennis-court-outdoor | 3 |

1. **Status.** HTTP 200 on all six days. A 404 means a wrong slug (leave the court out and say why). A 422, 403 or 429
   is worth pasting verbatim. A 422 for a day within today to today + 5 would be new.
2. **Shape.** The body is JSON `{"data":[ ... ]}`. Each entry has `starts_at.format_24_hour` (HH:mm), `action_to_show.status`
   (`BOOK`, `FULL`, or null/absent), `spaces` (integer), `price.formatted_amount` (string) and `date`. A different shape
   (no `data`, `data` not an array, missing fields) fails the app's parser, so paste one entry.
3. **Dates.** Every entry's `date` equals the requested day. The `dates` list in the summary should be that one day, or
   empty when the day has no `BOOK` slot. Any other date means the API changed.
4. **BOOK slots.** At least one `BOOK` slot (`book` > 0) on at least one of the six days. Haggerston may have none on
   some days; one day with slots is enough. A court with none all week is left out of the Catalogue, with the reason
   recorded.
5. **Court count.** `maxSpaces` over the week is at most the court's `courtCount` in the table. If `maxSpaces` is higher,
   `courtCount` is too low and the Agent corrects it. A `maxSpaces` far below `courtCount` on every day is only a note
   (courts may be booked out), not a failure.
6. **Same venue, two activities.** The two Lee Valley courts and the two Islington courts share a venue slug but have
   different activity slugs; check that each returns its own slots (Indoor and Outdoor should not give identical lists).

Paste the lines the function prints (status, `book`, `maxSpaces` per court and day). The Agent then checks R14.3 and
builds one booking link per court from `bookingUrlTemplate`, with a date that has slots, for you to open in a browser.
