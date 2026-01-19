# Bug Report: Cross-Book Matching Stops After First Partial Fill

## Summary

When a large order is submitted that could match multiple existing orders, the orderbook only executes **one match** and stops, leaving valid matching opportunities unfilled.

## Reproduction Steps

1. Place YES BUY orders:
   - 10 shares @ $0.25
   - 10 shares @ $0.30

2. Place NO BUY order:
   - 20 shares @ $0.75

3. **Expected:** Both YES orders should match (total 20 shares distributed)
   - YES @$0.25 + NO @$0.75 = $1.00 → 10 shares
   - YES @$0.30 + NO @$0.70 (from $0.75 NO) = $1.00 → 10 shares

4. **Actual:** Only one match executed (10 shares), leaving:
   - 10 NO BUY @ $0.75 (unmatched remainder)
   - 10 YES BUY @ $0.30 (never attempted)

## Evidence from Coordinator Log

The log shows only **one distribution** for 1,000,000 tokens (10 shares):

```
[Coordinator] 🎯 Distributing tokens for cross-book match...
  Amount: 1000000 tokens                    ← Only 10 shares, not 20
  YES MUSD: 2.5 MUSD                        ← @$0.25 per share
  NO MUSD: 7.5 MUSD                         ← @$0.75 per share
```

The YES @$0.30 order was recorded as a trade but never triggered a second distribution:
```
[DB] Recorded trade: YES 10 @ $0.30 ...     ← Trade recorded
[DB] Recorded trade: NO 10 @ $0.70 ...      ← But no distribution followed
```

## Root Cause

**File:** `src/orderbook/routes/orders.ts` (lines 248-253)

```typescript
mintingMatches = market.findMintingMatches();

if (mintingMatches.length > 0) {
  console.log(`Found ${mintingMatches.length} cross-book minting match(es)!`);

  const bestMatch = mintingMatches[0];  // ← ONLY executes first match
  // ... executes match ...
  // ← NO LOOP to continue matching remaining amounts
}
```

The `findMintingMatches()` function correctly returns **all** valid matches, but the route handler:
1. Only executes `mintingMatches[0]`
2. Does not loop to check if remaining order amounts can match with other orders
3. Stops after one match regardless of partial fill status

## Impact

- Orders sit partially filled when matches are available
- Users must manually resubmit or wait for new counterparty orders
- Reduces market efficiency and liquidity utilization

## Comparison with Same-Book Matching

Same-book matching (BUY vs SELL within YES or NO) correctly uses a while loop:

```typescript
// TokenOrderBook.matchOrder() - line 167
while (remainingAmount > 0n && i < oppositeBook.length) {
  // continues matching until fully filled
}
```

Cross-book matching lacks this continuation loop.

## Proposed Fix

After executing a match, check if the incoming order has remaining unfilled amount and re-run `findMintingMatches()` to continue matching:

```typescript
// After executing a match:
while (residualAmount > 0n) {
  const moreMatches = market.findMintingMatches();
  if (moreMatches.length === 0) break;

  // Execute next best match
  const nextMatch = moreMatches[0];
  // ... execute distribution ...
  // Update residualAmount
}
```

## Files to Modify

1. `src/orderbook/routes/orders.ts` - Add continuation loop after partial fills

---

## Implemented Fix

**Commit:** `4470d1e` (2025-01-19)

### Changes Made

#### 1. `src/orderbook/routes/orders.ts`

Replaced the single-match `if` block with a `while` loop that continues matching until no more valid matches exist:

```typescript
// Continue matching while there are valid matches
while (mintingMatches.length > 0) {
  const bestMatch = mintingMatches[0];

  // Execute distribution...
  const distResult = await executeDistribution(body.marketId, bestMatch);

  // Update filled amounts and statuses...

  // Re-check for more matches after this execution
  mintingMatches = market.findMintingMatches();
}
```

Key additions:
- Tracks all executed matches in `executedMatches` array for response
- Breaks out of loop on distribution error to prevent infinite retry
- Broadcasts orderbook updates once after all matches complete (not per-match)
- Logs total match count on completion

#### 2. `src/orderbook/OrderBook.ts`

Updated `getOpenBids()` and `getOpenAsks()` to include partially filled orders:

```typescript
// Before (bug):
getOpenBids(): BookOrder[] {
  return this.bids.filter(o => o.status === OrderStatus.Open);
}

// After (fix):
getOpenBids(): BookOrder[] {
  return this.bids.filter(o =>
    (o.status === OrderStatus.Open || o.status === OrderStatus.PartiallyFilled) &&
    (o.amount - (o.filledAmount ?? 0n)) > 0n
  );
}
```

This ensures that after a partial fill, orders with remaining amounts are still returned by `findMintingMatches()` for continued matching.

### Why Both Changes Were Needed

1. **The loop alone wasn't sufficient** - After the first match, orders were marked as `PartiallyFilled`, but `getOpenBids()` only returned `Open` orders. The loop would immediately exit because `findMintingMatches()` returned no results.

2. **The filter fix alone wasn't sufficient** - Even if partially filled orders were visible, without the loop, only one match would execute per order submission.

---

## Second Fix: Database as Source of Truth

**Commit:** (2025-01-19)

The initial fix had a bug where orders could be matched multiple times because the in-memory state wasn't properly synchronized with the database after partial fills from the coordinator.

### Root Cause of Double-Matching

When the coordinator fills a covenant order:
1. Database is updated with new `lockTxid`, `lockVout`, and `filledAmount`
2. In-memory OrderBook was NOT updated
3. Next `findMintingMatches()` call returned the same order (with stale state)

### Solution: Hybrid Approach (Option C)

Changed cross-book matching to use **database as source of truth**:

#### 1. New Database Function: `findCrossBookMatches()`

**File:** `src/db/index.ts`

```typescript
export async function findCrossBookMatches(marketId: string): Promise<DbMintingMatch[]> {
  // Query active BUY orders with locked covenants
  // Filter by status: 'open' or 'partial'
  // Calculate remaining amounts from filled_amount
  // Find pairs where YES price + NO price >= $1.00
  // Return matches sorted by best execution
}
```

#### 2. New Distribution Function: `executeDistributionFromDb()`

**File:** `src/orderbook/helpers/distribution.ts`

Works with `DbMintingMatch` (snake_case db Order fields) instead of `MintingMatch` (camelCase BookOrder fields).

#### 3. Updated Order Submission

**File:** `src/orderbook/routes/orders.ts`

```typescript
// Before: In-memory matching (had sync issues)
mintingMatches = market.findMintingMatches();

// After: Database matching (source of truth)
dbMintingMatches = await db.findCrossBookMatches(body.marketId);
```

### Architecture After Fix

```
┌─────────────────────────────────────────────────────────────────────┐
│                      CROSS-BOOK MATCHING                            │
├─────────────────────────────────────────────────────────────────────┤
│  In-Memory OrderBook         │  MongoDB (Source of Truth)           │
│  ─────────────────────       │  ────────────────────────            │
│  • getSnapshot() - display   │  • findCrossBookMatches() - matching │
│  • getSummary() - stats      │  • All order state updates           │
│  • Fast API responses        │  • Covenant UTXO tracking            │
└─────────────────────────────────────────────────────────────────────┘
```

### Benefits

1. **No more double-matching** - Database reflects actual covenant state
2. **Crash-safe** - State survives server restarts
3. **Single source of truth** - No sync issues between memory and DB
4. **~2ms overhead** - Acceptable for blockchain transactions
