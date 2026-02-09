# Implementation Plan: Maker/Taker Fee Structure

## Overview

Implement a trading fee model to offset coordinator costs, with user-signed cancellations to eliminate coordinator cancel fee burden.

### Fee Structure
- **Maker fee**: 0.5% (50 basis points)
- **Taker fee**: 1.5% (150 basis points)
- **Cancellation fee**: None (users pay their own BCH tx fees)

### Definitions
- **Maker**: Order that rests in the orderbook (adds liquidity)
- **Taker**: Order that fills immediately or fills a resting order (removes liquidity)
- **Immediate fill**: A limit order that matches existing orders upon submission = TAKER

---

## Implementation Tasks

### Task 1: Fee Configuration Module

**Create:** `src/config/fees.ts`

```typescript
export const TRADING_FEES = {
  makerFeeBps: 50,      // 0.5% = 50 basis points
  takerFeeBps: 150,     // 1.5% = 150 basis points
};

export function calculateFee(musdAmount: bigint, isMaker: boolean): bigint {
  const bps = isMaker ? TRADING_FEES.makerFeeBps : TRADING_FEES.takerFeeBps;
  return (musdAmount * BigInt(bps)) / 10000n;
}
```

---

### Task 2: Maker/Taker Detection in Cross-Book Matching

**Modify:** `src/orderbook/OrderBook.ts`

In cross-book matching (YES BUY + NO BUY), both orders are already in the book. Use FIFO to determine maker/taker:
- Earlier order by `created_at` = **Maker**
- Later order by `created_at` = **Taker**

**Key location:** `findMintingMatches()` method (~line 543)

```typescript
// Add to DbMintingMatch interface
interface DbMintingMatch {
  // ... existing fields
  yesMakerOrTaker: 'maker' | 'taker';
  noMakerOrTaker: 'maker' | 'taker';
}

// In match detection:
const yesTime = yesOrder.created_at;
const noTime = noOrder.created_at;
const yesMakerOrTaker = yesTime <= noTime ? 'maker' : 'taker';
const noMakerOrTaker = noTime < yesTime ? 'maker' : 'taker';
```

---

### Task 3: Fee Deduction in Distribution

**Modify:** `src/orderbook/helpers/distribution.ts`

Deduct fees from MUSD amounts before sending to coordinator:

```typescript
import { calculateFee } from '../../config/fees.js';

export async function executeDistributionFromDb(
  marketId: string,
  match: DbMintingMatch,
): Promise<DistributionResult> {
  // Calculate fees based on maker/taker status
  const yesFee = calculateFee(match.yesMusdAmount, match.yesMakerOrTaker === 'maker');
  const noFee = calculateFee(match.noMusdAmount, match.noMakerOrTaker === 'maker');

  // Net amounts after fee deduction
  const yesMusdNet = match.yesMusdAmount - yesFee;
  const noMusdNet = match.noMusdAmount - noFee;

  // Total fees collected
  const totalFees = yesFee + noFee;

  // Log fee collection
  console.log(`[Distribution] Fees: YES ${yesFee} (${match.yesMakerOrTaker}), NO ${noFee} (${match.noMakerOrTaker})`);

  // Send to coordinator with net amounts
  const response = await fetch(`${COORDINATOR_URL}/markets/${marketId}/distribute`, {
    method: 'POST',
    body: JSON.stringify({
      amount: match.matchAmount.toString(),
      yesMusdAmount: yesMusdNet.toString(),  // Net after fee
      noMusdAmount: noMusdNet.toString(),    // Net after fee
      // ... rest of params
    }),
  });

  // Record fees in database
  await recordTradingFees(marketId, match, yesFee, noFee);

  return result;
}
```

---

### Task 4: Fee Tracking in Database

**Modify:** `src/db/index.ts`

Add fee tracking:

