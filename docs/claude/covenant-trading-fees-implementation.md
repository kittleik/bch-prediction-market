# Implementation Plan: Covenant-Based Trading Fees

**Status:** Completed (February 2026)

## Overview

Add maker/taker trading fees directly enforced in BuyOrder and SellOrder CashScript covenants.

| Component | Value |
|-----------|-------|
| Maker fee | 0.5% (50 bps) |
| Taker fee | 1.5% (150 bps) |
| Fee mechanism | Additional transaction output (on-chain) |
| Fee destination | Global fee wallet (MUSD) |
| Redemption | FREE (winners receive full $1.00 per share) |

---

## Phase 1: Configuration Updates

### 1.1 Update `src/config/fees.ts`

**Enable trading fees:**
```typescript
export const TRADING_FEES = {
  makerFeeBps: 50,   // 0.5%
  takerFeeBps: 150,  // 1.5%
} as const;
```

**Add calculation functions:**
```typescript
export function calculateTradingFee(musdAmount: bigint, feeBps: number): bigint {
  return (musdAmount * BigInt(feeBps)) / 10000n;
}

export function calculateMakerFee(tradeMusd: bigint): bigint {
  return calculateTradingFee(tradeMusd, TRADING_FEES.makerFeeBps);
}

export function calculateTakerFee(tradeMusd: bigint): bigint {
  return calculateTradingFee(tradeMusd, TRADING_FEES.takerFeeBps);
}
```

**Disable redemption fees:**
```typescript
export const REDEMPTION_FEE = {
  rate: 0,      // DISABLED
  rateBps: 0,   // DISABLED
} as const;
```

### 1.2 Create `src/config/feeWallet.ts`

**New file for global fee wallet:**
```typescript
export const FEE_WALLET_PKH_HEX: string = '...'; // Set from environment or config
export function getFeeWalletPkhBytes(): Uint8Array;
export function getFeeWalletAddress(): string;
export function getFeeWalletTokenAddress(): string;
```

---

## Phase 2: Contract Modifications

### 2.1 Update `contracts/BuyOrder.cash`

**Add 3 new constructor parameters (6 → 9 total):**
```cashscript
contract BuyOrder(
    bytes20 makerPkh,
    bytes32 tokenCategory,
    int pricePerShare,
    bytes20 makerTokenPkh,
    bytes32 musdCategory,
    bytes20 coordinatorPkh,
    bytes20 feeRecipientPkh,  // NEW
    int makerFeeBps,          // NEW (50)
    int takerFeeBps           // NEW (150)
)
```

**Modify `fill()` function:**
- Calculate `makerFee = (tradeMusd * makerFeeBps) / 10000`
- Calculate `takerFee = (tradeMusd * takerFeeBps) / 10000`
- Calculate `fillerReceives = tradeMusd - takerFee`
- Add fee output validation at end of outputs
- Update all output indices (+1 for fee output)

**Output structure changes:**

| Scenario | Before | After |
|----------|--------|-------|
| Full fill | 2 outputs | 3 outputs |
| Full fill + refund | 3 outputs | 4 outputs |
| Partial fill | 3 outputs | 4 outputs |
| Partial + refund | 4 outputs | 5 outputs |

**Partial fill fee handling:**

Fees are calculated on `fillAmount`, not total order. Each partial fill pays proportional fees:

```
Example: Order for 100 shares at $0.55
- Total order: $55.00 trade + $0.275 maker fee = $55.275 MUSD locked

Partial fill of 40 shares:
- Fill value: 40 × $0.55 = $22.00
- Maker fee (0.5% of $22): $0.11
- Taker fee (1.5% of $22): $0.33
- Fee output: $0.44 MUSD to fee wallet
- Filler receives: $22.00 - $0.33 = $21.67 MUSD
- Covenant continues with: $55.275 - $22.00 - $0.11 = $33.165 MUSD
  (remaining 60 shares × $0.55 + 0.5% maker fee)
```

