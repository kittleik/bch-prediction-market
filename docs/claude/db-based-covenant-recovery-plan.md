# DB-Based Orphaned Covenant Recovery (replacing on-chain scanner)

## Context

The on-chain brute-force scanner (`onChainCovenantScanner.ts`) is unreliable — Electrum WebSocket connections drop under the load of scanning 200+ transactions, causing the verification phase to silently fail (31 matches found but 0 verified).

**Key discovery**: The intent flow means the DB **always** has a record before a covenant is locked on-chain:

```
POST /orders/intent → DB record (status='intent')  ← DB knows about the order
Lock covenant on-chain                               ← funds locked
PUT /orders/intent/:id/confirm → DB updated          ← crash window here
```

The intent stores `maker`, `marketId`, `side`, `tokenType`, `price`, `amount` — enough to reconstruct the exact covenant address. Instead of brute-forcing 12,672 addresses, we check only the 1-3 intents the user actually created.

**Problem**: `cleanExpiredIntents()` currently **deletes** expired intents after 5 minutes. Fix: mark as `'expired'` instead.

## Architecture

```
1. User opens Portfolio → "Locked Funds" tab
2. Frontend calls GET /orders/history?maker={address}&status=expired
3. For each expired intent:
   a. Reconstruct covenant address from intent params + market data
   b. Check UTXO at that address (1 Electrum call)
   c. If UTXO exists → orphaned covenant
4. Merge with localStorage entries, show cancel buttons
```

**Advantages over on-chain scanner:**
- ~3 Electrum calls vs 200+ (no WebSocket issues)
- Works across devices (server-side DB)
- No brute-force — exact address from known params
- Fast (~2 seconds vs ~30 seconds)

## Files to modify

| File | Change |
|------|--------|
| `src/db/index.ts` | Change `cleanExpiredIntents()`: set status='expired' instead of delete |
| `src/orderbook/routes/orders.ts` | Add 'expired' to history endpoint status filter |
| `src/services/orderBookApi.ts` | Add `getExpiredIntents(maker)` API client function |
| `src/services/onChainCovenantScanner.ts` | **Replace** brute-force scanner with DB-based `checkExpiredIntents()` |
| `pages/Portfolio.tsx` | Update to use new DB-based recovery instead of heavy scanner |

No changes needed to `useCovenantLocking.ts` — existing `cancelOrphanedCovenant()` already handles cancel.

## Implementation

### 1. `src/db/index.ts` — preserve expired intents

Change `cleanExpiredIntents()` from `deleteMany` to `updateMany`:

```typescript
export async function cleanExpiredIntents(): Promise<number> {
  await ensureDb();
  const result = await ordersCollection.updateMany(
    { status: 'intent', intentExpiresAt: { $lt: Date.now() } },
    { $set: { status: 'expired' } },
  );
  return result.modifiedCount;
}
```

Also add 'expired' to `OrderStatus` type if needed.

### 2. `src/orderbook/routes/orders.ts` — expose expired intents in history

The existing `GET /orders/history` endpoint already filters by status. Add 'expired' as valid status:

```typescript
// In the history handler, add 'expired' to valid statuses
if (statusFilter && statusFilter !== 'all') {
  orders = await db.getOrdersByMaker(maker, statusFilter);
} else {
  // Include expired intents in 'all' query
  const expired = await db.getOrdersByMaker(maker, 'expired');
  // ... existing filled/partial/cancelled queries ...
  orders = [...filled, ...partial, ...cancelled, ...expired];
}
```

Also add the intent-specific fields to the response mapping:
```typescript
intentFeeType: o.intent_fee_type,
intentRequiredMusd: o.intent_required_musd,
```

### 3. `src/services/orderBookApi.ts` — frontend API client

Add function to fetch expired intents:
```typescript
export async function getExpiredIntents(maker: string): Promise<ExpiredIntent[]> {
  const res = await fetch(`${ORDERBOOK_URL}/orders/history?maker=${maker}&status=expired`);
  const data = await res.json();
  return data.orders;
}
```

### 4. `src/services/onChainCovenantScanner.ts` — replace with DB-based recovery

Replace the entire brute-force scanner with a simple flow:

```typescript
export async function checkExpiredIntentsForOrphans(
  userAddress: string,
  userTokenAddress: string,
  onProgress?: (progress: ScanProgress) => void,
): Promise<ScannedCovenant[]> {
  // 1. Fetch expired intents from DB
  const intents = await getExpiredIntents(userAddress);
  if (intents.length === 0) return [];

  // 2. Fetch markets for covenant reconstruction
  const markets = await listMarkets();

  // 3. For each intent, reconstruct covenant address and check UTXO
  const provider = new ElectrumNetworkProvider('chipnet');
  const results: ScannedCovenant[] = [];

  for (const intent of intents) {
    const market = markets.find(m => m.id === intent.marketId);
    if (!market) continue;

    // Reconstruct covenant address from intent params
    const covenantAddress = reconstructCovenantAddress(intent, market);

    // Check for UTXO at this address
    const utxos = await provider.getUtxos(covenantAddress);
    if (utxos.length > 0) {
      // Found orphaned covenant — extract details from UTXO
      results.push(buildScannedCovenant(intent, market, utxos[0]));
    }
  }

  return results;
}
```

The `reconstructCovenantAddress()` function:
- Derive makerPkh from `intent.maker` address
- Get coordinatorPkh from `market.walletPublicKeyHash`
- Get tokenCategory from market's `yesCategoryTxid`/`noCategoryTxid` (reverse BE→LE)
- Get MUSD category from coordinator API (`getMusdCategory()`)
- Get fee wallet PKH, fee rates from config
- Construct BuyOrder or SellOrder contract → return `contract.tokenAddress`

### 5. `pages/Portfolio.tsx` — simplify UI

Replace the heavy scan button with a lighter "Check for locked funds" that:
- Calls `checkExpiredIntentsForOrphans()` (fast — ~2 seconds)
- Merges results with localStorage entries
- Shows cancel buttons for orphaned covenants

The scan is fast enough to run automatically when the Locked Funds tab is opened.

## Reusable code

| What | Where |
|------|-------|
| `getMusdCategory()` | `src/services/frontendMintingOrderService.ts` (browser-safe, fetches from API) |
| `getCoordinatorPkhBytes()` | `src/config/coordinator.ts` (browser-safe) |
| `getFeeWalletPkhBytes()` | `src/config/feeWallet.ts` (browser-safe) |
| `TRADING_FEES` | `src/config/fees.ts` |
| `cancelOrphanedCovenant()` | `src/wallet/useCovenantLocking.ts` (already implemented) |
| `listMarkets()` | `src/services/coordinatorApi.ts` |
| `reverseHex()` | copy from `src/services/frontendActiveOrderService.ts:226` |

## Verification

1. Place a buy order normally → verify no orphan detected
2. Lock MUSD in covenant → kill tab before confirm → wait >5 min for intent expiry
3. Reload on different device/cleared browser → Portfolio → "Locked Funds"
4. System finds the orphaned covenant with correct market/price/amount
5. "Cancel & Reclaim" → WalletConnect sign → MUSD returned
6. Re-check shows no orphans
7. Verify filled covenants (spent UTXOs) don't appear as orphans