```typescript
interface TradingFee {
  id: string;
  market_id: string;
  yes_order_id: string;
  no_order_id: string;
  yes_fee_amount: string;    // BigInt as string
  no_fee_amount: string;     // BigInt as string
  yes_maker_or_taker: 'maker' | 'taker';
  no_maker_or_taker: 'maker' | 'taker';
  created_at: number;
}

export async function recordTradingFees(
  marketId: string,
  match: DbMintingMatch,
  yesFee: bigint,
  noFee: bigint,
): Promise<void> {
  const feesCollection = db.collection('trading_fees');
  await feesCollection.insertOne({
    market_id: marketId,
    yes_order_id: match.yesOrder.id,
    no_order_id: match.noOrder.id,
    yes_fee_amount: yesFee.toString(),
    no_fee_amount: noFee.toString(),
    yes_maker_or_taker: match.yesMakerOrTaker,
    no_maker_or_taker: match.noMakerOrTaker,
    created_at: Date.now(),
  });
}
```

---

### Task 5: User-Signed Cancellations (Eliminate Coordinator Cancel Fees)

**Modify:** `src/wallet/useCovenantLocking.ts`

The `cancelActiveOrder()` function already exists (lines 540-624) but isn't wired to UI. Enable it:

```typescript
// Currently calls cancelOrderFromApi() which uses coordinator
// Change to use cancelActiveOrder() which uses user signing

export function useCovenantLocking() {
  // ... existing code

  // Make cancelActiveOrder the primary cancel method
  const cancelOrder = async (orderId: string, covenantType: 'buy' | 'sell') => {
    // Use user-signed cancel (existing cancelActiveOrder function)
    return await cancelActiveOrder(orderId, covenantType);
  };

  return {
    // ... existing exports
    cancelOrder,  // User-signed cancel
  };
}
```

**Modify:** Frontend cancel button to use user-signed flow instead of API

---

### Task 6: Taker Fee for Immediate Limit Order Fills

**Modify:** `src/orderbook/routes/orders.ts`

When a limit order is submitted and matches immediately, the submitter is the taker:

```typescript
// In POST /orders endpoint (~line 247-333)

// After detecting a match for the incoming order:
if (match) {
  // Incoming order is ALWAYS the taker (they triggered the match)
  const incomingIsTaker = true;
  const restingIsMaker = true;

  // Apply fees accordingly
  // The incoming order pays taker fee (1.5%)
  // The resting order pays maker fee (0.5%)
}
```

---

## Files to Modify

| File | Changes |
|------|---------|
| `src/config/fees.ts` | **NEW** - Fee configuration and calculation |
| `src/orderbook/OrderBook.ts` | Add maker/taker detection to match results |
| `src/orderbook/helpers/distribution.ts` | Deduct fees before distribution |
| `src/db/index.ts` | Add fee tracking collection and functions |
| `src/wallet/useCovenantLocking.ts` | Wire up user-signed cancel to UI |
| `components/` (cancel buttons) | Use user-signed cancel instead of API |

---

## Verification

### Test Cases

1. **Cross-book match with equal timestamps**: Both pay average fee
2. **Cross-book match with YES first**: YES = maker (0.5%), NO = taker (1.5%)
3. **Limit order immediate fill**: Submitter = taker (1.5%)
4. **User cancellation**: User signs and broadcasts, pays BCH fee (~800 sats)
5. **Fee calculation accuracy**: Verify `(amount * bps) / 10000` is correct

### Manual Testing

1. Place YES BUY order, wait, place NO BUY order
2. Verify fees logged correctly in console
3. Verify `trading_fees` collection has correct entries
4. Cancel an order via UI, verify Cashonize prompts for signature
5. Verify coordinator is NOT involved in cancellation

---

## Fee Revenue Projection

| Daily Volume | Matches | Avg Trade | Maker Fees | Taker Fees | Total |
|--------------|---------|-----------|------------|------------|-------|
| $1,000 | 100 | $10 | $2.50 | $7.50 | **$10/day** |
| $10,000 | 500 | $20 | $25 | $75 | **$100/day** |
| $100,000 | 2000 | $50 | $250 | $750 | **$1,000/day** |

This covers coordinator operational costs (~$16-20/day at moderate volume) with significant margin.

---

## Implementation Order

1. Copy this plan to `docs/claude/maker-taker-fee-plan.md`
2. Create `src/config/fees.ts` (fee configuration)
3. Modify `OrderBook.ts` (maker/taker detection)
4. Modify `distribution.ts` (fee deduction)
5. Add database tracking
6. Enable user-signed cancellations
7. Update frontend cancel buttons
8. Test end-to-end

---

*Created: February 2026*
*Related: [Scalability Issues and Mitigations](../scalability-issues-and-mitigations.md)*
