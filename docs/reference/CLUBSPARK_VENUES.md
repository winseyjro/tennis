# ClubSpark Venue Configuration

This document lists all ClubSpark tennis venues configured in the system and explains how to find and verify venue identifiers.

## Currently Configured ClubSpark Venues

The system is configured to monitor the following ClubSpark venues:

### ✅ Confirmed Working
| Court ID | Display Name | Venue Identifier | Status |
|----------|--------------|------------------|--------|
| `battersea-park-tennis` | Battersea Park Tennis | `BatterseaParkTennisCourts` | ✅ Tested |
| `wimbledon-park-tennis` | Wimbledon Park Tennis | `WimbledonPark` | ✅ Tested |

### 📋 Configured (Needs API Verification)
| Court ID | Display Name | Venue Identifier | Region |
|----------|--------------|------------------|--------|
| `hyde-park-tennis` | Hyde Park Tennis | `HydeParkTennis` | Central |
| `finsbury-park-tennis` | Finsbury Park Tennis | `FinsburyPark` | North |
| `brockwell-park-tennis` | Brockwell Park Tennis | `brockwellpark` | South |
| `clapham-common-tennis` | Clapham Common Tennis | `ClaphamCommon` | South |
| `victoria-park-tennis` | Victoria Park Tennis | `VictoriaParkTennis` | East |

### 🔍 Available But Not Yet Configured
These venues exist in ClubSpark but haven't been added to the system yet:

| Venue Name | Estimated Identifier | Region | Notes |
|------------|---------------------|--------|-------|
| Streatham Common | `StreathamCommon` | South | Part of Tennis In Lambeth |
| Tooting Bec Common | `TootingBecCommon` | South | Part of Tennis In Lambeth |
| Myatt's Fields Park | `MyattsFieldsPark` | South | Part of Tennis In Lambeth |
| Holland Park | `HollandPark` | West | |
| Bishop's Park | `BishopsPark` | West | |
| Mile End Park | `MileEndPark` | East | |
| Westway Indoor Tennis | `WestwayCommunityIndoorTennisCentre` | West | Indoor courts |
| Islington Tennis Centre | (Use Better.org.uk) | North | Already configured via Better |

## How to Find ClubSpark Venue Identifiers

ClubSpark venue identifiers can be found in several ways:

### Method 1: From the Booking URL

Visit the venue's ClubSpark booking page:
```
https://clubspark.lta.org.uk/[VenueIdentifier]/Booking/BookByDate
```

Example:
- URL: `https://clubspark.lta.org.uk/BatterseaParkTennisCourts/Booking/BookByDate`
- Venue Identifier: `BatterseaParkTennisCourts`

### Method 2: From the Venue Home Page

```
https://clubspark.lta.org.uk/[VenueIdentifier]
```

Example:
- URL: `https://clubspark.lta.org.uk/WimbledonPark`
- Venue Identifier: `WimbledonPark`

### Method 3: Browser Network Inspector (HAR File)

1. Open browser DevTools → Network tab
2. Visit the venue's booking page
3. Look for API calls to:
   ```
   GET https://clubspark.lta.org.uk/v0/VenueBooking/{VenueIdentifier}/GetVenueSessions
   ```
4. The `{VenueIdentifier}` in the URL is what you need

## Naming Patterns

ClubSpark venue identifiers follow these patterns:

**PascalCase (most common):**
- `BatterseaParkTennisCourts`
- `WimbledonPark`
- `FinsburyPark`
- `HydeParkTennis`

**lowercase (some venues):**
- `brockwellpark`
- `tennisinlambeth`

**Mixed:**
Some venues might use combinations. Always verify the exact identifier from the API/URL.

## Adding a New ClubSpark Venue

### Step 1: Find the Venue Identifier

Use one of the methods above to find the correct venue identifier.

### Step 2: Add to Court IDs

Edit `lambda/types/court-ids.ts`:

```typescript
export const CLUBSPARK_COURT_IDS = [
  // ... existing courts
  "new-venue-id", // Add here
] as const;
```

### Step 3: Add Configuration

Edit `lambda/src/config.ts`:

```typescript
{
  id: "new-venue-id" satisfies ClubSparkCourtId,
  displayName: "New Venue Name",
  venueIdentifier: "NewVenueIdentifier", // From Step 1
  provider: clubsparkProvider,
}
```

### Step 4: Verify with API Tests

Run the API validation tests to confirm the venue works:

```bash
cd lambda
npm test -- api-validation.test.ts
```

This will make real API calls to verify:
- ✅ The venue identifier exists
- ✅ The API returns court data
- ✅ Sessions can be fetched and parsed

### Step 5: Test Manually (Optional)

```bash
cd lambda
node -e "
const client = require('./dist/src/clubsparkClient');
const today = new Date().toISOString().split('T')[0];
const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

client.fetchVenueSessions('NewVenueIdentifier', today, tomorrow)
  .then(r => console.log('✅ Success:', r.Resources.length, 'courts'))
  .catch(e => console.error('❌ Failed:', e.message));
"
```

## Verification Status

To verify all configured venues are working:

```bash
cd lambda

# Run API validation tests (makes real HTTP requests)
npm test -- api-validation.test.ts

# This will test each venue and report:
# ✅ Fetches sessions successfully
# ✅ Has resources (courts)
# ✅ Returns valid data structure
```

## Regional Coverage

| Region | Venue Count | Notes |
|--------|-------------|-------|
| Central London | 1 | Hyde Park |
| North London | 1 | Finsbury Park (Islington via Better) |
| South London | 3 | Battersea, Wimbledon, Brockwell, Clapham |
| West London | 0 | Holland Park, Bishop's Park available |
| East London | 1 | Victoria Park (Mile End available) |

## Tennis In Lambeth

Several South London venues are managed under the "Tennis In Lambeth" umbrella organization but have separate booking systems. Each venue needs its own identifier:

- Brockwell Park: `brockwellpark`
- Clapham Common: `ClaphamCommon`
- Streatham Common: `StreathamCommon` (not yet configured)
- Tooting Bec Common: `TootingBecCommon` (not yet configured)
- Myatt's Fields: `MyattsFieldsPark` (not yet configured)

## Troubleshooting

### Venue Not Found (404)

If API tests fail with 404:
1. Check the venue identifier spelling/capitalization
2. Visit `https://clubspark.lta.org.uk/[VenueIdentifier]` in browser
3. If page doesn't exist, the identifier is wrong

### Empty Resources Array

If the venue exists but returns no courts:
1. Check if the venue has online booking enabled
2. Some venues may only show courts during certain seasons
3. Try a different date range

### Timeout Errors

ClubSpark API responses can be large (60-70KB):
- Increase timeout in `clubsparkClient.ts` if needed
- Current timeout: 15 seconds

## API Rate Limits

ClubSpark doesn't publish official rate limits, but be mindful:
- Don't run API validation tests in CI (they're skipped by default)
- Production Lambda runs every 15 minutes (4 times per hour)
- With 10 venues = 40 requests/hour total (well within reasonable limits)

## Future Expansion

To add more venues, consider:

**Priority:**
- Holland Park (West)
- Mile End Park (East)
- Remaining Tennis In Lambeth venues

**Indoor Venues:**
- Westway Community Indoor Tennis Centre
- (Islington already covered by Better.org.uk)

**Private Clubs:**
Most private tennis clubs don't use ClubSpark public booking, so they can't be monitored through this system.
