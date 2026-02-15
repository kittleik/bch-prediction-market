# Secondary Market Matching (BUY vs SELL on Same Token)

## Context

**Problem**: When a user places a market BUY order and there are SELL orders at compatible prices on the same token, nothing happens. The system only supports cross-book minting (YES BUY + NO BUY). Secondary market matching (BUY vs SELL on the same token) is unimplemented.

**Three gaps identified**:
1. `requiresCovenant = orderType === 'limit'` — market orders skip covenant locking
2. `runCrossBookMatching()` returns `[]` for non-buy orders (line 603)
3. `findCrossBookMatches()` only matches YES BUY + NO BUY

**Solution**: Coordinator-mediated two-TX fill. No contract changes needed.

## Architecture: Two-TX Secondary Fill

```
TX 1: Fill SellOrder (coordinator provides MUSD, gets tokens)
  Input 0: SellOrder covenant (tokens)  |  Input 1: Coordinator MUSD  |  Input 2: BCH
  → Seller gets MUSD, coordinator gets tokens, fee wallet gets fee

TX 2: Fill BuyOrder (coordinator provides tokens from TX 1, gets MUSD back)
  Input 0: BuyOrder covenant (MUSD)  |  Input 1: Coordinator tokens  |  Input 2: BCH
  → Buyer gets tokens, coordinator gets MUSD, fee wallet gets fee
```

Coordinator is net-zero. Sequential TXs (TX 2 uses TX 1 outputs). ~3s wait between for mempool.

## Market Order Depth Pre-Computation

Market orders must NOT lock at a fixed/max price. Instead:

1. **Intent endpoint pre-computes fill depth**: Scans opposite side of the book, determines which orders would fill and the worst fill price
2. **Only lock the fillable amount**: If user wants 50 MUSD but only 17.5 MUSD of depth exists, covenant locks only 17.5 MUSD at worst fill price ($0.80)
3. **Frontend shows explanation**: "17.5 of 50 MUSD can be filled at $0.65-$0.80 (avg $0.72). Remaining 32.5 MUSD will not be locked — insufficient sell liquidity."
4. **No resting orders for unfilled market amounts**: Prevents exploitation (no $0.99 resting buy orders)

**Race condition**: If depth changes between pre-compute and fill, a small remainder may occur — this is acceptable and rests at the worst fill price (a reasonable market price).

## Files to Modify (6 files)

### 1. `src/db/index.ts` — New secondary match query

**New interface** `DbSecondaryMatch` (parallel to existing `DbMintingMatch`):
```typescript
export interface DbSecondaryMatch {
  buyOrder: Order;
  sellOrder: Order;
  matchAmount: bigint;        // min(buyRemaining, sellRemaining) in token units
  executionPrice: bigint;     // Resting (maker) order's price — PRICE_SCALE
  musdAmount: bigint;         // (matchAmount * executionPrice) / 10_000_000
  buyerMakerOrTaker: MakerOrTaker;  // FIFO: earlier = maker
  sellerMakerOrTaker: MakerOrTaker;
}
```

**New function** `findSecondaryMatches(marketId, tokenType)`:
- Query open/partial orders with locked covenants for given `tokenType`
- Separate into BUY and SELL arrays
- Match where `buyPrice >= sellPrice`
- Sort by best price, FIFO tiebreaker
- Execution price = resting (maker) order's price
- Return `DbSecondaryMatch[]`

**New function** `computeMarketOrderDepth(marketId, side, tokenType, maxMusd?)`:
- Scans the opposite side of the book (e.g., for a BUY, scan SELLs)
- Walks price levels from best to worst
- Returns `{ fillableMusd, fillableTokens, worstFillPrice, levels: [{price, amount}] }`
- Used by intent endpoint to pre-compute market order parameters

### 2. `src/coordinator/routes/marketActions.ts` — New `POST /markets/:id/secondary-fill`

New endpoint modeled after existing distribute BuyOrder fill pattern (lines 900-1298).

