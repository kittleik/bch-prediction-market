# Implementation: Coordinator Fee Outputs

**Completed:** February 2026

## Overview

This document describes the implementation of fee output handling in the coordinator's `/distribute` endpoint. The CashScript contracts (BuyOrder/SellOrder) were updated to require fee outputs, and the coordinator's transaction building needed to include these outputs.

## Problem Statement

After updating the CashScript contracts to enforce maker/taker fees via output validation, the coordinator's fill transaction building was still using the old output structure without fee outputs. This caused transactions to fail contract validation.

## Solution

Added fee output to all fill transactions (YES and NO, both partial and full fills) in [marketActions.ts](../../src/coordinator/routes/marketActions.ts).

---

## Changes Made

### 1. Fee Calculation (Lines ~1019-1024 for YES, ~1452-1457 for NO)

Added fee calculation after determining partial vs full fill:

```typescript
// Calculate trading fees (maker fee from order, taker fee from filler)
const yesMakerFee = calculateMakerFee(limitMusdAmount);
const yesTakerFee = calculateTakerFee(effectiveMusdAmount);
const yesTotalFees = yesMakerFee + yesTakerFee;
const feeWalletTokenAddr = getFeeWalletTokenAddress();
```

### 2. Fee Output for PARTIAL Fill

Added after the MUSD to market wallet output:

**YES (Line ~1095):**
```typescript
// Output 3: Fees to fee wallet (maker + taker)
.addOutput({
  to: feeWalletTokenAddr,
  amount: 1000n,
  token: {
    category: musdCategory,
    amount: yesTotalFees,
  },
});
```

**NO (Line ~1555):**
```typescript
// Output 3: Fees to fee wallet (maker + taker)
.addOutput({
  to: feeWalletTokenAddr2,
  amount: 1000n,
  token: {
    category: musdCategory2,
    amount: noTotalFees,
  },
});
```

### 3. Fee Output for FULL Fill

Added after the MUSD to market wallet output:

**YES (Line ~1137):**
```typescript
// Output 2: Fees to fee wallet (maker + taker)
.addOutput({
  to: feeWalletTokenAddr,
  amount: 1000n,
  token: {
    category: musdCategory,
    amount: yesTotalFees,
  },
});
```

**NO (Line ~1597):**
```typescript
// Output 2: Fees to fee wallet (maker + taker)
.addOutput({
  to: feeWalletTokenAddr2,
  amount: 1000n,
  token: {
    category: musdCategory2,
    amount: noTotalFees,
  },
});
```

### 4. BCH Output Count Updates

Updated the output count calculation to include the fee output:

**YES (Line ~1186):**
```typescript
// Before
let numOutputs = isPartialFill ? 3 : 2;

// After
let numOutputs = isPartialFill ? 4 : 3;  // Base: partial=covenant+tokens+musd+fees, full=tokens+musd+fees
```

**NO (Line ~1635):**
```typescript
// Before
let numOutputs = isPartialFill ? 3 : 2;

// After
let numOutputs = isPartialFill ? 4 : 3;  // Base: partial=covenant+tokens+musd+fees, full=tokens+musd+fees
```

### 5. Fee Logging

Added logging for fee visibility:

```typescript
console.log(`[Coordinator]   Maker fee (0.5%): ${formatMusd(yesMakerFee)} MUSD`);
console.log(`[Coordinator]   Taker fee (1.5%): ${formatMusd(yesTakerFee)} MUSD`);
console.log(`[Coordinator]   Total fees: ${formatMusd(yesTotalFees)} MUSD -> ${feeWalletTokenAddr}`);
```

---

## Output Structure

### PARTIAL FILL

| Index | Output | Description |
|-------|--------|-------------|
| 0 | Covenant | Continues with remaining MUSD |
| 1 | Tokens | To buyer address |
| 2 | MUSD | To market wallet (effective amount) |
| 3 | **Fees** | **To fee wallet (maker + taker)** |
| 4 | Improvement | (optional) Price improvement to maker |
| 5 | Token change | (optional) Leftover tokens |
| 6 | BCH change | (optional) |

### FULL FILL

| Index | Output | Description |
|-------|--------|-------------|
| 0 | Tokens | To buyer address |
| 1 | MUSD | To market wallet (effective amount) |
| 2 | **Fees** | **To fee wallet (maker + taker)** |
| 3 | Improvement | (optional) Price improvement to maker |
| 4 | Token change | (optional) Leftover tokens |
| 5 | BCH change | (optional) |

---

## Fee Calculation Details

| Fee Type | Rate | Basis |
|----------|------|-------|
| Maker fee | 0.5% (50 bps) | Calculated on `limitMusdAmount` |
| Taker fee | 1.5% (150 bps) | Calculated on `effectiveMusdAmount` |
| Total | 2.0% combined | Sum of maker + taker |

**Imports used:**
```typescript
import { calculateMakerFee, calculateTakerFee } from '../../config/fees.js';
import { getFeeWalletTokenAddress } from '../../config/feeWallet.js';
```

---

## Related Files

| File | Purpose |
|------|---------|
| [src/coordinator/routes/marketActions.ts](../../src/coordinator/routes/marketActions.ts) | Main implementation |
| [src/config/fees.ts](../../src/config/fees.ts) | Fee calculation functions |
| [src/config/feeWallet.ts](../../src/config/feeWallet.ts) | Fee wallet address |
| [contracts/BuyOrder.cash](../../contracts/BuyOrder.cash) | Contract requiring fee output |
| [contracts/SellOrder.cash](../../contracts/SellOrder.cash) | Contract requiring fee output |