The covenant validates:
```cashscript
int fillMusd = (fillAmount * effectivePrice) / 10000000;
int makerFeeForFill = (fillMusd * makerFeeBps) / 10000;
int takerFeeForFill = (fillMusd * takerFeeBps) / 10000;
int totalFeesForFill = makerFeeForFill + takerFeeForFill;

// Covenant continues with: original - fillMusd - makerFeeForFill
int remainingMusd = covenantMusd - fillMusd - makerFeeForFill;

// Fee output required for each partial fill
require(tx.outputs[feeIndex].tokenAmount >= totalFeesForFill);
```

**Modify `atomicFill()` similarly.**

### 2.2 Update `contracts/SellOrder.cash`

**Add same 3 new constructor parameters.**

**Modify `fill()` function:**
- Maker receives: `tradeMusd - makerFee`
- Taker must provide: `tradeMusd + takerFee` (validated on input)
- Fee output: `makerFee + takerFee` to fee wallet

**Modify `atomicFill()` similarly.**

### 2.3 Compile Contracts

```bash
npm run compile
```

Verify artifacts updated in `artifacts/BuyOrder.json` and `artifacts/SellOrder.json`.

---

## Phase 3: SDK Updates

### 3.1 Update `src/sdk/OrderCovenant.ts`

**Import fee wallet config:**
```typescript
import { getFeeWalletPkhBytes } from '../config/feeWallet.js';
import { TRADING_FEES, calculateMakerFee, calculateTakerFee } from '../config/fees.js';
```

**Update contract instantiation (line ~263):**
```typescript
const contract = new Contract(
  BuyOrderArtifact,
  [
    makerPkh, tokenCategory, pricePerToken, makerTokenPkh,
    musdCategory, coordinatorPkh,
    getFeeWalletPkhBytes(),                    // NEW
    BigInt(TRADING_FEES.makerFeeBps),          // NEW
    BigInt(TRADING_FEES.takerFeeBps),          // NEW
  ],
  { provider: this.provider },
);
```

**Update `createBuyOrder()` to lock trade value + maker fee:**
```typescript
const tradeMusd = amount * pricePerToken;
const makerFee = calculateMakerFee(tradeMusd);
const totalToLock = tradeMusd + makerFee;
// Lock totalToLock in covenant
```

**Update `fillBuyOrder()` to add fee output:**
```typescript
const totalFees = makerFee + takerFee;
txBuilder = txBuilder
  .addOutput({/* tokens to maker */})
  .addOutput({/* MUSD to filler: tradeMusd - takerFee */})
  .addOutput({
    to: feeWalletAddress,
    amount: 800n,
    token: { category: musdCategory, amount: totalFees },
  });
```

**Update return types to include fees:**
```typescript
interface FillOrderResult {
  // ... existing
  makerFee: bigint;
  takerFee: bigint;
  totalFees: bigint;
}
```

---

## Phase 4: Coordinator Updates

### 4.1 Update `src/coordinator/routes/marketActions.ts`

**Update contract reconstruction (where BuyOrder/SellOrder contracts are recreated):**
- Add fee parameters to constructor calls
- Pass `getFeeWalletPkhBytes()` and fee basis points

**Update fill transaction building:**
- Add fee output to all fill transactions
- Calculate and include correct fee amounts

### 4.2 Update `src/orderbook/helpers/distribution.ts`

**Update `executeDistributionFromDb()` (line ~157):**
```typescript
// Calculate actual fees
const yesFee = match.yesMakerOrTaker === 'maker'
  ? calculateMakerFee(match.yesMusdAmount)
  : calculateTakerFee(match.yesMusdAmount);

const noFee = match.noMakerOrTaker === 'maker'
  ? calculateMakerFee(match.noMusdAmount)
  : calculateTakerFee(match.noMusdAmount);

// Pass to coordinator
body: JSON.stringify({
  ...existingFields,
  yesFee: yesFee.toString(),
  noFee: noFee.toString(),
}),

// Return actual fees
return {
  ...existingFields,
  yesFee,
  noFee,
  totalFees: yesFee + noFee,
};
```