**Request body**:
```typescript
{
  amount: string;                    // Token amount to fill
  executionPrice: string;            // PRICE_SCALE
  musdAmount: string;
  buyerMakerOrTaker: 'maker' | 'taker';
  sellerMakerOrTaker: 'maker' | 'taker';
  buyCovenant: { lockTxid, lockVout, address, makerPkh, price, orderId, tokenCategory };
  sellCovenant: { lockTxid, lockVout, address, makerPkh, price, orderId, tokenCategory };
}
```

**TX 1 — Fill SellOrder** (coordinator provides MUSD, gets tokens):
1. Reconstruct SellOrder contract (9 params, same pattern as BuyOrder reconstruction)
2. Find SellOrder covenant UTXO on-chain
3. Find MUSD UTXO in market wallet
4. BCH fee UTXO (auto-refill if needed)
5. `sellOrderContract.unlock.fill(tokenAmount, sellerIsMakerBigInt)`
6. Outputs per SellOrder.cash:
   - Partial: [0] covenant continues, [1] MUSD to seller, [2] tokens to coordinator, [3] fee
   - Full: [0] MUSD to seller, [1] tokens to coordinator, [2] fee
7. Broadcast, wait ~3s

**TX 2 — Fill BuyOrder** (coordinator provides tokens, gets MUSD):
1. Reconstruct BuyOrder contract (9 params)
2. Find BuyOrder covenant UTXO on-chain
3. Find token UTXO in market wallet (from TX 1)
4. BCH fee UTXO
5. `buyOrderContract.unlock.fill(tokenAmount, effectivePrice, buyerIsMakerBigInt)`
6. Outputs per BuyOrder.cash (same as existing distribute pattern)
7. Broadcast

**Key contract details**:
- SellOrder.fill(fillAmount, isMaker) — NO effectivePrice. Uses embedded pricePerShare. Tokens → `tx.inputs[1].lockingBytecode` (coordinator).
- BuyOrder.fill(fillAmount, effectivePrice, isMaker) — HAS effectivePrice. Must be <= pricePerShare. Tokens → embedded makerTokenPkh. MUSD → `tx.inputs[1].lockingBytecode` (coordinator).

### 3. `src/orderbook/helpers/distribution.ts` — New `executeSecondaryFillFromDb()`

```typescript
export async function executeSecondaryFillFromDb(
  marketId: string,
  match: DbSecondaryMatch,
): Promise<SecondaryFillResult>
```
- Calls `POST /markets/:id/secondary-fill` on coordinator
- Passes covenant info from both orders (same pattern as `executeDistributionFromDb`)
- Returns `{ sellFillTxid, buyFillTxid, buyerFee, sellerFee, totalFees }`

### 4. `src/orderbook/routes/orders.ts` — Secondary matching + intent depth pre-compute

**New function** `runSecondaryMatching(marketId, side, tokenType)`:
- Pre-flight check for fee UTXOs
- Iterative while loop (same pattern as `runCrossBookMatching`):
  1. `db.findSecondaryMatches(marketId, tokenType)`
  2. Execute best match via `executeSecondaryFillFromDb()`
  3. Update orders' status/filled_amount in DB
  4. Record trading fees
  5. Update market prices
  6. Re-query for more matches
- Broadcast orderbook updates
- Wrapped in try/catch so cross-book matching still runs if this fails

**Modify intent confirm handler** (line 890):
```typescript
// NEW: Secondary matching first (try/catch so cross-book still runs on failure)
try {
  const secondaryMatches = await runSecondaryMatching(
    order.market_id, order.side, order.token_type
  );
} catch (err) {
  console.error('[Orders] Secondary matching failed, continuing to cross-book:', err);
}

// EXISTING: Cross-book matching (completely unchanged)
const executedDbMatches = await runCrossBookMatching(order.market_id, order.side);
```

**Modify intent creation** (`POST /orders/intent`):
- For market orders (`orderType === 'market'`), call `db.computeMarketOrderDepth()`
- Return additional fields: `fillableAmount`, `worstFillPrice`, `fillableTokens`
- If no depth available, return error: `NO_LIQUIDITY`

### 5. `components/TradeForm.tsx` — Market orders use covenants + depth display

**Change `requiresCovenant`** (line 249):
```typescript
const requiresCovenant = true;  // All orders need covenants for matching
```

