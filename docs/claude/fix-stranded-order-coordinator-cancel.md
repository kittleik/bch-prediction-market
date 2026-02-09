# Fix: Stranded Order Cancel — Switch to Coordinator-Assisted Cancel

## Context

The user-signed cancel flow (`cancelOrderUserSigned`) hangs silently because Cashonize doesn't show a WalletConnect signing prompt for the cancel transaction. The cancel TX has a **covenant input** with a 671-byte redeemScript as `lockingBytecode` — Cashonize likely can't determine which key to use for signing this non-P2PKH input and silently drops the request. Lock transactions (all P2PKH inputs) work fine with the same WC flow.

**Previous fixes applied** (keep these — they're useful for future user-signed cancel attempts):
- CoordinatorPkh mismatch fix (market wallet PKH vs global)
- On-chain public key extraction + address history fallback

**This fix**: Switch stranded order cancel to the **coordinator-assisted path** (`cancelOrderFromApi`). The coordinator has the market wallet's private key and calls `coordinatorCancel()` directly — no WC signing needed.

## Problem in the Coordinator Cancel Path

The existing coordinator cancel endpoint (`POST /orders/cancel` in `src/coordinator/routes/orders.ts`) has the **same coordinatorPkh bug**:

- **Line 67**: `const coordinatorPkh = coordinator.publicKeyHash;` — always uses the GLOBAL coordinator's PKH
- **Line 127**: BCH fees from global coordinator wallet
- **Line 138**: Signs with global coordinator's private key

For MarketManager markets, the covenant was created with the **market wallet's PKH**. The endpoint reconstructs the covenant with the wrong PKH → wrong address → "UTXO not found".

## Solution

### 1. Server: `src/coordinator/routes/orders.ts`

Accept optional `marketId` in the request body. Use `getMarketWallet(marketId)` to get the correct wallet.

```diff
+ import { getMarketWallet } from '../state.js';

  orderRoutes.post('/cancel', async (c) => {
    const body = await c.req.json();
-   const { covenantType, lockTxid, lockVout, covenantParams } = body;
+   const { covenantType, lockTxid, lockVout, covenantParams, marketId } = body;

+   // Use market-specific wallet if marketId provided, otherwise global
+   const wallet = marketId ? getMarketWallet(marketId) : coordinator;

    // Line 67: use wallet PKH instead of global
-   const coordinatorPkh = coordinator.publicKeyHash;
+   const coordinatorPkh = wallet.publicKeyHash;

    // Line 127-131: use wallet for BCH fees
-   const coordUtxos = await provider.getUtxos(coordinator.tokenAddress);
+   const coordUtxos = await provider.getUtxos(wallet.tokenAddress);

    // Line 138: sign with wallet's key
-   const sigTemplate = new SignatureTemplate(coordinator.privateKey);
+   const sigTemplate = new SignatureTemplate(wallet.privateKey);

    // Line 160: use wallet's public key
-   contract.unlock.coordinatorCancel(coordinator.publicKey, sigTemplate)
+   contract.unlock.coordinatorCancel(wallet.publicKey, sigTemplate)
```

### 2. Client API: `src/services/coordinatorApi.ts`

Add `marketId` to the request interface (line ~417):

```diff
  export interface CancelCovenantOrderRequest {
    covenantType: 'buy' | 'sell';
    lockTxid: string;
    lockVout: number;
+   marketId?: string;
    covenantParams: { ... };
  }
```

### 3. Client hook: `src/wallet/useCovenantLocking.ts`

Update `cancelOrderFromApi` function signature (~line 717) to accept `marketId` and `marketCoordinatorPkh`:

```diff
  const cancelOrderFromApi = useCallback(async (
    order: FillableOrder,
-   tokenCategory: string
+   tokenCategory: string,
+   marketId?: string,
+   marketCoordinatorPkh?: string,
  ): Promise<{ success: boolean; txid?: string }> => {
```

Use market-specific PKH in covenantParams (~line 776-792):
```diff
- const [musdCategoryTxid, coordConfig] = await Promise.all([
+ const [musdCategoryTxid, coordConfig] = await Promise.all([
    getMusdCategory(),
-   getCoordinatorConfig(),
+   marketCoordinatorPkh ? Promise.resolve(null) : getCoordinatorConfig(),
  ]);
+ const effectiveCoordinatorPkh = marketCoordinatorPkh ?? coordConfig?.coordinatorPkh;
```

Use `effectiveCoordinatorPkh` in the covenantParams objects (lines ~783, 791).

Pass `marketId` in the cancel request (~line 799):
```diff
  const result = await cancelCovenantOrder({
    covenantType: order.covenantType,
    lockTxid: order.lockTxid,
    lockVout: order.lockVout,
    covenantParams,
+   marketId,
  });
```

Update the type signature in `CovenantLockingState` interface (~line 165):
```diff
- cancelOrderFromApi: (order: FillableOrder, tokenCategory: string) => Promise<...>;
+ cancelOrderFromApi: (order: FillableOrder, tokenCategory: string, marketId?: string, marketCoordinatorPkh?: string) => Promise<...>;
```

### 4. Component: `components/StrandedOrdersPanel.tsx`

Switch from `cancelOrderUserSigned` to `cancelOrderFromApi`:

```diff
- const { cancelOrderUserSigned, lockStep: cancelStep, lockError: cancelError } = useCovenantLocking();
+ const { cancelOrderFromApi, lockStep: cancelStep, lockError: cancelError } = useCovenantLocking();
```

Update the cancel call in `handleCancelOrder` (~line 92):
```diff
- const result = await cancelOrderUserSigned(order, tokenCategory, market.walletPublicKeyHash);
+ const result = await cancelOrderFromApi(order, tokenCategory, liveMarketId, market.walletPublicKeyHash);
```

Update the dependency array:
```diff
- [cancelOrderUserSigned, yesTokenCategory, noTokenCategory, market.walletPublicKeyHash]
+ [cancelOrderFromApi, yesTokenCategory, noTokenCategory, liveMarketId, market.walletPublicKeyHash]
```

## Files Changed

| File | Change |
|------|--------|
| `src/coordinator/routes/orders.ts` | Use market wallet instead of global coordinator |
| `src/services/coordinatorApi.ts` | Add `marketId` to request interface |
| `src/wallet/useCovenantLocking.ts` | Add params to `cancelOrderFromApi`, use market-specific PKH |
| `components/StrandedOrdersPanel.tsx` | Switch to `cancelOrderFromApi` |

## What stays unchanged

- `cancelOrderUserSigned` and all its fixes (coordinatorPkh, pubkey extraction, address history fallback) remain in the codebase for future use
- `extractPublicKeyFromP2PKH` and `extractPublicKeyFromHistory` helpers remain

## Verification

1. Restart coordinator server (server-side code changed)
2. Full page refresh in browser
3. Navigate to resolved market with stranded order
4. Click Cancel → Confirm in dialog
5. Console should show:
   - `[CovenantLocking] Cancelling buy order via coordinator: intent_...`
   - `[CovenantLocking] Sending cancel request to coordinator...`
   - `[CovenantLocking] Coordinator cancelled order, txid: ...`
6. **No Cashonize signing prompt** should appear (coordinator signs server-side)
7. Order disappears from stranded orders panel
8. Verify on chipnet: `https://chipnet.chaingraph.cash/tx/{txid}`
