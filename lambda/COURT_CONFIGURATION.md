# Court Configuration & Validation

This document explains how courts are configured, validated, and typed in the tennis court notifier system.

## Court ID System

All courts are identified by a unique, strictly-typed **Court ID**. Court IDs are defined in `types/court-ids.ts` and enforced at compile time using TypeScript's literal types.

### Valid Court IDs

**Better.org.uk Courts:**
- `highbury-tennis` - Highbury Fields Tennis
- `tennis-court-outdoor` - Islington Outdoor Tennis  
- `tufnell-park-tennis` - Tufnell Park Tennis

**ClubSpark LTA Courts:**
- `battersea-park-tennis` - Battersea Park Tennis
- `wimbledon-park-tennis` - Wimbledon Park Tennis

### Type Safety

The `CourtId` type ensures that only valid court IDs can be used:

```typescript
import type { CourtId } from "./types/court-ids";

// ✅ Valid - TypeScript accepts these
const court1: CourtId = "highbury-tennis";
const court2: CourtId = "battersea-park-tennis";

// ❌ Invalid - TypeScript will error
const court3: CourtId = "invalid-court"; // Type error!
```

### Type Guards

Helper functions are provided to validate court IDs at runtime:

```typescript
import { isValidCourtId, isBetterCourtId, isClubSparkCourtId } from "./types/court-ids";

// Check if a string is a valid court ID
if (isValidCourtId(userInput)) {
  // userInput is now typed as CourtId
}

// Check provider-specific IDs
if (isBetterCourtId(id)) {
  // id is typed as BetterCourtId
}

if (isClubSparkCourtId(id)) {
  // id is typed as ClubSparkCourtId
}
```

### Validation Function

The `validateCourtIds()` function filters out invalid court IDs and warns about them:

```typescript
import { validateCourtIds } from "./types/court-ids";

const userCourts = ["highbury-tennis", "invalid-court", "battersea-park-tennis"];
const validCourts = validateCourtIds(userCourts);
// Returns: ["highbury-tennis", "battersea-park-tennis"]
// Logs warning about "invalid-court"
```

This function is automatically used when loading user preferences from DynamoDB to ensure data integrity.

## Court Configuration

Courts are configured in `src/config.ts` in the `COURT_CONFIGS` array. Each court entry must have:

- `id` - Unique court ID (typed as `CourtId`)
- `displayName` - Human-readable name for notifications
- `venueIdentifier` - Provider-specific venue identifier
- `activityIdentifier` - (Better.org.uk only) Activity slug
- `provider` - Instance of `BetterProvider` or `ClubSparkProvider`

Example:

```typescript
{
  id: "highbury-tennis" satisfies BetterCourtId,
  displayName: "Highbury Fields Tennis",
  venueIdentifier: "islington-tennis-centre",
  activityIdentifier: "highbury-tennis",
  provider: betterProvider,
}
```

The `satisfies` keyword ensures the ID matches the expected provider type at compile time.

## Adding a New Court

To add a new court to the system:

### 1. Update Court ID Types

Edit `lambda/types/court-ids.ts`:

```typescript
// For Better.org.uk court
export const BETTER_COURT_IDS = [
  "highbury-tennis",
  "tennis-court-outdoor",
  "tufnell-park-tennis",
  "your-new-court", // Add here
] as const;

// OR for ClubSpark court
export const CLUBSPARK_COURT_IDS = [
  "battersea-park-tennis",
  "wimbledon-park-tennis",
  "your-new-venue", // Add here
] as const;
```

### 2. Add Configuration

Edit `lambda/src/config.ts` and add to `COURT_CONFIGS`:

```typescript
{
  id: "your-new-court" satisfies BetterCourtId, // or ClubSparkCourtId
  displayName: "Your New Court Name",
  venueIdentifier: "venue-slug",
  activityIdentifier: "activity-slug", // Better only
  provider: betterProvider, // or clubsparkProvider
}
```

### 3. Validate the Configuration

Run the API validation tests to ensure the court is configured correctly:

