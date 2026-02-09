# Implementation Plan: Flat Redemption Fee Model

## Status: IMPLEMENTED

This plan has been fully implemented. All tasks completed February 2026.

---

## Overview

Simplify from profit-based fees to **flat 5% fee on gross redemption payout**.

### Why Change from Profit-Based?

The profit-based (Kalshi) model requires tracking cost basis, but:
- CashTokens can be transferred between wallets off-platform
- Position tracking becomes inaccurate when tokens move outside our system
- Creates fee avoidance loophole: buy → transfer to new address → redeem with no fee

### Flat Fee Model

- **NO fees during trading** - Users trade freely
- **5% fee on gross redemption** - Simple, no tracking needed
- **Break-even price = $0.95** - Users must buy below this to profit

### Example

```
Buy 10 YES shares at $0.60 = $6.00 spent
Market resolves YES
Gross payout: $10.00 (10 shares × $1.00)
Fee (5%): $0.50
User receives: $9.50
Profit: $3.50
```

---

## Files Modified

| File | Changes |
|------|---------|
| `src/config/fees.ts` | Replace profit fee with flat redemption fee |
| `src/db/index.ts` | Remove position tracking, simplify to redemption fee tracking |
| `src/orderbook/helpers/distribution.ts` | Remove position tracking calls |
| `src/coordinator/routes/marketActions.ts` | Simplify to flat fee calculation |
| `src/orderbook/routes/covenant.ts` | Remove position tracking calls |
| `components/RedemptionPanel.tsx` | Simplify fee display |
| `scripts/migrate-positions.ts` | **DELETED** |
| `docs/claude/kalshi-fee-model-plan.md` | Marked as deprecated |

---

## Key Code Changes

### Fee Calculation (`src/config/fees.ts`)

```typescript
export const REDEMPTION_FEE = {
  rate: 0.05,           // 5%
  rateBps: 500,         // 500 basis points
} as const;

export function calculateRedemptionFee(tokensRedeemed: bigint): {
  grossPayout: bigint;
  feeAmount: bigint;
  netPayout: bigint;
} {
  const grossPayout = tokensRedeemed * 10n;
  const feeAmount = (grossPayout * BigInt(REDEMPTION_FEE.rateBps)) / 10000n;
  const netPayout = grossPayout - feeAmount;
  return { grossPayout, feeAmount, netPayout };
}
```

### Redemption Endpoint (`src/coordinator/routes/marketActions.ts`)

```typescript
const redeemAmount = BigInt(amount);
const { grossPayout, feeAmount, netPayout } = calculateRedemptionFee(redeemAmount);
const musdPayoutAmount = netPayout;

// Return simplified fee info
return c.json({
  musdAmount: netPayout.toString(),
  feeInfo: {
    grossPayout: grossPayout.toString(),
    feeAmount: feeAmount.toString(),
    feeRate: REDEMPTION_FEE.rate,
    netPayout: netPayout.toString(),
  },
});
```

---

## Test Scenarios

| Scenario | Gross | Fee (5%) | Net Payout |
|----------|-------|----------|------------|
| Redeem 10 shares | $10.00 | $0.50 | $9.50 |
| Redeem 1 share | $1.00 | $0.05 | $0.95 |
| Redeem 100 shares | $100.00 | $5.00 | $95.00 |

### Break-even Analysis

| Buy Price | Gross | Fee | Net | Profit/Loss |
|-----------|-------|-----|-----|-------------|
| $0.90 | $1.00 | $0.05 | $0.95 | +$0.05 |
| $0.95 | $1.00 | $0.05 | $0.95 | $0.00 (break-even) |
| $0.96 | $1.00 | $0.05 | $0.95 | -$0.01 |

---

## Verification

### Manual Testing Checklist
- [x] Create market, place matching YES/NO orders
- [x] Verify NO trading fees during distribution
- [x] Resolve market
- [x] Connect wallet, view redemption panel
- [x] Verify fee shows as 5% of gross (not profit)
- [x] Complete redemption
- [x] Verify correct amount received (gross - 5%)

---

*Implemented: February 2026*
*Replaces: kalshi-fee-model-plan.md (deprecated)*