---

## Testing

### Manual Testing Checklist

- [ ] Create a new market
- [ ] Place matching YES/NO orders
- [ ] Verify distribution completes without errors
- [ ] Check fee wallet received MUSD tokens
- [ ] Verify fee amounts match expected (0.5% + 1.5% = 2% of trade)
- [ ] Test partial fill scenario
- [ ] Test full fill scenario
- [ ] Verify BCH change is calculated correctly

### Verification Commands

```bash
# Run fee calculation test script
npx tsx scripts/test-fee-calculation.ts

# Start servers
npm run dev

# Watch coordinator logs for fee output
# Look for lines like:
# [Coordinator]   Maker fee (0.5%): 0.00275 MUSD
# [Coordinator]   Taker fee (1.5%): 0.00825 MUSD
# [Coordinator]   Total fees: 0.011 MUSD -> bchtest:...
```

---

## Fee Flow Diagram

```
+-----------------------------------------------------------------+
| Alice (Maker) creates BuyOrder                                   |
| Locks: $55.275 MUSD (trade value + 0.5% maker fee)              |
+-----------------------------------------------------------------+
                              |
                              | Later, Bob fills the order
                              v
+-----------------------------------------------------------------+
| Fill Transaction                                                 |
|                                                                  |
| Inputs:                                                          |
|   [0] Alice's BuyOrder covenant: $55.275 MUSD                   |
|   [1] Bob's tokens: 100 shares                                   |
|   [2] Market wallet BCH for fees                                |
|                                                                  |
| Outputs:                                                         |
|   [0] Alice receives: 100 tokens                                 |
|   [1] Market wallet: $54.175 MUSD (effective amount)            |
|   [2] Fee wallet: $1.10 MUSD (maker + taker fees)               |
|   [3] BCH change: remaining sats                                |
+-----------------------------------------------------------------+
```

---

## Additional Fix: Frontend MUSD Locking

### Problem

After adding fee outputs to the coordinator, orders were failing with:
```
BuyOrder.cash:112 Require statement failed... Insufficient MUSD in order
require(covenantMusd >= requiredMusd, "Insufficient MUSD in order")
```

The contract expected `tradeValue + makerFee` but only `tradeValue` was locked.

### Solution

Updated `calculateMusdForBuyOrder()` in [frontendActiveOrderService.ts](../../src/services/frontendActiveOrderService.ts) to include the maker fee:

**Before (Line ~191):**
```typescript
export function calculateMusdForBuyOrder(tokenAmount: bigint, pricePerToken: bigint): bigint {
  return (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE);
}
```

**After:**
```typescript
export function calculateMusdForBuyOrder(tokenAmount: bigint, pricePerToken: bigint): bigint {
  // Calculate base trade value
  const tradeValue = (tokenAmount * pricePerToken * ONE_MUSD) / (TOKEN_SCALE * PRICE_SCALE);
  // Add maker fee (0.5%) to the locked amount
  const makerFee = calculateMakerFee(tradeValue);
  return tradeValue + makerFee;
}
```

**Import added:**
```typescript
import { TRADING_FEES, calculateMakerFee } from '../config/fees';
```

### Example

For a $6.00 trade:
- Trade value: 6,000,000 raw MUSD
- Maker fee (0.5%): 30,000 raw MUSD
- Total locked: 6,030,000 raw MUSD

This ensures the covenant has sufficient MUSD for both the trade and the fee output.

---

## Additional Fix: Coordinator Fee Deductions

### Problem

After adding fee outputs, transactions failed with:
```
Transaction violates token validation: the sum of fungible tokens in the transaction outputs exceed that of the transaction inputs for a category.
```

The fee output was being ADDED without deducting fees from other outputs.

### Solution

Updated the coordinator's fill transaction building in [marketActions.ts](../../src/coordinator/routes/marketActions.ts) to properly deduct fees:

**1. Remaining covenant MUSD (partial fills):**
```typescript
// Before
const remainingMusd = covenantMusd - limitMusdAmount;

// After - deduct maker fee too
const remainingMusd = covenantMusd - limitMusdAmount - yesMakerFee;
```

**2. Market wallet MUSD output:**
```typescript
// Before
amount: effectiveMusdAmount,

// After - deduct taker fee
const marketWalletMusd = effectiveMusdAmount - yesTakerFee;
amount: marketWalletMusd,
```

### MUSD Flow Example (Partial Fill)

For a $6.03 MUSD covenant, filling 4 tokens at $0.60 ($2.40 trade value):

| Component | Amount | Calculation |
|-----------|--------|-------------|
| Input (covenant) | 6,030,000 | — |
| Limit MUSD | 2,400,000 | 4 × $0.60 |
| Maker fee | 12,000 | 0.5% of 2,400,000 |
| Taker fee | 36,000 | 1.5% of 2,400,000 |
| **Outputs:** | | |
| Remaining covenant | 3,618,000 | 6,030,000 - 2,400,000 - 12,000 |
| Market wallet | 2,364,000 | 2,400,000 - 36,000 |
| Fee wallet | 48,000 | 12,000 + 36,000 |
| **Total outputs** | 6,030,000 | ✓ Matches input |

---

*Implementation completed: February 2026*
