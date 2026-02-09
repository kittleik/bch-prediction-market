# Fix: Double Fee Collection Bug

## Problem Summary

The system collects **both** maker (0.5%) AND taker (1.5%) fees from **every** fill transaction, resulting in **2% total instead of the appropriate single fee**.

| Metric | Expected | Actual | Issue |
|--------|----------|--------|-------|
| Total fees for 20 shares | **$0.1825** | **$0.40375** | **2.2x overcharge** |
| YES maker fee rate | 0.5% | 2% | +1.5% extra |
| NO taker fee rate | 1.5% | 2% | +0.5% extra |

## Root Cause

### 1. BuyOrder.cash (lines 96-98) - ALWAYS calculates both fees:
```cashscript
int makerFeeForFill = (musdAtLimitPrice * makerFeeBps) / 10000;
int takerFeeForFill = (tradeMusd * takerFeeBps) / 10000;
int totalFeesForFill = makerFeeForFill + takerFeeForFill;  // BUG: Always both!
```

### 2. Coordinator (marketActions.ts:1017-1019) - Also sums both:
```typescript
const yesMakerFee = calculateMakerFee(limitMusdAmount);
const yesTakerFee = calculateTakerFee(effectiveMusdAmount);
const yesTotalFees = yesMakerFee + yesTakerFee;  // BUG: Always both!
```

### 3. Maker/taker info exists but is never passed:
- `distribution.ts` calculates correct per-party fees using `yesMakerOrTaker`/`noMakerOrTaker`
- But this info is **NOT sent** to coordinator in `/distribute` request
- Coordinator recalculates using both fee types

---

## Fix Implementation

### Phase 1: Contract Changes - Add `isMaker` Parameter

**Files:** `contracts/BuyOrder.cash`, `contracts/SellOrder.cash`

#### BuyOrder.cash `fill()` function (line 77)

**Current signature:**
```cashscript
function fill(int fillAmount, int effectivePrice) {
```

**New signature:**
```cashscript
function fill(int fillAmount, int effectivePrice, int isMaker) {
```

**Replace lines 93-101:**
```cashscript
// BEFORE (lines 93-101):
// Calculate fees for this fill
int makerFeeForFill = (musdAtLimitPrice * makerFeeBps) / 10000;
int takerFeeForFill = (tradeMusd * takerFeeBps) / 10000;
int totalFeesForFill = makerFeeForFill + takerFeeForFill;

// Filler (taker) receives trade value minus taker fee
int fillerReceives = tradeMusd - takerFeeForFill;

// AFTER:
// Calculate single fee based on maker/taker status
int feeForFill;
if (isMaker == 1) {
    // Maker (order placed first) pays 0.5% on limit price
    feeForFill = (musdAtLimitPrice * makerFeeBps) / 10000;
} else {
    // Taker (order placed second) pays 1.5% on effective price
    feeForFill = (tradeMusd * takerFeeBps) / 10000;
}

// Order owner receives trade value minus their fee
int fillerReceives = tradeMusd - feeForFill;
```

**Update line 111:**
```cashscript
// BEFORE:
int requiredMusd = musdAtLimitPrice + makerFeeForFill;

// AFTER:
int requiredMusd = musdAtLimitPrice + feeForFill;
```

**Update line 126:**
```cashscript
// BEFORE:
int remainingMusd = covenantMusd - fillerReceives - totalFeesForFill - musdRefund;

// AFTER:
int remainingMusd = covenantMusd - fillerReceives - feeForFill - musdRefund;
```

**Update fee output validation (lines 203, 281):**
```cashscript
// BEFORE:
require(tx.outputs[X].tokenAmount >= totalFeesForFill, ...);

// AFTER:
require(tx.outputs[X].tokenAmount >= feeForFill, ...);
```

#### BuyOrder.cash `atomicFill()` function (line 334)

Same changes - add `isMaker` parameter and use single fee calculation.

#### SellOrder.cash

Mirror all BuyOrder.cash changes for the sell-side covenant.

---

### Phase 2: Orderbook Changes - Pass Maker/Taker Info

**File:** `src/orderbook/helpers/distribution.ts`

#### `executeDistribution()` - Add to request body (lines 83-96):

