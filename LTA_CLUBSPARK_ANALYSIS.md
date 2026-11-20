# LTA / ClubSpark Booking System Analysis

## Summary
LTA uses **ClubSpark** as their nationwide tennis court booking platform. Many London public courts use ClubSpark including:
- Battersea Park Tennis Courts
- Wimbledon Park
- Queen's Park Tennis Courts  
- Holland Park
- Bruce Castle

## Key Findings

### 1. ClubSpark is a White-Label Platform
- Same underlying system as Better.org.uk (both are booking management platforms)
- Each venue has its own subdomain: `clubspark.lta.org.uk/{VenueName}`
- Venues have independent booking rules (7-14 days advance booking)

### 2. Likely API Structure
Based on patterns from the GitHub gist mentioning ClubSpark production data, they appear to use:
- **OpenActive API** - an open standard for sports and leisure booking data
- Similar architecture to Better.org.uk (court availability via AJAX/REST)

### 3. Typical ClubSpark URLs
```
https://clubspark.lta.org.uk/{venue}/Booking/BookByDate
https://clubspark.lta.org.uk/{venue}/Booking/BookByCourt
```

### 4. Booking Rules (Varies by Venue)
- **Advance booking**: 6-14 days depending on venue
- **Release time**: Often 22:00 (10pm) like Better
- **Member priority**: Annual pass holders get longer booking windows

## OpenActive API (Potential)

The GitHub gist mentions ClubSpark uses OpenActive, which is an open standard. If true, they might expose:

**Typical OpenActive endpoints:**
```
GET /api/openactive/session-series
GET /api/openactive/scheduled-sessions  
GET /api/openactive/facility-uses
```

**Benefits if ClubSpark uses OpenActive:**
- ✅ Standardized API format
- ✅ Designed for public discovery
- ✅ No authentication required for availability checks
- ✅ Official spec: https://developer.openactive.io/

## Next Steps to Reverse Engineer ClubSpark

### Option 1: Browser DevTools (Quick Test)
1. Go to https://clubspark.lta.org.uk/BatterseaParkTennisCourts/Booking/BookByDate
2. Open Network tab in Chrome DevTools
3. Click through dates/courts
4. Look for AJAX calls (probably JSON responses)
5. Document endpoints and response format

### Option 2: Check for OpenActive Endpoint
Try these URLs directly:
```
https://clubspark.lta.org.uk/BatterseaParkTennisCourts/api/openactive/facility-uses
https://clubspark.lta.org.uk/api/openactive/facility-uses
https://api.clubspark.lta.org.uk/...
```

### Option 3: Search for ClubSpark API Documentation
- Check if ClubSpark has public API docs
- Search for "ClubSpark API documentation"
- Check if they have a developer portal

## London ClubSpark Venues Worth Monitoring

### North London
- **Bruce Castle Park** - clubspark.lta.org.uk/BruceCastlePark
- **Queen's Park Tennis Courts** - clubspark.lta.org.uk/QueensParkTennisCourts

### West London
- **Holland Park** - clubspark.lta.org.uk/hollandpark2
- **Battersea Park** - clubspark.lta.org.uk/BatterseaParkTennisCourts

### South London
- **Wimbledon Park** - clubspark.lta.org.uk/WimbledonPark

## Implementation Strategy

If we can reverse-engineer ClubSpark's API:

### Architecture Changes Needed

1. **Abstract booking provider interface**
```typescript
interface BookingProvider {
  name: string;
  fetchAvailability(venue: string, date: string): Promise<Slot[]>;
  buildBookingUrl(venue: string, date: string): string;
}

class BetterProvider implements BookingProvider { ... }
class ClubSparkProvider implements BookingProvider { ... }
```

2. **Update court configuration**
```typescript
export const COURTS_TO_MONITOR = [
  {
    name: "Highbury Fields Tennis",
    provider: "better",
    venueSlug: "islington-tennis-centre",
    activitySlug: "highbury-tennis",
  },
  {
    name: "Battersea Park Courts",
    provider: "clubspark",
    venueSlug: "BatterseaParkTennisCourts",
    activitySlug: null, // ClubSpark may not need this
  },
];
```

3. **Update checker.ts**
```typescript
async function checkCourt(court: CourtTarget) {
  const provider = getProvider(court.provider);
  return await provider.fetchAvailability(court.venueSlug, date);
}
```

## Compatibility with Current System

### ✅ What Stays the Same
- DynamoDB user preferences
- SES email notifications
- Lambda + EventBridge architecture
- Per-day time window filtering

### ⚠️ What Changes
- New `provider` field in court config
- Abstract provider interface
- Two separate API clients (Better + ClubSpark)

### 💰 Cost Impact
- **No change** - still same number of API calls
- ClubSpark endpoints are likely free (public availability data)

## Estimated Effort
- **Investigation**: 30 minutes (browser DevTools)
- **Implementation**: 2-3 hours (provider interface + ClubSpark client)
- **Testing**: 30 minutes

## Recommendation

**Phase 1 (Now):** 
- Use browser DevTools to reverse-engineer ClubSpark API
- Document endpoint structure and response format

**Phase 2 (If API found):**
- Implement provider abstraction
- Add ClubSpark client
- Add 2-3 popular ClubSpark venues to monitoring

**Phase 3 (Future):**
- Add more providers (PlaySport, Better Bookings, etc.)
- Build a "London Tennis Availability Aggregator"

## Other London Booking Platforms to Consider

1. **PlaySport** - Used by some councils
2. **Everyone Active** - GLL competitor
3. **Fusion Lifestyle** - Another leisure trust
4. **Direct council websites** - Some councils have custom systems

Would you like me to:
1. Write a script to reverse-engineer the ClubSpark API?
2. Test specific ClubSpark venues to see API structure?
3. Implement the provider abstraction now (even before finding API)?