```bash
cd lambda
npm test -- api-validation.test.ts
```

This will make real API calls to verify:
- The venue/activity exists in the provider's API
- The API returns data in the expected format
- Your configuration can fetch available dates and slots

## API Validation Tests

The `tests/api-validation.test.ts` file contains integration tests that make **real API calls** to validate court configurations.

### Running API Validation Tests

By default, these tests are **skipped** to avoid hitting external APIs during normal test runs.

To run them:

```bash
cd lambda
npm test -- api-validation.test.ts
```

Or to run only the validation tests without skipping:

```bash
cd lambda
npm test -- --testNamePattern="Real API"
```

### What Gets Validated

**For Better.org.uk Courts:**
- ✅ Can fetch available dates
- ✅ Can fetch time slots
- ✅ Slots have correct structure
- ✅ BetterProvider normalizes data correctly

**For ClubSpark Courts:**
- ✅ Can fetch venue sessions
- ✅ Venue has resources (courts)
- ✅ Sessions have correct structure
- ✅ ClubSparkProvider normalizes data correctly

**For All Courts:**
- ✅ All court IDs are unique
- ✅ All display names are unique
- ✅ Better courts have `activityIdentifier`
- ✅ ClubSpark courts have valid `venueIdentifier` format

### Continuous Integration

To skip API tests in CI (recommended):

```bash
SKIP_API_TESTS=1 npm test
```

Or add to your CI configuration:

```yaml
env:
  SKIP_API_TESTS: "1"
```

## DynamoDB Integration

User preferences stored in DynamoDB use court IDs in the `courts` array:

```json
{
  "userId": "user-1",
  "email": "user@example.com",
  "name": "Test User",
  "courts": ["highbury-tennis", "battersea-park-tennis"],
  "dayTimeWindows": [...],
  "active": true
}
```

When loading users from DynamoDB, the `userStore.ts` automatically validates court IDs and filters out any invalid ones, logging a warning if found.

### Adding Courts to DynamoDB

When manually adding user records, ensure you use valid court IDs:

```bash
aws dynamodb put-item \
  --table-name tennis-court-users \
  --item '{
    "userId": {"S": "user-1"},
    "email": {"S": "user@example.com"},
    "courts": {"L": [
      {"S": "highbury-tennis"},
      {"S": "battersea-park-tennis"}
    ]},
    ...
  }'
```

## Testing

Court ID validation has comprehensive unit tests in `tests/court-ids.test.ts`:

```bash
cd lambda
npm test -- court-ids.test.ts
```

These tests verify:
- ✅ Type guard functions work correctly
- ✅ Validation filters invalid IDs
- ✅ Constants contain expected values
- ✅ No duplicate IDs exist

## Benefits

This strict typing system provides:

1. **Compile-time safety** - Invalid court IDs are caught by TypeScript
2. **Runtime validation** - User data from DynamoDB is validated
3. **API verification** - Integration tests ensure configurations work
4. **Documentation** - Court IDs are self-documenting in code
5. **Refactoring safety** - Renaming a court ID updates all references

## Troubleshooting

### "Invalid court ID" Warning

If you see this warning in logs:

```
Found 1 invalid court ID(s): old-court-name
Valid court IDs are: highbury-tennis, tennis-court-outdoor, ...
```

**Solution:** Update the DynamoDB record to use a valid court ID, or add the new court ID to `types/court-ids.ts` if it's a new court.

### API Validation Tests Failing

If API validation tests fail:

1. Check that the venue/activity still exists in the provider's system
2. Verify the `venueIdentifier` and `activityIdentifier` are correct
3. Check if the provider changed their API structure
4. Update court configuration in `config.ts` if needed

### TypeScript Errors on Court IDs

If you get TypeScript errors like:

```
Type '"my-court"' is not assignable to type 'CourtId'
```

**Solution:** Add the court ID to `BETTER_COURT_IDS` or `CLUBSPARK_COURT_IDS` in `types/court-ids.ts`.
