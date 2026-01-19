# Partial Fill Order Matching Fix Plan

**Date:** January 19, 2026
**Issue:** Orders with partial fills are not matching with new complementary orders
**Root Cause:** In-memory OrderBook not updated after covenant partial fills

---

## Problem Summary

When User 1's order is partially filled via covenant:
1. ✅ Coordinator creates new UTXO with remaining tokens
2. ✅ Database updated with new `lockTxid`/`lockVout`
3. ❌ In-memory OrderBook still has old/stale order state
4. ❌ New orders can't match because cross-book matching uses in-memory only

---

## Architecture Analysis

### Current Data Flow

```
┌─────────────────────────────────────────────────────────────────────┐
│                         ORDER SUBMISSION                             │
├─────────────────────────────────────────────────────────────────────┤
│  Frontend → POST /orders                                            │
│      │                                                              │
│      ├──► In-Memory OrderBook (instant matching)                    │
│      │         │                                                    │
│      │         └──► findMintingMatches() ──► Coordinator            │
│      │                                                              │
│      └──► MongoDB (persistence)                                     │
└─────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────┐
│                      PARTIAL FILL (via Coordinator)                  │
├─────────────────────────────────────────────────────────────────────┤
│  Coordinator fills covenant                                         │
│      │                                                              │
│      └──► POST /orders/:id/partial-fill                             │
│               │                                                     │
│               └──► MongoDB updated ✅                                │
│                    (lockTxid, lockVout, filledAmount)               │
│                                                                     │
│               ❌ In-Memory OrderBook NOT updated                     │
└─────────────────────────────────────────────────────────────────────┘
```

### Dependency Matrix

| Operation | In-Memory | Database | Notes |
|-----------|:---------:|:--------:|-------|
| Submit order | ✅ | ✅ | Both updated |
| Find cross-book matches | ✅ | - | **In-memory ONLY** |
| Partial fill update | - | ✅ | **Database ONLY** ← Problem |
| Get fillable orders | - | ✅ | Database only |
| Server restart recovery | ✅ | ✅ | Locked orders reloaded |

---

## Root Cause Details

### File: `src/orderbook/routes/covenant.ts` (Lines 400-449)

```typescript
covenantRoutes.post('/orders/:id/partial-fill', async (c) => {
  // ...
  await db.updateOrderCovenantUtxo(
    orderId,
    body.fillTxid,
    body.fillVout,
    body.filledAmount
  );
  // ❌ Missing: Update in-memory OrderBook
  // ...
});
```

### File: `src/orderbook/routes/orders.ts` (Lines 245-300)

Cross-book matching uses `findMintingMatches()` which only searches in-memory:

```typescript
const matches = orderBookManager.getMarket(body.marketId)?.findMintingMatches();
// This searches the in-memory TokenOrderBook.bids arrays
```

---

## Proposed Fix Options

### Option A: Update In-Memory After Partial Fill (Minimal Change)

**Approach:** When `/orders/:id/partial-fill` is called, also update the in-memory OrderBook.

**Changes Required:**

1. **`src/orderbook/routes/covenant.ts`** - Add in-memory update after DB update
2. **`src/orderbook/OrderBook.ts`** - Add `updateOrderUtxo()` method to modify existing order

**Pros:**
- Minimal code changes
- Keeps existing fast in-memory matching

**Cons:**
- Still maintains dual state (memory + DB)
- Risk of future sync issues

---

### Option B: Database-First for Cross-Book Matching (Recommended)

**Approach:** Change cross-book matching to query the database instead of in-memory state.

**Changes Required:**

1. **`src/orderbook/helpers/distribution.ts`** - Query database for matching orders
2. **`src/db/index.ts`** - Add `findCrossBookMatches(marketId)` function
3. **`src/orderbook/routes/orders.ts`** - Use database-based matching

**Pros:**
- Single source of truth (database)
- Crash-safe and restart-safe
- No sync issues between memory and DB
- Simpler mental model

**Cons:**
- Slightly slower (DB query vs in-memory lookup)
- Requires more code changes

---

### Option C: Hybrid - Keep In-Memory for Display, DB for Matching

**Approach:** Use in-memory for order book snapshots (API display), database for actual matching.

**Changes Required:**

1. Keep in-memory for `getSnapshot()`, `getSummary()`, recent trades
2. Move all matching logic to database queries
3. Simplify in-memory to be a cache, not source of truth

**Pros:**
- Best of both worlds
- Fast API responses for order book display
- Reliable matching via database

**Cons:**
- Most complex to implement
- Clear separation needed between cache and source-of-truth operations

