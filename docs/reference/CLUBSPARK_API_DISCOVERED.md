# ClubSpark API - Successfully Reverse Engineered! 🎾

## API Endpoints Found

### 1. Get Venue Settings
```
GET https://clubspark.lta.org.uk/v0/VenueBooking/{VenueName}/GetSettings
```

**Response:** Venue configuration, opening hours, booking rules

### 2. Get Court Availability (Main API)
```
GET https://clubspark.lta.org.uk/v0/VenueBooking/{VenueName}/GetVenueSessions
Parameters:
  - startDate: YYYY-MM-DD (e.g., 2026-11-13)
  - endDate: YYYY-MM-DD (same as startDate for single day)
  - resourceID: (empty string for all courts)
  - roleId: (empty string)
  - _: timestamp (cache buster)
```

**Response:** Full day schedule with all courts and sessions

## Response Structure

```typescript
{
  TimeZone: "Europe/London",
  EarliestStartTime: 420,  // Minutes from midnight (7am)
  LatestEndTime: 1320,     // Minutes from midnight (10pm)
  MinimumInterval: 60,     // Minimum booking slot (minutes)
  Resources: [
    {
      ID: "uuid",
      Name: "Court 1",
      Number: 0,
      Surface: 7,  // Court surface type
      Days: [
        {
          Date: "2026-11-13T00:00:00",
          Sessions: [
            {
              ID: "uuid",
              Category: 0,  // 0 = Available, 1000 = Booked
              Name: "Default" | "Booking",
              Colour: "#...",  // UI color
              StartTime: 960,  // Minutes from midnight
              EndTime: 1020,
              Interval: 60,
              Capacity: 1,  // 1 = available, 0 = booked
              Cost: 15.0,
              CourtCost: 15.0,
              CostFrom: 15.0
            }
          ]
        }
      ]
    }
  ]
}
```

## Key Field Meanings

**Category:**
- `0` = Available slot (bookable)
- `1000` = Already booked / unavailable

**Capacity:**
- `1` = Slot is available
- `0` = Slot is booked

**StartTime/EndTime:**
- Minutes from midnight
- 420 = 7:00am (420 / 60 = 7)
- 1320 = 10:00pm (1320 / 60 = 22)

**Colours** (indicate booking status):
- `#afeb93` = FHS block bookings
- `#fcfabd` = Normal booking (booked)
- `#fdd4ff` = Booking (various states)
- `#88fbff` = Available
- `#b1b1b1` = Unavailable/blocked

## Example: Finding Available Slots

```typescript
// Available slot criteria:
session.Category === 0 && session.Capacity >= 1

// Example available slot:
{
  Category: 0,
  Name: "Default",
  StartTime: 1080,  // 6:00pm
  EndTime: 1140,    // 7:00pm
  Capacity: 1,
  Cost: 15.0
}
```

## Comparison with Better.org.uk API

| Feature | Better.org.uk | ClubSpark |
|---------|---------------|-----------|
| **Authentication** | None | None |
| **Base URL** | better-admin.org.uk/api | clubspark.lta.org.uk/v0 |
| **Endpoint style** | RESTful (activities/...) | ASP.NET (VenueBooking/...) |
| **Time format** | "HH:MM" strings | Minutes from midnight (int) |
| **Availability indicator** | `spaces > 0` | `Category === 0 && Capacity >= 1` |
| **Date range** | Single date per call | Can request multiple days |
| **Response size** | ~5KB per court/date | ~65KB for all courts/day |

## Implementation Strategy

### Adapter Pattern
```typescript
interface CourtSession {
  courtName: string;
  date: string;
  startTime: string;  // "HH:MM"
  endTime: string;    // "HH:MM"
  price: number;
  available: boolean;
}

class ClubSparkAdapter {
  async fetchAvailability(venue: string, date: string): Promise<CourtSession[]> {
    const response = await fetch(
      `https://clubspark.lta.org.uk/v0/VenueBooking/${venue}/GetVenueSessions?` +
      `resourceID=&startDate=${date}&endDate=${date}&roleId=&_=${Date.now()}`
    );
    
    const data = await response.json();
    return this.transformToCommonFormat(data);
  }
  
  private transformToCommonFormat(data: ClubSparkResponse): CourtSession[] {
    const sessions: CourtSession[] = [];
    
    for (const resource of data.Resources) {
      for (const day of resource.Days) {
        for (const session of day.Sessions) {
          // Only available slots
          if (session.Category === 0 && session.Capacity >= 1) {
            sessions.push({
              courtName: resource.Name,
              date: day.Date.split('T')[0],
              startTime: minutesToTime(session.StartTime),
              endTime: minutesToTime(session.EndTime),
              price: session.Cost || session.CourtCost,
              available: true,
            });
          }
        }
      }
    }
    
    return sessions;
  }
}

function minutesToTime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
}
```

## London Venues Using ClubSpark

### Confirmed Working (from HAR)
- **Battersea Park Tennis Courts** - `BatterseaParkTennisCourts`
  - 19 courts total
  - Hours: 7am-10pm
  - Pricing: £11.60-£15 per hour

### To Test
- **Wimbledon Park** - `WimbledonPark`
- **Queen's Park** - `QueensParkTennisCourts`
- **Holland Park** - `hollandpark2`
- **Bruce Castle** - `BruceCastlePark`

## Next Steps

1. ✅ **API Discovered** - Endpoints and response format documented
2. **Implement ClubSparkClient** - TypeScript client similar to BetterClient
3. **Add Provider Abstraction** - Interface for both Better and ClubSpark
4. **Update Config** - Add ClubSpark venues to COURTS_TO_MONITOR
5. **Test & Deploy** - Verify it works end-to-end

## Estimated Effort
- **ClubSpark client implementation:** 1-2 hours
- **Provider abstraction:** 1 hour  
- **Testing:** 30 minutes
- **Total:** 2.5-3.5 hours

## Cost Impact
- **Zero additional cost** - Same number of API calls, still free
- **Better court coverage** - Can monitor 5-10x more venues across London

Ready to implement!