```typescript
body: JSON.stringify({
    amount: match.matchAmount.toString(),
    yesRecipient: match.yesOrder.maker,
    noRecipient: match.noOrder.maker,
    yesMusdAmount: match.yesMusdAmount.toString(),
    noMusdAmount: match.noMusdAmount.toString(),
    yesCovenant,
    noCovenant,
    // ADD THESE TWO LINES:
    yesMakerOrTaker: match.yesMakerOrTaker,
    noMakerOrTaker: match.noMakerOrTaker,
}),
```

#### `executeDistributionFromDb()` - Same change (lines 207-220)

---

### Phase 3: Coordinator Changes - Use Single Fee

**File:** `src/coordinator/routes/marketActions.ts`

#### 3.1 Extract maker/taker from request (~line 720)

```typescript
const {
    amount,
    yesRecipient,
    noRecipient,
    yesMusdAmount,
    noMusdAmount,
    yesCovenant,
    noCovenant,
    yesMakerOrTaker,  // ADD
    noMakerOrTaker,   // ADD
} = body;
```

#### 3.2 Calculate single fee for YES (replace lines 1017-1019)

```typescript
// BEFORE:
const yesMakerFee = calculateMakerFee(limitMusdAmount);
const yesTakerFee = calculateTakerFee(effectiveMusdAmount);
const yesTotalFees = yesMakerFee + yesTakerFee;

// AFTER:
const yesFee = yesMakerOrTaker === 'maker'
    ? calculateMakerFee(limitMusdAmount)
    : calculateTakerFee(effectiveMusdAmount);
```

#### 3.3 Pass `isMaker` to contract unlock (line 1070)

```typescript
// BEFORE:
.addInput(covenantUtxo, buyOrderContract.unlock.fill(tokenAmount, effectivePrice))

// AFTER:
const yesIsMaker = yesMakerOrTaker === 'maker' ? 1n : 0n;
.addInput(covenantUtxo, buyOrderContract.unlock.fill(tokenAmount, effectivePrice, yesIsMaker))
```

#### 3.4 Update fee output amount

All fee output `.addOutput()` calls should use `yesFee` instead of `yesTotalFees`.

#### 3.5 Same changes for NO side (lines 1453-1529)

```typescript
// Calculate single fee
const noFee = noMakerOrTaker === 'maker'
    ? calculateMakerFee(noLimitMusdAmount)
    : calculateTakerFee(noEffectiveMusdAmount);

// Pass isMaker to contract
const noIsMaker = noMakerOrTaker === 'maker' ? 1n : 0n;
.addInput(covenantUtxo, buyOrderContract.unlock.fill(tokenAmount, effectivePrice, noIsMaker))
```

---

### Phase 4: Recompile Contracts

```bash
npm run compile
```

---

### Phase 5: Migration Strategy (Grandfather Existing Covenants)

Existing locked covenants use old contract (without `isMaker` parameter).

**Option:** Keep old artifact as `BuyOrder_v1.json` and detect version:

```typescript
// In marketActions.ts
if (yesCovenant.contractVersion === 'v2') {
    // New contract: fill(amount, price, isMaker)
    const isMaker = yesMakerOrTaker === 'maker' ? 1n : 0n;
    fillTx.addInput(utxo, newContract.unlock.fill(amount, price, isMaker));
} else {
    // Old contract (v1): fill(amount, price) - accepts 2% total
    fillTx.addInput(utxo, oldContract.unlock.fill(amount, price));
}
```

Old covenants continue with 2% fee until cancelled. New covenants use correct single-fee model.

---

## Files to Modify

| File | Changes |
|------|---------|
| `contracts/BuyOrder.cash` | Add `isMaker` param, single fee logic |
| `contracts/SellOrder.cash` | Same as BuyOrder |
| `src/orderbook/helpers/distribution.ts` | Add `yesMakerOrTaker`/`noMakerOrTaker` to request |
| `src/coordinator/routes/marketActions.ts` | Extract maker/taker, calculate single fee, pass `isMaker` |

---

## Verification

### Manual Test on Chipnet

1. Create fresh market
2. Place YES BUY @ $0.55 (10 shares) - this will be **maker**
3. Wait 5 seconds
4. Place NO BUY @ $0.45 (10 shares) - this will be **taker**
5. Verify on-chain fee outputs:

| Side | Role | MUSD | Fee Rate | Expected Fee |
|------|------|------|----------|--------------|
| YES | Maker | $5.50 | 0.5% | **$0.0275** |
| NO | Taker | $4.50 | 1.5% | **$0.0675** |
| **Total** | | | | **$0.095** |

If total fees are $0.095 (not $0.20), the fix is working.