---

## Recommended Implementation: Option B

Given that:
- On-chain covenants are the real source of truth
- Matching triggers blockchain transactions (already slow)
- Crash safety is important for production

**Database-first matching is the safest approach.**

### Implementation Steps

#### Step 1: Add Database Function for Cross-Book Matching

**File:** `src/db/index.ts`

Add a new function to find complementary YES/NO buy orders:

```typescript
export async function findCrossBookMatches(
  marketId: string
): Promise<Array<{ yesOrder: Order; noOrder: Order }>> {
  // Query locked buy orders for YES and NO
  // Filter by status: 'open' or 'partial'
  // Calculate remaining amounts
  // Find pairs where YES price + NO price >= 1.00
  // Return matching pairs sorted by price-time priority
}
```

#### Step 2: Create Distribution Helper Using Database

**File:** `src/orderbook/helpers/distribution.ts`

Modify `executeDistribution()` to accept database orders or create new function:

```typescript
export async function findAndExecuteDistributions(
  marketId: string
): Promise<DistributionResult[]> {
  // 1. Query database for cross-book matches
  const matches = await db.findCrossBookMatches(marketId);

  // 2. For each match, call coordinator
  // 3. Update database with results
  // 4. Return results
}
```

#### Step 3: Update Order Submission Route

**File:** `src/orderbook/routes/orders.ts`

After persisting order to database, check for matches:

```typescript
// After db.createOrder(...)
const distributions = await findAndExecuteDistributions(body.marketId);
```

#### Step 4: Remove In-Memory Dependency for Matching

**File:** `src/orderbook/routes/orders.ts`

Remove or deprecate the in-memory `findMintingMatches()` call for active markets.

#### Step 5: Simplify In-Memory to Cache-Only

**File:** `src/orderbook/OrderBook.ts`

Keep for:
- `getSnapshot()` - Order book display
- `getSummary()` - Market statistics
- `getRecentTrades()` - Trade history display

Remove from:
- `findMintingMatches()` - Move to database
- Critical matching operations

---

## Testing Plan

### Test Case 1: Basic Partial Fill Matching

1. User 1 places YES BUY 30 shares @ $0.60
2. User 2 places NO BUY 10 shares @ $0.40
3. Verify: 10 shares distributed, User 1 has 20 remaining
4. User 3 places NO BUY 10 shares @ $0.40
5. **Verify:** User 3's order matches User 1's remaining 20 shares

### Test Case 2: Server Restart Recovery

1. Create orders, execute partial fill
2. Restart orderbook server
3. Place new complementary order
4. **Verify:** Matching still works after restart

### Test Case 3: Multiple Partial Fills

1. User 1 places YES BUY 100 shares @ $0.60
2. User 2 places NO BUY 20 shares @ $0.40 → partial fill
3. User 3 places NO BUY 30 shares @ $0.40 → partial fill
4. User 4 places NO BUY 50 shares @ $0.40 → completes
5. **Verify:** All fills recorded correctly, no orphaned UTXOs

### Test Case 4: Price Priority

1. User 1 places YES BUY 10 @ $0.55
2. User 2 places YES BUY 10 @ $0.60 (better price)
3. User 3 places NO BUY 10 @ $0.40
4. **Verify:** User 2 (better price) matches first

---

## Migration Notes

- No database schema changes required
- Existing orders will work after deployment
- In-memory state rebuilt on restart from database
- Consider adding logging for match detection debugging

---

## Files to Modify

| File | Changes |
|------|---------|
| `src/db/index.ts` | Add `findCrossBookMatches()` function |
| `src/orderbook/helpers/distribution.ts` | Create database-based matching |
| `src/orderbook/routes/orders.ts` | Use database matching instead of in-memory |
| `src/orderbook/routes/covenant.ts` | (Optional) Add in-memory sync for Option A |
| `src/orderbook/OrderBook.ts` | (Optional) Deprecate `findMintingMatches()` |

---

## Estimated Effort

| Task | Complexity |
|------|------------|
| Add `findCrossBookMatches()` DB function | Medium |
| Update distribution helper | Medium |
| Update order submission route | Low |
| Testing | Medium |
| **Total** | **~4-6 hours** |

---

## Questions for Decision

1. **Option A vs B?** - Quick fix (A) or proper database-first (B)?
2. **Keep in-memory for display?** - Still useful for fast order book snapshots?
3. **Deprecate or remove?** - Should we remove in-memory matching entirely or keep as fallback?

---

*Report generated: January 19, 2026*
