# Fix: Stranded Order Cancel Stuck on "Processing"

## Problem

When a user tries to cancel a stranded order on a resolved market, clicking "Cancel" gets stuck on "Processing" — no wallet prompt appears in Cashonize, no errors in browser console.

## Root Cause

**CoordinatorPkh mismatch** between order creation and cancellation.

When orders are created via `lockBuyOrder`/`lockSellOrder` in `TradeForm.tsx`, the covenant is constructed with the **market wallet's PKH** (`market.walletPublicKeyHash`). This is the per-market HD wallet derived via MarketManager.

When `cancelOrderUserSigned` in `useCovenantLocking.ts` tries to reconstruct the covenant for cancellation, it uses `coordConfig.coordinatorPkh` from the `/config` endpoint — the **global coordinator's PKH**.

Since `coordinatorPkh` is a constructor parameter of BuyOrder/SellOrder covenants, the reconstructed contract has a different address. The redeemScript is wrong, the WalletConnect transaction is invalid, and Cashonize silently ignores the signing request.

### Evidence

- `TradeForm.tsx:722`: `coordinatorPkh: market.walletPublicKeyHash` (market-specific)
- `useCovenantLocking.ts:820`: `coordinatorPkh: coordConfig.coordinatorPkh` (global)
- `lockBuyOrder` (line 382-390) already has the correct pattern with market-specific fallback

## Fix

### 1. Type signature — `useCovenantLocking.ts:165`

Add optional `marketCoordinatorPkh` parameter:

```typescript
cancelOrderUserSigned: (order: FillableOrder, tokenCategory: string, marketCoordinatorPkh?: string) => ...
```

### 2. Function signature — `useCovenantLocking.ts:762-764`

Add the parameter:

```typescript
const cancelOrderUserSigned = useCallback(async (
  order: FillableOrder,
  tokenCategory: string,
  marketCoordinatorPkh?: string
): Promise<...> => {
```

### 3. CoordinatorPkh resolution — `useCovenantLocking.ts:799-820`

Use same pattern as `lockBuyOrder` (prefer market-specific, fallback to global):

```typescript
const [musdCategoryTxid, coordConfig] = await Promise.all([
  getMusdCategory(),
  marketCoordinatorPkh ? Promise.resolve(null) : getCoordinatorConfig(),
]);
const effectiveCoordinatorPkh = marketCoordinatorPkh ?? coordConfig?.coordinatorPkh;
// Use effectiveCoordinatorPkh in covenantParams instead of coordConfig.coordinatorPkh
```

### 4. Caller — `StrandedOrdersPanel.tsx:91`

Pass the market's walletPublicKeyHash:

```typescript
const result = await cancelOrderUserSigned(order, tokenCategory, market.walletPublicKeyHash);
```

## Risk Assessment

- **New parameter is optional** — all existing callers unaffected
- **Only one callsite** (`StrandedOrdersPanel`) uses `cancelOrderUserSigned`
- **Fallback path identical** to current behavior (global coordinator PKH)
- **Pattern already proven** in `lockBuyOrder` (line 382-390)

## Files Changed

- `src/wallet/useCovenantLocking.ts` — Type + implementation + PKH resolution
- `components/StrandedOrdersPanel.tsx` — Pass market.walletPublicKeyHash