---

## Phase 5: Database Updates

### 5.1 Update fee recording calls

The database schema already supports trading fees via `TradingFeeDoc` and `recordTradingFees()` in `src/db/index.ts`.

**Update call sites to pass actual calculated fees instead of 0n.**

Added call to `recordTradingFees()` in `src/orderbook/routes/orders.ts` after successful distribution.

---

## Phase 6: Testing

### 6.1 Unit Tests

Create `tests/contracts/OrderFees.test.ts`:
- Test fee calculation correctness
- Test fee output validation in covenants
- Test partial fills with fees
- Test rejection when fee output missing/incorrect

### 6.2 Integration Tests

Create `tests/integration/trading-fees.test.ts`:
- End-to-end distribution with fee collection
- Verify fees arrive in fee wallet
- Verify database records

### 6.3 Manual Testing Checklist

- [ ] Create BuyOrder, verify maker fee locked
- [ ] Fill BuyOrder, verify taker fee deducted and fees sent to wallet
- [ ] Create SellOrder, fill and verify fees
- [ ] Partial fill with correct fee proportions
- [ ] Cross-book distribution with fees

### 6.4 Fee Calculation Test Script

Run with: `npx tsx scripts/test-fee-calculation.ts`

---

## Critical Files

| File | Changes |
|------|---------|
| `contracts/BuyOrder.cash` | Add 3 params, fee calculation, fee output |
| `contracts/SellOrder.cash` | Add 3 params, fee calculation, fee output |
| `src/config/fees.ts` | Enable trading fees, add calculations, disable redemption fees |
| `src/config/feeWallet.ts` | NEW: Global fee wallet config |
| `src/sdk/OrderCovenant.ts` | Pass fee params, add fee outputs |
| `src/coordinator/routes/marketActions.ts` | Include fees in transactions |
| `src/orderbook/helpers/distribution.ts` | Calculate and pass fees |
| `src/orderbook/routes/orders.ts` | Record trading fees after distribution |

---

## Existing Utilities Reused

- `determineMakerOrTaker()` in `src/config/fees.ts:144` - Already exists
- `MakerOrTaker` type in `src/config/fees.ts:138` - Already exists
- `recordTradingFees()` in `src/db/index.ts:1897` - Already exists
- `TradingFeeDoc` interface in `src/db/index.ts` - Already exists
- `yesMakerOrTaker`/`noMakerOrTaker` in `DbMintingMatch` - Already tracked

---

## Verification

1. **Compile contracts:** `npm run compile`
2. **Run unit tests:** `npm test`
3. **Start servers:** `npm run dev`
4. **Test on chipnet:**
   - Create market
   - Place matching YES/NO orders
   - Verify distribution creates fee output
   - Check fee wallet received MUSD
   - Verify database has fee records

---

## Fee Flow Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│ Alice (Maker) creates BuyOrder                                  │
│ Locks: $55.275 MUSD (trade value + 0.5% maker fee)             │
└─────────────────────────────────────────────────────────────────┘
                              │
                              │ Later, Bob fills the order
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│ Fill Transaction                                                │
│                                                                 │
│ Inputs:                                                         │
│   [0] Alice's BuyOrder covenant: $55.275 MUSD                  │
│   [1] Bob's tokens: 100 shares                                  │
│                                                                 │
│ Outputs:                                                        │
│   [0] Alice receives: 100 tokens                                │
│   [1] Bob receives: $54.175 MUSD (trade - taker fee)           │
│   [2] Fee wallet: $1.10 MUSD (maker + taker fees)              │
└─────────────────────────────────────────────────────────────────┘
```

---

*Implementation completed: February 2026*
