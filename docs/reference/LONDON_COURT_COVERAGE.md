# London court coverage by provider

> **Status:** investigation, 2026-12-30. Feeds S12 (`12-clubspark-provider`) and whatever spec follows it.
> **Data:** [`london-court-coverage/venues-ranked.csv`](./london-court-coverage/venues-ranked.csv) (every London
> venue found, ranked, with cumulative coverage) and
> [`london-court-coverage/unmatched-public-sites.csv`](./london-court-coverage/unmatched-public-sites.csv) (mapped
> courts no provider matched).
> **Scope:** the crawl was stopped early (see "Limits"). Treat the figures as good to roughly ±10%.

## Hand-off: what S17 built and what waits (R15.4)
S17 (`17-court-finder`) built the court finder (search by postcode, park or court name) and added seven Better courts, so
the catalogue now holds 10 Better courts (`backend/src/domain/courts/courts.ts`). Still waiting for a later spec:
- **The remaining Better activities** that sell out less: Hampton, Teddington, Burnt Oak, Queensmead, Britannia,
  Charlton, New Barnet, Waltham Forest and Sutton.
- **Every ClubSpark venue**, including S12's five. They also wait for ClubSpark to allow CourtPing's requests (its
  Cloudflare rule returns 403 to AWS IPs). S12's Victoria Park entry is the wrong park (see
  [`CLUBSPARK_EXPANSION_NOTES.md`](./CLUBSPARK_EXPANSION_NOTES.md)).
The starting point for that spec is `CLUBSPARK_EXPANSION_NOTES.md`.

## 1. Result

LTA's court search (ClubSpark) and Better together list **301 bookable London venues with about 1,100 courts**.
ClubSpark is 282 of those venues and 1,028 courts. Better is 19 entries (16 centres) and 70 courts.

