# Complete ClubSpark London Venue Enumeration

This document lists ALL ClubSpark tennis venues discovered across London through systematic borough-by-borough enumeration.

## Methodology

1. Identified borough-level "Tennis In [Borough]" programs
2. Listed individual parks/venues under each program
3. Cross-referenced with LTA court finder

## Borough Programs Found

### Tennis In Redbridge (10 venues)
- Valentines Park
- Clayhall Park  
- Ray Park
- Seven Kings Park
- South Park
- Barley Lane Rec
- Barkingside Park
- Goodmayes Park
- Loxford Park
- Elmhurst Gardens

### Tennis In Lambeth (5 venues)
- Brockwell Park
- Clapham Common
- Streatham Common
- Tooting Bec Common
- Myatt's Fields Park

### Tennis In Barking & Dagenham (5 venues - 17 courts total)
- *(Specific venues need identification)*

### Tennis In Enfield (Multiple venues)
- Broomfield Park
- Arnos Park
- Oakwood Park
- *(More venues exist)*

### Tennis In Merton (Multiple venues)
- Wimbledon Park
- Joseph Hood Recreation Ground
- Nursery Road Playing Fields
- Cottenham Park
- Oakleigh Way Recreation Ground
- *(More venues exist)*

### Tennis In Hounslow
- *(Venues need identification)*

### Tennis In Hillingdon
- *(Venues need identification)*

### Tennis In Southwark (2+ venues)
- Burgess Park
- Belair Park

### Tennis In Brent (2+ venues)
- Queen's Park
- Gladstone Park
- *(More venues exist)*

### Tennis In Tower Hamlets (3+ venues)
- Victoria Park
- Mile End Park
- King Edward Memorial Park

### Parks Tennis In Greenwich (4+ venues)
- Maryon Park
- Blackheath
- Bostall Gardens
- Plumstead Common

### Tennis In Wandsworth (5+ venues)
- Battersea Park
- Barn Elms Sports Centre
- Roehampton Playing Fields
- *(More venues exist)*

### Other Camden Venues
- Parliament Hill Fields
- Regent's Park (if available)
- Waterlow Park

### Central London
- Hyde Park Tennis

### West London
- Holland Park
- Bishop's Park
- Eel Brook Common
- Old Deer Park (Richmond)
- West Ham Park (Newham)
- Kings Field

## Estimated Total

Based on the borough programs found:

| Borough | Estimated Venues |
|---------|-----------------|
| Redbridge | 10 |
| Lambeth | 5 |
| Barking & Dagenham | 5 |
| Enfield | 5+ |
| Merton | 5+ |
| Wandsworth | 5 |
| Greenwich | 4 |
| Tower Hamlets | 3 |
| Southwark | 2 |
| Brent | 2+ |
| Camden | 3+ |
| Hounslow | ? |
| Hillingdon | ? |
| Richmond | ? |
| Newham | 1+ |
| Other | 5+ |

**Estimated Total: 60-80+ venues across London**

## Current Status

Currently configured in system: **30 venues**

## Action Required

To get a complete list, we need to:

1. Visit each borough program landing page
2. Extract the dropdown menu/venue list
3. Record the exact ClubSpark venue identifier for each

**Alternatively:** Create a script to enumerate all venues programmatically by testing common patterns or discovering them through the ClubSpark API.

## Borough Programs to Investigate

1. Tennis In Redbridge - https://clubspark.lta.org.uk/TennisInRedbridge
2. Tennis In Barking & Dagenham - https://clubspark.lta.org.uk/TennisinBarkingDagenham  
3. Tennis In Enfield - https://clubspark.lta.org.uk/tennisinenfield
4. Tennis In Merton - https://clubspark.lta.org.uk/TennisInMerton
5. Tennis In Hounslow - https://clubspark.lta.org.uk/TennisinHounslow
6. Tennis In Hillingdon - https://clubspark.lta.org.uk/TennisInHillingdon
7. Tennis In Haringey - (if exists)
8. And more...

## Recommendation

Rather than manually enumerating 60-80 venues, we should either:

**Option A:** Start with the most popular/busy venues (which we've already done - 30 venues covers major parks)

**Option B:** Create a venue discovery tool that:
1. Fetches venue lists from borough program pages
2. Extracts ClubSpark identifiers from dropdown menus
3. Automatically generates the complete court IDs list

**Option C:** You provide a HAR file showing the venue selection dropdown in action, which likely calls an API endpoint listing all available venues

Which approach would you prefer?
