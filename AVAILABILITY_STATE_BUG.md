# Critical Bug: Slots Never Become Unavailable

## Problem Discovery

**Date:** 2026-11-14  
**Discovered by:** Manual testing

## The Issue

The current architecture has a fundamental flaw **for Better.org.uk courts**:

### What We Assumed
- Worker fetches slots from API
- Worker writes slots with `available: true` 
- When slots become unavailable, worker updates them to `available: false`
- Stream handler detects MODIFY events where `available` changes from `false → true`
- Stream handler triggers notifications

### What Actually Happens (Better.org.uk)
- Better.org.uk API **only returns available slots**
- API does NOT return unavailable slots
- Worker writes `available: true` for returned slots
- Worker has **no way to know** which slots became unavailable
- Slots that disappear from API are never updated to `available: false`
- Stream handler never fires (no MODIFY events from false→true)

### ClubSpark Behavior (Different!)
- ✅ ClubSpark API **returns ALL slots** with status
- `Category: 0` = Available
- `Category: 1000` = Booked/Unavailable
- Worker can detect when slots change from available→unavailable
- **ClubSpark courts will work correctly!**

### Current State Table Behavior (Better courts only)
```
Run 1: API returns slots A, B, C
  → Write: A (available: true), B (available: true), C (available: true)

Run 2: API returns slots A, C (slot B was booked)
  → Write: A (available: true), C (available: true)
  → Slot B: STILL shows available: true (never updated!)
```

## Why Notifications Aren't Working

1. **First run:** All slots are INSERT operations (not MODIFY)
   - Stream handler ignores INSERTs
   - No notifications sent ✗

2. **Subsequent runs:** Slots remain `available: true`
   - No MODIFY events where available changes
   - No notifications sent ✗

3. **Manual test worked:** We manually set `available: false` then back to `true`
   - This created a MODIFY event
   - Stream handler fired correctly ✓
   - But this will NEVER happen in production!

## Root Cause

The architecture assumed we could **detect changes** in availability, but:
- Better API is **snapshot-based** (only shows current available slots)
- We need **diff-based** logic (compare current vs previous state)
- Current worker writes state but never compares or removes missing slots

## Potential Solutions

### Option 1: Diff-Based Worker (Recommended)
**What:** Worker compares API results with existing state table records

**Flow:**
```
1. Worker fetches slots from API for date D
2. Worker queries state table for all slots on date D
3. For each slot in API results:
   - If exists in state table with available=false → Update to available=true (MODIFY!)
   - If exists in state table with available=true → No change
   - If doesn't exist in state table → Insert with available=true (INSERT)
4. For each slot in state table NOT in API results:
   - Update to available=false (slot was booked/removed)
```

**Pros:**
✅ Stream handler works as designed (MODIFY events when slots become available)
✅ State table stays accurate (unavailable slots marked false)
✅ Minimal architecture changes

**Cons:**
❌ Worker needs to query state table before writing (more DynamoDB reads)
❌ More complex worker logic

### Option 2: Change Trigger to INSERT Events
**What:** Stream handler triggers on INSERT events instead of MODIFY

**Flow:**
```
1. Worker deletes old records for date D
2. Worker inserts fresh records from API (all available=true)
3. Stream handler triggers on INSERT events
4. Compare with user.lastNotifiedSlots for idempotency
```

**Pros:**
✅ Simple worker logic (just delete + insert)
✅ No need to query state table

**Cons:**
❌ Breaks semantic meaning (INSERT should be "new" not "refresh")
❌ First run sends notifications (all slots are "new")
❌ May trigger on every run if date records are deleted/recreated
❌ Harder to distinguish "actually new" vs "still available"

### Option 3: Hybrid - TTL + Diff on Missing
**What:** Let TTL remove old records, worker only marks missing slots as unavailable

**Flow:**
```
1. Worker fetches slots from API for date D
2. Worker queries state table for date D (only records from last run)
3. For slots in API: Write/update with available=true
4. For slots in state table but NOT in API: Update available=false
5. TTL cleans up old unavailable slots after 24 hours
```

**Pros:**
✅ State table doesn't grow with unavailable slots
✅ Stream handler works correctly
✅ Reasonable worker complexity

**Cons:**
❌ Still requires state table query before writes

### Option 4: Notification on First Availability (New Architecture)
**What:** Notify when a slot first appears, not when it changes from unavailable→available

**Flow:**
```
1. Worker writes slots with firstSeenAt timestamp
2. Stream handler triggers on INSERT (truly new slots)
3. Notifier checks if slot was seen in user.lastNotifiedSlots
4. Only send email for genuinely new slots
```

**Pros:**
✅ Simpler: "new slot appeared" is easier to reason about
✅ No need to track unavailable state
✅ Matches user expectation: "tell me when courts open up"

**Cons:**
❌ Different from original design (which was change-based)
❌ First run after deployment sends all existing slots

## Impact Assessment

### Current State
- ❌ **Better.org.uk courts:** Notifications NOT working in production
- ✅ **ClubSpark courts:** Will work correctly (API returns unavailable status)
- ❌ Phase 0 uses only Better courts → System appears broken
- ❌ Only worked in manual tests (artificial false→true)
- ❌ EventBridge will trigger orchestrator every 15 min
- ❌ Workers will fetch and write slots
- ❌ Stream handler will process events but find no changes for Better courts
- ❌ No emails will be sent for Better courts

### User Impact
- User will NOT receive notifications for Better courts (Phase 0)
- User WILL receive notifications for ClubSpark courts (Phase 1+)
- System appears to work (no errors) but silently fails for Better courts

## Recommended Fix

**Implement Option 1: Diff-Based Worker**

This preserves the original design intent and makes minimal changes to the architecture.

### Implementation Steps

1. **Update worker.ts:**
   - Before writing slots, query state table for existing records on that date
   - Compare API results with existing state
   - Update available=false for missing slots
   - Update available=true for returned slots (triggers MODIFY if was false)

2. **Update state record structure:**
   - Ensure we have courtDate + startTime as keys (already correct)
   - Keep available boolean field

3. **Test flow:**
   - Run 1: Insert all slots as available=true
   - Manually book a slot via Better website
   - Run 2: Worker marks that slot as available=false
   - Manually release the booking
   - Run 3: Worker updates to available=true → Stream handler fires!

### Code Changes Needed

**worker.ts:**
```typescript
// BEFORE: Just write slots
for (const slot of slots) {
  await writeToStateTable(slot);
}

// AFTER: Diff-based write
const existingSlots = await queryStateTableForDate(courtId, date);
const apiSlotKeys = new Set(slots.map(s => s.startTime));

// Mark missing slots as unavailable
for (const existing of existingSlots) {
  if (!apiSlotKeys.has(existing.startTime) && existing.available) {
    await updateSlotAvailability(existing, false);
  }
}

// Update/insert available slots
for (const slot of slots) {
  await writeToStateTable(slot, available: true);
}
```

## Next Steps

1. Review this document
2. Confirm Option 1 is the right approach
3. Implement diff-based worker logic
4. Test with real Better API bookings
5. Deploy and validate notifications work

---

**Status:** Bug identified, solution proposed, awaiting implementation
**Priority:** Critical - core feature not working
**Estimated effort:** 2-3 hours (implementation + testing)