The catalogue S12 builds (five ClubSpark venues plus Islington's Better courts) covers **71 courts, 6.5% of that
total**.

### What it takes to reach a coverage level

Venues are added largest first, so each row is the minimum number of venues. The right-hand pair excludes 27
ClubSpark entries that look like members' clubs (names containing "Lawn Tennis Club", "LTC" and similar), which are
unlikely to be open to the public.

| Target | All bookable venues: venues needed (courts) | Excluding clubs: venues needed (courts) |
|---|---|---|
| 25% | 27 (275) | 24 (237) |
| 50% | 74 (550) | 69 (471) |
| 75% | 148 (823) | 137 (707) |
| 90% | 220 (988) | 202 (846) |
| 95% | 248 (1,044) | 226 (894) |
| 100% | 286 (1,098) | 259 (940) |

The distribution is flat. Most venues have 2 to 8 courts, so coverage grows about 1% per three venues until the
long tail. Reaching 50% means roughly 70 venues, not a handful.

### Against all mapped courts

OpenStreetMap maps 3,463 tennis pitches (3,473 courts) in Greater London. I split them into sites and classified each
by what it sits inside:

| Context | Courts |
|---|---|
| Park or recreation ground | 1,134 |
| Club (likely members) | 667 |
| Tagged private | 571 |
| School, college, university | 434 |
| Sports centre or venue | 276 |
| Unknown | 219 |
| Residential or other private land | 172 |

Taking park, sports centre and unknown as the public candidates (1,629 courts), **ClubSpark venues sit on 46% of them
and Better on 3%, 49% combined**. That leaves 268 sites (837 courts) with no ClubSpark or Better venue within 400 m.
The S12 catalogue sits on about 2.5% of the candidates.

## 2. Providers

| Provider | London venues | Courts | Status |
|---|---|---|---|
| ClubSpark (LTA Play) | 282 | 1,028 | S12 adds 5 venues |
| Better | 16 centres | 70 | 3 Islington courts live |
| Not identified | n/a | up to ~837 mapped courts | See below |

Better venues with tennis: Islington Tennis Centre (23 courts across Highbury Fields, Tufnell Park, Rosemary Gardens
and the centre), Gunnersbury Park Sports Hub 8, Lee Valley Hockey and Tennis Centre 10 (outdoor and indoor), Charlton
Lido 6, Sutton Sports Village 4, Hackney Parks 3 (Haggerston MUGA), Hampton 3, Whitton 3, and Britannia, Burnt Oak,
Teddington and Queensmead at 2 each, plus New Barnet and Waltham Forest at 1. Better is a small, already-integrated
provider: onboarding it further needs only catalogue entries.

**Checked live on 2026-12-31** ([`better-verified.json`](./london-court-coverage/better-verified.json)): all 19 court-hire
activities at these venues returned real, priced, bookable slots for the next 7 days, and each one's peak "spaces"
equalled Better's court count. Only 3 of the 19 are in the catalogue. The 16 missing include Islington's indoor courts
(`tennis-court-indoor`, 6 courts, £40 an hour) and Rosemary Gardens (2 courts). Drop-in, social, coached-session and
"additional player" activities are not court hire, and some have no price, so they would fail the app's
`BetterTimesResponse`; leave them out.

### Where the unmatched courts are

Unmatched public-candidate courts by borough, largest first: Bromley 110, Merton 76, Hounslow 64, Wandsworth 56,
Enfield 46, Ealing 42, Westminster 41, Barnet 31, Kingston 30, Hammersmith and Fulham 30, Havering 27.

I did not identify who books these. OSM rarely names them, and many are probably private clubs and school sites that my
classifier labelled "sports centre" or "unknown". Westminster and Kensington and Chelsea are the clearest signal of a
different provider: the LTA search returned no Westminster venues and 5 courts in Kensington and Chelsea, yet 58 mapped
public-candidate courts there matched no venue. The Royal Parks (Regent's, Hyde, Greenwich) and Westminster council courts are the
likely cause, but that is a guess to check.

## 3. Recommendations

> **Blocker:** S12 left its five ClubSpark courts commented out on `main`, because Cloudflare challenges requests from AWS
> IPs (403, `cf-mitigated: challenge`). Recommendations 1 and 2 below depend on ClubSpark allowing CourtPing's requests,
> and so the ClubSpark expansion is parked in [`CLUBSPARK_EXPANSION_NOTES.md`](./CLUBSPARK_EXPANSION_NOTES.md). The Better
> courts are not affected.

1. **Add more ClubSpark venues rather than a new provider.** One adapter already unlocks about 1,000 courts. The 27
   largest venues alone make up 25% of the bookable total, and only some of the S12 five are among them.
2. **Start with these (not in the S12 catalogue):** Barn Elms Sports Centre 16, Battersea Park 16 (S12 excluded it,
   revisit the reason), Raphael Park 12, West Ham Park 12, Gladstone Park 11, Parliament Hill Fields 10, Cavendish
   Park 9, Clissold Park 9, Lampton Park 8, Ridgeway Park 8, Valentines Park 8.
3. **Add Better's Lee Valley (10) and Gunnersbury (8)** since the adapter exists.
4. **Before building a third adapter,** identify the provider for Westminster, Hounslow, Bromley and Merton. Those
   four boroughs hold about 290 of the unmatched courts.
5. **Review the catalogue limit.** The spec ships with a hand-edited catalogue and no `COURT_LIMIT`. Reaching 50% means
   about 70 entries. Each ClubSpark entry needs `advancedBookingDays`, `releaseMinute` and `bookingPageUrl` from
   `GetSettings`, so a bulk-import script is worth building before that.
6. **Cost:** 70 ClubSpark venues at 65 runs a day and one request per date is about 32,000 requests a day (I17).
   Check the Lambda cost against the £5 limit, and check with ClubSpark that this volume is within the agreement.

## 4. Limits

- **Stopped early.** 341 of 359 LTA venue pages were fetched. Fifteen London venues show 0 courts because their page
  wasn't fetched or couldn't be parsed. Six are Tower Hamlets venues ("Tennis courts at Victoria Park", "Wapping
  Gardens" and others). Totals are understated by roughly 40 courts.
- **Search is nearest-20.** The LTA search returns the 20 nearest venues per point. I used a 4 km grid and the last
  grid points found no new venues, so the list looks near-complete, but I did not run a second offset pass to confirm.
- **Postcodes.** About 20 venues had malformed LTA postcodes and were located by outcode only, so OSM matching for
  those is rough. Maryon Park (postcode shown as AB10) is excluded. Forty ClubSpark entries had no identifier on their
  page, so `identifier` in the CSV is the LTA slug. These need checking before use in the catalogue.
- **Islington Better courts** are anchored at approximate park centres (Highbury Fields, Tufnell Park Playing Fields,
  Rosemary Gardens), not surveyed coordinates.
- **"Public candidate" is soft.** OSM access tags exist for under 15% of pitches. The classifier uses surrounding
  land use, so a club inside a park counts as public.
- **Court counts differ by source.** LTA venue pages and Better `locations` are the provider's counts. OSM counts
  are mapper-dependent. The matched OSM courts (792) are lower than the provider total (1,098) for that reason.
- **Clubs.** The 27 flagged entries are a name heuristic. Some accept public bookings.
- **Permissions.** All requests went to LTA and Better with the `CourtPing/1.0` User-Agent at about one request per
  second, about 1,000 requests in total. The Better venue list is public, but I did not check it against the Better
  terms beyond `BETTER_TOS_ANALYSIS.md`.

## 5. Method

1. LTA `book-a-tennis-court` search at 195 grid points (4 km, 10 results a page, 2 pages), then each venue page for
   court counts, address and ClubSpark identifier. Postcodes geocoded with postcodes.io.
2. Better `activities/venues` for all venues, then category trees of the 110 London ones for tennis categories.
   Table tennis and short tennis are excluded.
3. OpenStreetMap through Overpass: tennis pitches and parks, schools, sports sites and private land for Greater London.
   Pitches were clustered into sites at 150 m. A venue matches a site when any pitch is within 400 m.
4. The working files and scripts are in `/tmp/cov` and are not committed. They can be regenerated from this method.