**Market order price/amount in `handlePlaceActiveOrder`**:
```typescript
const priceValue = orderType === 'market'
  ? BigInt(Math.floor(currentPrice * 100000000))   // Use current market price initially
  : BigInt(Math.floor(parseFloat(limitPrice) * 100000000));

const tokenAmount = orderType === 'market'
  ? BigInt(Math.floor(parseFloat(amount) * 100000))
  : BigInt(Math.floor(parseFloat(shares) * 100000));
```

**After intent response, adjust for depth** (market orders only):
```typescript
if (orderType === 'market' && intent.fillableAmount) {
  // Only lock what can be filled
  actualMusdToLock = BigInt(intent.fillableAmount);
  actualPrice = BigInt(intent.worstFillPrice);
  // Show user explanation if partial fill
  if (intent.fillableAmount < requestedAmount) {
    // Show info message about partial liquidity
  }
}
```

**UI explanation**: When market order can only partially fill, show:
> "X of Y MUSD can be filled at $A-$B. Remaining Z MUSD will not be locked due to insufficient liquidity."

### 6. `src/services/orderBookApi.ts` — Updated intent response type

Update the `OrderIntent` response type to include new market order depth fields:
```typescript
export interface OrderIntent {
  intentId: string;
  feeType: 'maker' | 'taker';
  requiredMusd: string;
  // NEW: market order depth info
  fillableAmount?: string;
  fillableTokens?: string;
  worstFillPrice?: string;
  depthLevels?: { price: string; amount: string }[];
}
```

## What Stays Unchanged

- **Smart contracts**: No changes to BuyOrder.cash or SellOrder.cash
- **Cross-book minting**: `runCrossBookMatching()` and `findCrossBookMatches()` completely untouched
- **Covenant locking**: `lockBuyOrder()` and `lockSellOrder()` already work for both BUY and SELL
- **Intent flow**: `handlePlaceActiveOrder` already handles both BUY and SELL orders
- **Fee logic**: Same FIFO maker/taker, same percentages
- **Existing distribute endpoint**: Untouched, only new secondary-fill endpoint added

## Risk Mitigation

- **Files 1-3**: Purely additive (new functions/endpoints). Zero risk to existing logic.
- **File 4**: Single insertion point at line 890. Wrapped in try/catch — if secondary matching fails, cross-book matching proceeds normally.
- **File 5**: `requiresCovenant = true` changes market order flow. `handlePlaceActiveOrder` already handles both BUY and SELL. Risk is in price/amount adaptation for market orders.
- **File 6**: Type extension only.

## Documentation Updates

Add to `CURRENT_STATE.md` "Known Challenges" section (~line 780):

### Market Order Depth Race Condition

**Issue:** Market orders pre-compute fill depth at intent creation, then lock a covenant for the fillable amount only. If the orderbook changes between depth pre-computation and covenant confirmation (e.g., another user fills the resting sell orders), the market order may have a small unfilled remainder locked at the worst fill price.

**Behavior:** The remainder becomes a resting limit order at the worst fill price (a real market price, not an exploitable high price). This is acceptable since the worst fill price was already within the book's range when the user placed the order.

**Mitigation:** This is a narrow race window (typically <5 seconds between intent and confirm). The resting order can be cancelled by the user if desired.

---

## Verification

1. **Regression**: Place YES BUY @ 0.60 + NO BUY @ 0.40 → cross-book match still works
2. **Secondary (sell→buy)**: Place SELL 10 YES @ 0.65, then market BUY → buyer gets tokens, seller gets MUSD
3. **Secondary (buy→sell)**: Place BUY 10 YES @ 0.60, then market SELL → both matched
4. **Partial fills**: Place SELL 10 @ 0.65, then BUY 5 → sell order partial, 5 tokens remain
5. **Price priority**: SELL 10 @ 0.70 + SELL 10 @ 0.65, then BUY → matches $0.65 first
6. **Depth limiting**: Market BUY 50 MUSD with only 17.5 MUSD of sell depth → locks 17.5 only, frontend shows explanation
7. **No depth**: Market BUY with no sell orders → intent returns NO_LIQUIDITY error
8. **On-chain**: Verify both TXs on chaingraph.cash after chipnet test
