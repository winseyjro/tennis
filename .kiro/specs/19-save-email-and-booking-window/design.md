# Design Document: 19-save-email-and-booking-window
> **Status:** draft 2, gate 1 answered on 2027-01-02: Q1, Q2, Q3, Q4, Q6 and Q7 are the recommended answers; Q5 is
> settled by task 1. Draft 1 text follows. Two pieces of work in one spec, as you asked. Part A emails the user's free courts
> after every preference save. Part B makes the worker ask Better only for dates a guest can book, and corrects the
> copy that says otherwise. The two parts share no code, so Part B can ship without Part A. Gate 1 questions are in
> [Open questions](#open-questions-gate-1), each with a recommended answer that `requirements.md` and `tasks.md` are
> already written from.
## Overview
### Part A: an email after every save
S14 sends one welcome email, on a user's first save. Every later save (new courts, new times, resume) sends nothing.
The user has to wait for a slot to open, or open the site, to learn what is free at their new choices.
After Part A, a later save with alerts on, and with different choices from the last save, queues one "alerts saved"
email. It lists the courts free now at the user's current choices, or says none are. It uses the S14 path end to end:
the subscription-sync handler queues a `UserNotificationQueue` message with `kind: "saved"`, and the Notifier sends it
with a new `SendSavedEmail` use case. No new Lambda, queue, table, grant or environment variable.
### Part B: the booking window
You said Better lets people who aren't logged in book 5 days ahead and people who are logged in book 7, so the 22:00
run is pointless and the copy is wrong. I checked both against the code, Better's own pages and Better's live API on
2027-01-02. The short answer: **the 5-and-7 figures are right, and the copy is wrong, but the 22:00 run is probably
not pointless.** The waste is somewhere else: every daytime run asks for a date that cannot be booked yet.
| Claim | Finding | Evidence |
|---|---|---|
| Not logged in, Better shows 5 days ahead | **True.** A guest sees today and the next 5 dates (6 dates) during the day. | Live, Sat 2027-01-02 09:05–09:10 GMT: all 10 catalogue courts answered `today + 5` (Thu 7 Jan) with 200 and 4–16 entries, and `today + 6` (Fri 8 Jan) with 422 "The date should be within the valid days you are able to view". The `/dates` endpoint listed 6 dates, 2 to 7 Jan. Better's FAQ says non-members book 5 days ahead; the Lee Valley page says "five days in advance". |
| Logged in, 7 days ahead | **True for members, not shown for a free account.** Better's FAQ gives members 7 days, starting at 10pm for most activities, and non-members 5. Whether a free logged-in account gets 7 isn't stated anywhere I found. | [Better FAQ](https://www.better.org.uk/faqs/articles/how-far-in-advance-can-i-make-a-booking) (non-members 5 days; members 7, from 10 pm for "other activities"). ARCHITECTURE.md line 224 already says "members 7, non-members 5". |
| Our code asks for dates a guest can't book | **True.** Every Better court has `daysAhead: 6`, so each run fetches 7 dates. The 7th (`today + 6`) is a 422 from London midnight until the release. The client turns that 422 into "no slots" (S02 D32), so nothing breaks, but the request is wasted: 10 of 70 per run. | `courts.ts` (`daysAhead: 6`), `CheckCourtAvailability.ts:75`, live 422s above, S02 task 13.1 (422 at 20:31 on 26 Dec), S05 task 2 attempt 3 (422 at 18:49 on 27 Dec). |
| The 22:00 run does nothing for guests | **False (H2 confirmed from the dev worker's logs, 2027-01-02).** A guest gets one new date at 22:00. On 31 Dec every court's 21:45 run wrote 0 new slots and its 22:00 run wrote 4 to 15 (Highbury 47 fetched and 0 written, then 58 and 11); later runs wrote 0 to 2. 27 Dec: 13 to 15 written at 22:00. 30 Dec: 8 to 14 at the first run after 21:45. The worker sends no login, so this is the guest view. Earlier reasoning, kept for the record:  The logs show `today + 6` changing state in the evening: a 422 at 18:49 and 20:31, then entries with a `null` status from 21:00 to 21:57 (60 parse errors on 27 Dec, S06 D11), then none after 22:00. That fits "a guest gets one new date at 22:00, which is 5 days ahead by the next morning". No recorded response shows `today + 6` with `BOOK` entries after 22:00, so task 1 captures one. | S06 D11, `SOFTWARE_ARCHITECTURE.md` §"Better entries that can't be booked yet", S02 tasks 13.3. |
| The website copy is wrong | **True.** The FAQ says courts "release the next day's slots at 10pm". Under any reading, the newest date opening at 22:00 is 5 or 6 days out, not the next day. Same claim in SPEC.md line 11, ARCHITECTURE.md lines 225–226, and "up to 6 days ahead" in SPEC.md FR1 and ARCHITECTURE.md line 207. | `landing.ts:184`, those files. |
The two explanations for what the 22:00 release does:
- **H1, your reading:** a guest's window is a fixed `today` to `today + 5`, and only a member sees the 22:00 date. Then
  `ReleaseWindow`, the `today + 6` fetch and the 22:00 copy are all dead weight.
- **H2, the logs' reading:** a guest's window is `today` to `today + 5` from 00:00, and gains `today + 6` at 22:00.
  Next morning that date is `today + 5`, which is why Better says "5 days". Then the 22:00 run fetches the one new
  date, and it is the run that matters most for the "10pm release" the product is built around.
Task 1 decides between them with one evening's capture. The tasks branch on the result (D1).
## Open questions (gate 1, answered: all as recommended except Q5, which task 1 settles)
Each has a recommended answer. `requirements.md` and `tasks.md` assume the recommended answer, except Q5, which task 1
settles.
| Q | Question | Recommended answer and why |
|---|---|---|
| Q1 | **Which saves send the email?** (a) every save with alerts on whose choices differ from the previous save; (b) every save with alerts on, even an identical one; (c) also a pause. | **(a).** "Every save" in practice: the Alerts screen disables Save until something changes, so (a) covers every save the UI can make, plus resume. It also makes an identical `PUT` (a script, a retry) send nothing, which is the only cheap limit on repeat emails without new state. A pause (c) would email courts free for someone who just turned alerts off, so no. |
| Q2 | **Record saved emails in NotificationHistory?** (a) no; (b) yes, when they list courts, as the welcome does. | **Amended by task 14 (2027-01-02, user decision): (b).** In the first dev test saved emails didn't show in History or Home's latest alert, so the user chose to record them, count them towards the cap, and accept that AP-07 then skips an alert for the same slot set. Original reasoning for (a), now superseded:  Recording would add one "alert" to Home's "N alerts in the last 30 days" per save. It would also make AP-07 compare later alerts with the saved email's set, which hides a slot that re-opens within that set (S06 §8 Q7's gap) more often, and count each save against the 20-a-day cap. Not recording leaves alerts, History and the cap exactly as they are. |
| Q3 | **Does the daily cap apply to saved emails?** | **No, not as a block (no AP-11 read).** They're user-triggered. Since task 14 they are recorded, so a saved email with slots still counts towards the cap for later alerts, because the cap counts `sent` items. The bound is Q1 (a), the API's throttle (2 requests a second stage-wide) and the user having to be signed in. The cost is in D7. |
| Q4 | **Change the frontend toast?** "Saved" on Alerts and "We'll email you when a court opens up" on Setup don't mention the new email. | **No change** (S14 Q5 said the same). Say so if you want "Saved. We'll email you what's free now." |
| Q5 | **What does the 22:00 release do for guests (H1 or H2)?** | **H2**, from the worker logs (see the findings table). Task 1's live captures now only confirm the release minute. |
| Q6 | **When does the extra date start being fetched?** | **22:00 London.** The `null`-status entries before 22:00 can't be booked (S06 D1), so fetching earlier finds nothing. If task 1 sees a `BOOK` entry earlier, use that minute. |
| Q7 | **Add a line about members to the FAQ?** | **Yes**, one sentence: members can book 2 days earlier than the public, and CourtPing doesn't see those days. It answers the question this spec started from. |
## Scope
### Part A
- **Trigger.** `createSubscriptionSyncHandler` also queues a `kind: "saved"` message for a MODIFY record whose
  NewImage has `active` true, whose OldImage differs in courts, windows or `active`, and which is under 15 minutes old
  (D4, D5). Best effort, like the welcome.
- **Decoder.** `decodePreferencesChange` also returns `previous` (the decoded OldImage, or null).
- **Domain.** `Preferences.sameChoicesAs(other)`.
- **Message.** `NotificationKind` gains `"saved"`. `enqueueWelcome` becomes `enqueueKind(userId, kind)`; `QueueWelcome`
  stays for the welcome and a sibling `QueueSavedEmail` is added (D6).
- **Notifier.** `kind: "saved"` goes to a new `SendSavedEmail`. The current-slots step S14 put inside
  `SendWelcomeEmail` moves to a shared function so both use it (D8).
- **Email.** `EmailComposer.composeSaved`, two forms.
- **Docs:** SPEC.md FR3, DATA_MODEL.md §4, INFRASTRUCTURE.md §6.4, README.md, SPEC_IMPLEMENTATION_PLAN.md.
### Part B
- **Evidence** (task 1): one evening of guest-side captures, and the result recorded in this spec.
- **Catalogue.** Better courts get `daysAhead: 5` and a new `extraDayFrom: "22:00"` (D2).
- **Date list.** A domain function `datesToCheck(court, now)` replaces `LondonDate.today(now).next(daysAhead + 1)` in
  `CheckCourtAvailability` (D3).
- **Copy.** The landing FAQ, SPEC.md, ARCHITECTURE.md, README.md, INFRASTRUCTURE.md, DATA_MODEL.md,
  SOFTWARE_ARCHITECTURE.md and the code comments that state the window or the release.
- **Dev deploy** of `TennisDev-App` for both parts, then evidence (tasks 11 and 12).
## Out of scope
- **Logging in to Better.** CourtPing only ever sees the guest window. Logging in would use a member's credentials,
  which `BETTER_TOS_ANALYSIS.md` rules out.
- **Members' two extra days.** They are invisible to a guest. The FAQ says so (Q7); nothing tries to reach them.
- **Schedule changes under H2.** `Every15Minutes` and `ReleaseWindow` stay. The 22:05 extra run costs 70 requests a
  day; task 1 records how soon after 22:00 the date appears, and any trim of `ReleaseWindow` is a later spec.
- **`DAYS_NOTIFIED` in `wantedOpenSlots.ts`** stays 7. It reads stored slots (DynamoDB), not Better, and after 22:00
  `today + 6` holds slots.
- **ClubSpark.** Its five courts are withheld and keep their own window fields (S12). `datesToCheck` treats a court
  without `extraDayFrom` as before.
- **A save-email rate limit beyond Q1 (a).** See D7.
- **Frontend changes** other than the FAQ text (Q4).
- **Prod stacks** and `legacy/`.
## Must not change
- **Alerts.** The stream handler, AP-04, `NotifyUser`, AP-07's set equality, the daily cap and the alert email byte for
  byte (existing golden files). NotificationHistory, UserPreferences and CourtSubscription: tables, keys, items.
- **The welcome.** Its trigger, use case, text and golden files. An INSERT still queues exactly the welcome.
- **Slot-opened and welcome message bodies**, byte for byte: `{"userId":"…"}` and `{"userId":"…","kind":"welcome"}`.
- **The subscription sync's result and failure rules** (S07 R13.5: no UserPreferences grant on the sync function).
- **The Better client's 422 rule** (S02 D32). It stays as a safety net: a date that opens later than expected is still
  zero slots, not a failure.
- **Storage of slots.** `CheckCourtAvailability` still closes a stored open slot that a fetched date no longer lists
  (D20), and closes nothing for a date it didn't fetch (D3 explains why that is safe).
- **Construct IDs, logical IDs, IAM, and event source mappings.** Part A adds no resource.
- **`SEND_INTERVAL_MS`, `PacedEmailSender`, the schedules (under H2), `frontend/` apart from one text string.**
## References
- S14 `design.md` (the welcome path this extends: D1–D11), S06 D1, D11, D17; S02 D32; S05 D20, D23; S12 D5.
- SPEC.md FR1, FR3; ARCHITECTURE.md lines 83, 207, 224–226; DATA_MODEL.md §4 (AP-04 to AP-08, AP-12, AP-13).
- Better FAQ: [How far in advance can I make a booking?](https://www.better.org.uk/faqs/articles/how-far-in-advance-can-i-make-a-booking)
  and [Lee Valley pay and play](https://www.better.org.uk/leisure-centre/lee-valley/hockey-and-tennis-centre/tennis/pay-and-play).
  Content was rephrased for compliance with licensing restrictions.
## Spec conflicts to resolve at gate 1
| Where | Says | S19 changes it to |
|---|---|---|
| SPEC.md FR3, last line | "Later saves, pauses and resumes send none" | A later save with alerts on and changed choices sends one "alerts saved" email. A pause sends none. |
| S14 design Q1 and "Out of scope" | "Only on first save"; "Emails on later saves" out of scope | Superseded by S19 Q1, by your request. S14's text stays as history, with an amendment note. |
| S14 `createSubscriptionSyncHandler` tests | "not queued for a MODIFY" | Split: a MODIFY with changed choices and alerts on queues `saved`; the other MODIFY cases still queue nothing. |
| SPEC.md FR1, "Check up to 6 days ahead", "Extra poll at 22:00 and 22:05" | 6 days ahead; the extra poll's purpose unstated | Under H2: 5 days ahead, 6 from 22:00; the 22:00 and 22:05 polls catch the newest date. |
| SPEC.md "Performance": "10 courts × 7 dates" | 7 dates | 6 dates, 7 from 22:00 |
## Confirmed facts
Checked on 2027-01-02 against the code, the live API and Better's pages. Task 1 re-checks the code rows.
| Fact | Source |
|---|---|
| All 10 catalogue courts have `daysAhead: 6`, so `CheckCourtAvailability` fetches `today` to `today + 6`, 7 dates, in parallel. | `courts.ts`, `CheckCourtAvailability.ts:75` |
| A 422 with a non-empty `errors.date` list becomes zero slots, and zero fetched slots close every stored open slot for that date. | `BetterApiClient.ts`, S05 D20 |
| Schedules: `Every15Minutes` at `0/15` for hours 7–21 and 23, `ReleaseWindow` at 22:00, :05, :15, :30, :45, all `Europe/London`. So 69 runs a day, and the only extra over a plain 15-minute cadence is 22:05. | `NotificationEngine.ts` |
| Requests a day: 69 runs × 10 courts × 7 dates = 4,830. Runs from 07:00 to 21:45 (60 runs, or 56 to 20:45) ask for `today + 6` while it is a 422 or `null`-status. At least 560 requests a day, about 12%, return nothing bookable. | arithmetic from the two rows above |
| The live guest window at 09:05 GMT on 2027-01-02 is `today` to `today + 5` for all 10 courts. | curl, 20 requests, 1 second apart |
| `UserPreferences` has a stream with `NEW_AND_OLD_IMAGES`, so a MODIFY record carries OldImage. The decoder reads only NewImage today. | `DataTables.ts:69`, `decodePreferencesChange.ts` |
| Every save writes `updatedAt`, so every `PUT /me/preferences` is a MODIFY even when nothing else changed. | `DynamoPreferencesRepository.ts` |
| The Alerts screen disables Save until the choices differ from the saved ones; Home's pause and resume `PUT` the stored choices with a new `active`. | `AlertsScreen.tsx:100-148`, `HomeScreen.tsx:187-197` |
| The HTTP API's stage throttle is 2 requests a second, burst 10, for the whole API. | `PreferencesApi.ts:152` |
| `SubscriptionSync` already has `USER_NOTIFICATION_QUEUE_URL` and `sqs:SendMessage` (S14). | `createSubscriptionSyncHandler.ts`, S14 design |
| `londonTimeOfDay(now)` gives `HH:mm` in London, for string comparison. | `LondonTime.ts` |
| Not checked: whether a free logged-in Better account gets 7 days, and what a guest sees after 22:00. The first is out of scope (we never log in). The second is task 1. | |
## Architecture
```mermaid
flowchart LR
    U["User (SPA)"] -->|"PUT /me/preferences"| A["put-preferences λ"]
    A -->|"AP-10 UpdateItem"| P[("UserPreferences")]
    P -->|"stream, old + new image"| S["SubscriptionSync λ<br/>sync rows, then:<br/>INSERT → welcome<br/>MODIFY, changed, active → saved"]
    S -->|"AP-12, AP-13"| C[("CourtSubscription")]
    S -.->|"SendMessage<br/>kind welcome or saved"| Q["UserNotificationQueue"]
    Q --> N["Notifier λ<br/>welcome → SendWelcomeEmail<br/>saved → SendSavedEmail (new)<br/>else → NotifyUser"]
    N -->|"ses:SendEmail"| E["User's mailbox"]
```
### Save to "alerts saved" email
1. The user saves. The API writes the item and answers 200, as today.
2. The stream delivers a MODIFY record with both images to `SubscriptionSync`.
3. The handler decodes both images, syncs the rows, and logs, as today.
4. **New:** if the record is a MODIFY, `current.active` is true, `previous` is not null and
   `!current.sameChoicesAs(previous)`, and the record is under 15 minutes old, the handler enqueues
   `{ userId, kind: "saved" }`. A failure logs `warn` and the record still succeeds.
5. The Notifier handler sees `kind: "saved"` and runs `SendSavedEmail.execute(userId)`:
   1. AP-05 (current preferences, so a burst of saves gets the last one's choices). Skip `no-preferences` or
      `inactive`.
   2. S13's guard: skip `recipient-not-allowed`.
   3. `currentOpenSlots(preferences, slots, clock)`: AP-06 over the week, `wants`, minus slots that have started.
   4. Compose (courts or none) and send. With slots, record one Notification (AP-08): `sent` with the message ID, or
      `failed` after a `PermanentEmailRejection`. The no-courts form records nothing (task 14).
6. Save to inbox should be a few seconds, as the welcome.
What the sync reads has no new dependency: the handler compares two decoded images it already receives.
### Guest window (Part B, under H2)
```
London time      dates fetched                         why
00:00–21:59      today … today + 5   (6 dates)         the guest window; today + 6 is a 422
22:00–23:59      today … today + 6   (7 dates)         the new date opens at 22:00
```
At midnight `today` moves on by one, so the date fetched as `today + 6` at 23:45 is `today + 5` at 00:00 and stays in
the list. No date other than the past day drops out of the fetched set, so no stored open slot for a future date is left unchecked.
## Components and Interfaces
### `Preferences.sameChoicesAs` (domain)
```ts
/** True when the other preferences watch the same courts (as a set), the same day and hour windows and the same
 *  active flag. Email address and name aren't choices, so changing only them returns true. */
sameChoicesAs(other: Preferences): boolean;
```
Windows compare by their distinct `(day, hour)` pairs (`subscriptionKeys()` already derives them), so two window lists
that watch the same hours in a different order or split differently are the same choice. Courts compare as sets.
### `decodePreferencesChange` (adapter)
`PreferencesChange` gains `readonly previous: Preferences | null`. INSERT and REMOVE give null. MODIFY decodes OldImage
with the same mapper; a MODIFY without OldImage, or with an unreadable one, gives null rather than throwing, so a
decode problem in the old image can't fail the sync (it only means no saved email).
### Message and queue port
```ts
export const NotificationKind = z.enum(["welcome", "saved"]);
export interface UserNotificationQueue {
  enqueue(userIds: readonly UserId[]): Promise<void>;                        // unchanged
  enqueueKind(userId: UserId, kind: NotificationKind): Promise<void>;        // replaces enqueueWelcome
}
```
`enqueueKind` sends one `SendMessageBatch` entry with `kind`, with the failure handling `enqueueWelcome` has.
`enqueueWelcome` is removed and its one caller (`QueueWelcome`) calls `enqueueKind(userId, "welcome")`; its bytes are
the same, which a test pins. `QueueSavedEmail` is the same three lines with `"saved"`.
### Handler rule
`SubscriptionSyncDeps` gains `queueSaved: Pick<QueueSavedEmail, "execute">`. One function decides the kind:
```ts
/** "welcome", "saved" or null for a record. Both need alerts on and a record under 15 minutes old (S14 D4). */
function emailKindFor(record, change, now): NotificationKind | null;
// INSERT                                  → "welcome" when active
// MODIFY, previous not null, changed      → "saved" when active
// anything else                           → null
```
`isFreshFirstSave` becomes the INSERT case of this function with the same tests.
### `currentOpenSlots` (shared, `application/services/`)
The steps S14 wrote inline in `SendWelcomeEmail` (AP-06 through `wantedOpenSlots`, then the D9 filter that drops slots
that start at or before the current London time today) move here unchanged:
```ts
export async function currentOpenSlots(
  preferences: Preferences,
  slots: Pick<SlotRepository, "listOpenForCourtDay">,
  now: Date,
): Promise<readonly CourtSlot[]>;
```
`SendWelcomeEmail` calls it and keeps its behaviour and tests. `NotifyUser` doesn't (alerts keep listing every open
slot, S14 D9).
### `SendSavedEmail` (new)
```ts
export type SavedSkipReason = "no-preferences" | "inactive" | "recipient-not-allowed";
export type SendSavedResult =
  | { userId; outcome: "sent"; slotCount; messageId; recorded: boolean }
  | { userId; outcome: "skipped"; reason: SavedSkipReason }
  | { userId; outcome: "failed"; reason: "rejected"; slotCount; error: string; recorded: boolean };
export class SendSavedEmail {
  constructor(preferences: PreferencesRepository, slots: Pick<SlotRepository, "listOpenForCourtDay">,
              notifications: Pick<NotificationRepository, "record">, sender: EmailSender, composer: EmailComposer, clock: Clock, limits: NotifyUserLimits);
  execute(userId: UserId): Promise<SendSavedResult>;
}
```
It takes `Pick<NotificationRepository, "record">` only: it never reads the history (no `already-emailed`, no cap;
Q3) and writes it as `SendWelcomeEmail` does (Q2, task 14). It sends first, then records, so a failed send leaves no
item. With slots, a sent email records a `sent` Notification and a `PermanentEmailRejection` records a `failed` one
(`failed` result); the no-courts form records nothing either way (`recorded: false`). Any other send error, and any
record error, is rethrown, so SQS retries, as for the welcome. The Notifier logs `notification not recorded` at warn
when a saved email with slots was not stored (the repository says the item existed). No infrastructure change: the
Notifier already writes NotificationHistory.
### `EmailComposer.composeSaved`
`composeSaved(recipient, slots)`, with the same greeting, grouping, slot lines, styles, escaping and footer as the
alert and the welcome. Text below.
### Notifier handler and composition
`kind` selects the use case: `welcome` → `SendWelcomeEmail`, `saved` → `SendSavedEmail`, absent → `NotifyUser`.
`composition/notifyUser.ts` builds the third use case from the same adapters, so they share the paced sender.
Log lines follow the welcome's:
| Result | Line |
|---|---|
| saved `sent` | `info` "saved email sent" with `userId`, `slotCount`, `sesMessageId` |
| saved `skipped` | `info` "saved email skipped" with `userId`, `reason` |
| saved `failed` | `warn` "saved email rejected" with `userId`, `slotCount`, `error`; the record succeeds |
### `datesToCheck` (Part B, `domain/courts/`)
```ts
/** The London dates a check asks Better for: today to today + court.daysAhead, plus one more date from
 *  court.extraDayFrom (HH:mm London) onward. */
export function datesToCheck(court: Court, now: Date): readonly LondonDate[];
```
`Court` gains `readonly extraDayFrom?: string` (`HH:mm`, validated by the catalogue's existing construction checks).
`CheckCourtAvailability` calls `datesToCheck(court, clock.now())`. The `clock.now()` is read once per check, as today,
so all dates of one check come from one instant.
### Catalogue (Part B)
The 10 Better courts: `daysAhead: 5`, `extraDayFrom: "22:00"`. ClubSpark courts (withheld) are untouched. The comment
above `daysAhead` in `Court.ts` is rewritten ("the last date checked all day"), and the comment in `BetterApiClient`
about the 422 being "the normal state for most of the day" is replaced: after S19 it's an edge case (a release that
comes later than 22:00, or Better changing its window).
## Email text
`N` is the slot count; words follow `N` as in S14. The greeting, slot list, book line and footer are the alert's.
### With courts free
- **Subject:** `🎾 Alerts saved: N tennis courts free now`
- **HTML heading:** `🎾 Alerts saved`
```
Hi Sam,
Your CourtPing alerts are saved.
3 tennis court slots match your choices and are free now:
Highbury Fields Tennis:
  Sat 2027-01-02 at 10:00 - £8.40 (1 space)
  Book: https://…
We'll email you when another court opens up at one of your times.
Book quickly before they're gone!
Change or pause these alerts: https://courtping.net/alerts
The CourtPing team
```
### No courts free
- **Subject:** `🎾 Alerts saved`
```
Hi Sam,
Your CourtPing alerts are saved.
None of your courts are free at your times right now. We'll email you as soon as one opens up.
Change or pause these alerts: https://courtping.net/alerts
The CourtPing team
```
## Landing FAQ text (Part B, under H2, edited after task 1)
Question "When do new slots appear?" becomes:
> A new day opens for booking at 10pm each evening, and slots come free whenever someone cancels. CourtPing checks
> every 15 minutes from 7am to midnight, with extra checks just after 10pm.
One new question (Q7): "How far ahead does CourtPing look?"
> CourtPing looks up to 5 days ahead.

User decision, 2027-01-02: this shortened answer replaces the longer draft (which also gave the 6th day from about
10pm and said members can book 2 days earlier and CourtPing can't see those days). Q7's members sentence is dropped.
Under H1 both answers are rewritten from task 1's numbers (D1). Each FAQ entry keeps its `source` and `checked` fields,
with `checked` set to the task 1 date.
## Decisions
| ID | Decision | Why |
|---|---|---|
| D1 | Part B is written for H2. If task 1 shows H1 (no `today + 6` with `BOOK` entries for a guest after 22:00 on two courts), stop and ask. The H1 changes are: `daysAhead: 5` and no `extraDayFrom`; remove `ReleaseWindow` and widen `Every15Minutes` to hours 7–23; the FAQ drops every "10pm" claim; docs drop the release. | The evidence leans to H2, but a proof needs one post-22:00 response, and a wrong guess either drops the release run or keeps a useless one. |
| D2 | The window is two catalogue fields, `daysAhead` (always) and `extraDayFrom` (one more date from a time), not a hard-coded 22:00 in the worker. | The release time is a fact about a booking system, and ClubSpark venues already model theirs (`releaseMinute`). Optional, so ClubSpark courts and their tests don't change. |
| D3 | A date outside `datesToCheck` is not fetched and not closed. Only the extra date is ever outside it, and it holds no stored slots until it's fetched (after 22:00); at midnight it joins the always-fetched dates. | D20 closes a stored slot when its date is fetched and empty. An unfetched date with stored slots would go stale, so the proof that none exists matters: a date is stored only after a fetch, and the only way to stop fetching a date is midnight moving `today`, which moves it into the window. A property test pins it. |
| D4 | The saved email fires only for records under 15 minutes old. | Same reason as S14 D4: the sync mapping starts at `TRIM_HORIZON`. |
| D5 | "Changed" is `!current.sameChoicesAs(previous)` over courts, windows and `active`; email and name don't count. A resume (`active` false to true) is a change. A MODIFY whose `previous` is null (no OldImage) sends nothing. | Q1 (a). A resume with old choices is a change because `active` differs. Failing closed on a missing OldImage is safer than a blind email. |
| D6 | `enqueueKind(userId, kind)` replaces `enqueueWelcome`; two thin use cases (`QueueWelcome`, `QueueSavedEmail`) stay. | One SQS path for both kinds. The welcome's body bytes don't change, and its tests still name `QueueWelcome`. |
| D7 | Saved emails have no limit beyond Q1, the API throttle and sign-in. Accepted: a signed-in user who alternates two choices by script can send up to 2 emails a second, and each one costs about $0.0001 (SES). A limit needs state: a `kind` attribute on NotificationHistory, or a new item. Both touch what S19 says it must not change. If abuse shows up, a follow-up can add a per-user cooldown. | Sign-in needs a verified address, so the only recipient is the user's own. The owner's 50,000-a-day SES quota is the practical ceiling, and an SES bounce or complaint spike would show in the existing SES metrics. Not adding state keeps alerts and History untouched (Q2, Q3). |
| D8 | Extract `currentOpenSlots` from `SendWelcomeEmail` instead of copying it. | It is the welcome's D9 rule, and two copies would drift. The move changes no behaviour, and the welcome's tests pass unchanged. |
| D9 | The saved email reads current preferences at send time, not the record's image. | A burst of saves within seconds all send, but each email lists courts for the latest choices, so none is wrong by the time it arrives. The extra emails cost the user nothing but a glance. |
| D10 | `SEND_INTERVAL_MS` and the Notifier's `batchSize` and `maxConcurrency` are unchanged. | Saved emails are rare next to alerts, and they share the paced sender. |
## Error Handling
| Failure | Where it shows | Effect | Response |
|---|---|---|---|
| Enqueue fails | Sync handler | `warn` "saved email not queued"; rows synced; no email | None. Alerts still come. |
| OldImage unreadable or missing | Decoder | `previous` null, no saved email, sync unaffected | None |
| Record 15 minutes old or older, or without a creation time | Sync handler | Rows synced, nothing queued | None |
| Saved email rejected (`MessageRejected`) | Notifier | `warn` "saved email rejected"; nothing recorded; no retry | As S13 |
| Other send or read error | Notifier | Retried, then `UserNotificationDlq`, as for alerts | As today |
| An old Notifier receives `kind: "saved"` during the deploy | Notifier | Strict parse fails; SQS redelivers after 180 s, when the new code is live | None. Five receives are allowed. |
| Better opens the extra date after 22:00 | Worker | That date is a 422 (zero slots) until the next run after it opens | None. `ReleaseWindow` runs at 22:05, :15, :30, :45. |
| Better opens the extra date before 22:00 | Worker | Not fetched until 22:00, so its slots are found at 22:00 instead of earlier | Task 1 records when it first has `BOOK` entries; move `extraDayFrom` if that's earlier. |
## Testing Strategy
Test first, as in every spec. New tests are prefixed `S19` and name their requirement.
### Part A
- **Domain:** `Preferences.sameChoicesAs`: same, reordered courts, reordered or split windows, each one field
  different, `active` different, email or name only different.
- **Adapter:** `decodePreferencesChange` returns `previous` for MODIFY, null for INSERT and REMOVE, null for a MODIFY
  with no or invalid OldImage, and still throws for an invalid NewImage. `SqsUserNotificationQueue`: `enqueue` and the
  welcome's bytes unchanged; `saved` sends `{"userId":…,"kind":"saved"}`; a rejected entry throws
  `UserNotificationQueueError`. The message schema accepts `saved` and rejects other kinds.
- **Application:** `QueueSavedEmail`; `currentOpenSlots` (moved tests from the welcome); `SendSavedEmail` (each skip and
  its order, started-slot filter, with and without courts, **no `latestFor` or `listFor`; one record with slots, none without**, rejection (`failed` record with slots),
  rethrow); `SendWelcomeEmail` and `NotifyUser` suites unchanged.
- **Entrypoint:** `createSubscriptionSyncHandler`: INSERT active → welcome only; MODIFY active changed → saved only;
  MODIFY unchanged, paused, REMOVE, stale, no creation time, null `previous`, failed decode or sync → nothing; enqueue
  failure → `warn` and no batch failure; the "subscriptions synced" line unchanged. `createNotifierHandler`: dispatch
  by kind and the log lines.
- **Email:** `EmailComposer.composeSaved` golden files `saved-two-courts`, `saved-no-courts`, `saved-escaped-name`;
  all existing golden files unchanged.
- **Properties** (`fast-check`, `numRuns: 100`): Property 1, the handler queues a kind exactly when the record is an
  active INSERT (welcome), or an active MODIFY with changed choices (saved), and is fresh and synced. Property 2,
  `sameChoicesAs` is an equivalence relation and agrees with equality of `subscriptionKeys()` sets plus `active`.
  Property 3, a saved email never lists a slot that has started, and lists every other wanted open slot.
- **Integration** (DynamoDB Local, `notificationPath.test.ts`): a save with a free matching slot sends one saved
  email listing it and stores one History item; a save with none sends the no-courts form and stores none.
- **Infrastructure:** `NotificationEngine.test.ts` unchanged. Snapshots change only in `S3Key`s.
### Part B
- **Domain:** `datesToCheck`: 21:59 and 22:00 London on a GMT day and a BST day; the clock-change days (last Sunday of
  March and October); 23:59; 00:00; a court with no `extraDayFrom`; ClubSpark courts unchanged. Catalogue test: every
  Better court has `daysAhead` 5 and `extraDayFrom` "22:00".
- **Application:** `CheckCourtAvailability`: at 12:00 it asks the provider for 6 dates and never for `today + 6`; at
  22:00 for 7; the 422-as-empty rule still closes the stored slots of a fetched date (S05 R3.5 unchanged).
- **Property 4:** for any instant and court, `datesToCheck(court, t)` is a prefix-closed run of consecutive London dates
  starting at today, and every date other than today in `datesToCheck(court, t)` for `t` in 22:00–23:59 is in
  the list at the next London midnight. Today's date is legitimately dropped after midnight. This is D3's argument as a test.
- **Frontend:** `landing` content tests for the new FAQ text, its `source` and `checked` fields. No other frontend test
  changes.
- **Docs:** a grep check in task 9 that no document still says "next day's slots at 10pm", "up to 6 days ahead" or
  "10 courts × 7 dates" without the H2 wording.
- **Existing tests that change:** any that assert `daysAhead: 6` or 7 dates (catalogue, `CheckCourtAvailability` and
  property tests, the worker and orchestrator tests that count provider calls). Task 2 lists them by running the suite.
- **Infrastructure:** `NotificationEngine.test.ts` on the schedules is unchanged under H2.
