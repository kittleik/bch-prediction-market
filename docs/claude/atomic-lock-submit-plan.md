# Atomic Lock+Submit: Eliminate Fee Race Condition

> **Status: IMPLEMENTED** (February 6, 2026)
> Verified on Chipnet: YES TX da82afa212b5dbb4b589ab1efa91bbbd43ab35d2b78c30589127bfa5873f9067, NO TX ac938494561174abd29cf448b8e3220ed27884315db2ea4bf37ecab76388e8e5

## Context

**Problem:** When a user places a BuyOrder, the fee type (maker 0.5% vs taker 1.5%) is checked via a pre-flight API call, but the on-chain covenant lock takes 10-30s (wallet approval). During this window, another order can arrive changing the maker/taker status, causing the covenant to lock the wrong MUSD amount.

**Current workaround:** Coordinator "honors locked fee" at fill time - if covenant only has maker fee buffer, force-fill as maker regardless of FIFO. This works but means users frequently over-lock MUSD (taker amount when they're actually a maker).

**Solution:** Intent-based atomic flow. The orderbook reserves a "slot" before the user locks their covenant, so the fee type is guaranteed. Also consolidates the current two-click UI (Lock -> Submit) into a single click.

**Bonus fix:** The existing `buildLockBuyOrderTransaction()` ignores the `feeType` parameter entirely (always defaults to taker). Fixed as part of this work.

---

## New Flow (3 Steps, 1 User Click)

```
User clicks "Place Order"
  |
  +- 1. POST /orders/intent         (instant, no wallet)
  |    -> Orderbook creates order with status='intent'
  |    -> Returns intentId, feeType, requiredMusd
  |    -> Intent is VISIBLE to future fee checks (prevents race)
  |    -> Intent is NOT matchable (can't be filled yet)
  |
  +- 2. lockBuyOrder(requiredMusd)   (wallet approval, on-chain TX)
  |    -> User approves TX in wallet
  |    -> Covenant locks exact MUSD from step 1
  |
  +- 3. PUT /orders/intent/:id/confirm   (instant)
       -> Validates covenant UTXO on-chain
       -> Transitions intent -> open
       -> Triggers cross-book matching
       -> Returns matches
```

TTL: Intents expire after 5 minutes. Background cleanup runs every 60s.

---

## Implementation Phases

### Phase 1: Database Changes
**File: `src/db/index.ts`**

1. Extend `OrderDoc.status` type: add `'intent'`
2. Add fields to `OrderDoc`:
   - `intentExpiresAt: number | null`
   - `intentFeeType: 'maker' | 'taker' | null`
   - `intentRequiredMusd: string | null`
3. Update `docToOrder()` to map new fields
4. Add `createIntent()` -- inserts order with `status: 'intent'`
5. Add `confirmIntent()` -- updates `status: 'intent'` -> `'open'`, sets covenant fields
6. Add `cleanExpiredIntents()` -- deletes expired intents
7. Modify `checkForCrossBookMatch()`:
   - Current filter: `status: { $in: ['open', 'partial'] }, lockTxid: { $ne: null }`
   - New filter: also include `status: 'intent'` where `intentExpiresAt > Date.now()`
   - Uses `$or` to combine both conditions
8. `findCrossBookMatches()` -- NO changes (already filters `lockTxid: { $ne: null }`, so intents excluded)
9. Add index: `{ status: 1, intentExpiresAt: 1 }`

### Phase 2: Orderbook Endpoints
**File: `src/orderbook/routes/orders.ts`**

1. **`POST /orders/intent`** -- New endpoint
   - Validate inputs (marketId, side, tokenType, amount, price, maker, makerPk)
   - Call `db.checkForCrossBookMatch()` -> determine feeType
   - For buy orders: calculate `requiredMusd` server-side
   - Call `db.createIntent()` with 5-min TTL
   - Return `{ intentId, feeType, requiredMusd, expiresAt }`

2. **`PUT /orders/intent/:intentId/confirm`** -- New endpoint
   - Look up intent, verify `status === 'intent'` and not expired
   - Validate covenant UTXO on-chain (reuse existing `validateCovenantUtxo`)
   - Call `db.confirmIntent()` -> transitions to `'open'`
   - Submit to in-memory `orderBookManager.submitOrder()`
   - Run cross-book matching (extracted shared function)
   - Return `{ orderId, status, matches, mintingMatches }`

3. **Extract matching logic** -- Refactor the cross-book matching loop into reusable `runCrossBookMatching()` function

4. **TTL cleanup interval** -- `setInterval` calling `db.cleanExpiredIntents()` every 60s at server startup

5. Keep `POST /orders` and `GET /check-fee-type` unchanged for backward compat

### Phase 3: Fix feeType Propagation Bug
**File: `src/services/frontendActiveOrderService.ts`**

1. Add `feeType?: 'maker' | 'taker'` to `LockBuyOrderParams` interface
2. Destructure `feeType = 'taker'` in `buildLockBuyOrderTransaction()`
3. Pass `feeType` to `calculateMusdForBuyOrder()` call

**File: `src/wallet/useCovenantLocking.ts`**

4. Add `feeType` to `buildLockBuyOrderTransaction()` call

### Phase 4: Frontend API Client
**File: `src/services/orderBookApi.ts`**

1. Add `CreateIntentRequest` / `CreateIntentResponse` interfaces
2. Add `ConfirmIntentRequest` / `ConfirmIntentResponse` interfaces
3. Add `createOrderIntent()` function -> `POST /orders/intent`
4. Add `confirmOrderIntent()` function -> `PUT /orders/intent/:intentId/confirm`

### Phase 5: Frontend Flow Consolidation
**File: `components/TradeForm.tsx`**

Replace the two-step lock+submit flow with a single-action `handlePlaceActiveOrder()`:

1. `createAndSignOrder()` -> get makerPk, signature, nonce, expiry
2. `createOrderIntent()` -> get intentId, feeType, requiredMusd
3. `lockBuyOrder({ feeType })` -> wallet TX -> lockResult
4. `confirmOrderIntent(intentId, { lockTxid, lockVout, ... })` -> matches
5. Show success

---

## Files Modified (Summary)

| File | Changes |
|------|---------|
| `src/db/index.ts` | New status, fields, createIntent, confirmIntent, cleanExpiredIntents, modified checkForCrossBookMatch |
| `src/orderbook/routes/orders.ts` | POST /orders/intent, PUT /orders/intent/:id/confirm, extract matching logic, TTL cleanup |
| `src/orderbook/server.ts` | Add TTL cleanup interval |
| `src/services/frontendActiveOrderService.ts` | Add feeType to LockBuyOrderParams, pass through to calculateMusdForBuyOrder |
| `src/wallet/useCovenantLocking.ts` | Pass feeType to buildLockBuyOrderTransaction call |
| `src/services/orderBookApi.ts` | createOrderIntent(), confirmOrderIntent() + types |
| `components/TradeForm.tsx` | Single-action handlePlaceActiveOrder, remove two-step UI |

---

## Edge Cases

| Scenario | Handling |
|----------|----------|
| Two intents arrive simultaneously for opposite sides | MongoDB serializes writes. First gets `maker`, second sees first intent and gets `taker`. |
| Intent expires before confirmation | Background cleanup deletes it. Confirm returns `410 INTENT_EXPIRED`. User can re-create. |
| Covenant locked but confirm fails (network error) | User retries confirm within 5-min TTL. Or cancels covenant on-chain. |
| Market resolved during intent | Confirm checks market status, returns error. |
| Server restart with pending intents | Intents are in MongoDB. Cleanup handles expired ones. Active intents can still be confirmed. |
| Backward compat (old POST /orders flow) | Unchanged. Old clients keep working. |

---

## Verification

### Test 1: Maker Order
1. Fresh market, no orders
2. Place YES BUY @ $0.55 via intent flow
3. Verify intent returns `feeType: 'maker'`
4. Verify covenant locks $5.5275 MUSD (not $5.5825 taker amount)
5. Verify order status transitions: intent -> open
6. Verify order appears on book

### Test 2: Taker Order
1. YES BUY @ $0.55 already on book (maker, waiting)
2. Place NO BUY @ $0.45 via intent flow
3. Verify intent returns `feeType: 'taker'`
4. Verify covenant locks $4.5675 MUSD (taker amount)
5. Verify cross-book match triggers
6. Verify correct fees: YES maker 0.5%, NO taker 1.5%

### Test 3: Race Condition Eliminated
1. User A creates YES intent @ $0.55 -> `maker`
2. User B creates NO intent @ $0.45 -> sees A's intent -> `taker`
3. Both lock and confirm
4. Both have correct fee buffers, match succeeds

### Test 4: Intent Expiry
1. Create intent, do NOT confirm
2. Wait 5+ minutes
3. Verify cleanup removes it
4. Verify new intent for same params gets fresh fee check
