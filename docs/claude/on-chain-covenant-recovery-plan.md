# On-Chain Orphaned Covenant Recovery

## Context

The current localStorage-based orphan detection (already implemented) is fragile — if a user clears browser data or switches devices, their locked funds become invisible. Since covenant contracts are deterministic (same params → same address), we can **scan on-chain data** to recover orphaned covenants without localStorage.

**Key insight**: Of 9 covenant parameters, 8 are derivable from user address + market data + global constants. Only `pricePerShare` is unknown, and with the UI clamped to $0.01-$0.99, that's just **99 candidate prices** to brute-force. This makes on-chain recovery trivially fast.

## Architecture

```
localStorage (fast path)  ─┐
                            ├─ Merged & deduplicated → "Locked Funds" tab
On-chain scan (recovery)   ─┘

On-chain scan flow:
  1. Fetch user's TX history (Electrum)
  2. Find P2SH32 outputs in those TXs
  3. Build lookup table: all_markets × 99_prices × 2_types × 2_tokens
  4. Match P2SH32 outputs against lookup table
  5. Verify UTXO still unspent
  6. Exclude orders already tracked in orderbook
  7. Return orphaned covenants with full params for cancellation
```

## Files to modify

| File | Change |
|------|--------|
| `src/services/onChainCovenantScanner.ts` | **NEW** — core scanning logic |
| `pages/Portfolio.tsx` | Add "Scan Wallet" button, merge results |
| `src/services/pendingCovenantStore.ts` | Add optional `source` field |

No changes needed to `useCovenantLocking.ts` — existing `cancelOrphanedCovenant()` already handles cancel.

## Implementation

### 1. New file: `src/services/onChainCovenantScanner.ts`

**Interfaces:**

```typescript
export interface ScannedCovenant {
  lockTxid: string;
  lockVout: number;
  covenantAddress: string;
  covenantType: 'buy' | 'sell';
  tokenType: 'YES' | 'NO';
  marketId: string;
  marketQuestion?: string;
  pricePerToken: string;         // PRICE_SCALE format
  amount: string;                // token amount from UTXO
  musdLocked?: string;           // MUSD amount for buy orders
  covenantParams: {              // full params for cancel reconstruction
    makerPkh: string;
    tokenCategory: string;       // LE hex
    pricePerToken: string;
    makerTokenPkh?: string;
    makerMusdPkh?: string;
    musdCategory: string;        // LE hex
    coordinatorPkh: string;
  };
  timestamp: number;
}

export interface ScanProgress {
  phase: 'building-lookup' | 'fetching-history' | 'scanning-txs' | 'verifying-utxos' | 'done';
  current: number;
  total: number;
  message: string;
}
```

**Main function:** `scanForOrphanedCovenants(provider, userAddress, userTokenAddress, onProgress?)`

**Step A — Build covenant address lookup table:**
- For each active market from `listMarkets()`:
  - Get `coordinatorPkh` from `market.walletPublicKeyHash` (fall back to global)
  - For each token type (YES/NO category from `market.yesCategoryTxid`/`noCategoryTxid`):
    - Convert category from BE to LE: `hexToBin(reverseHex(categoryTxid))`
    - For each price $0.01-$0.99 (BigInt: `cents * 1_000_000n`):
      - Create BuyOrder contract → get `contract.tokenAddress`
      - Create SellOrder contract → get `contract.tokenAddress`
      - Store in `Map<p2sh32Hash, CovenantCandidate>`

Total: 99 × 2 × 2 × N_markets. At 10 markets = 3,960 contracts. ~2-3 seconds.

Reuse: `createBuyOrderContract()` and `createSellOrderContract()` from `src/services/covenantService.ts`.

**Step B — Scan user's TX history:**
- Get scripthash for both `userAddress` and `userTokenAddress` using existing pattern from `extractPublicKeyFromHistory()` in `useCovenantLocking.ts:244`
- Call `blockchain.scripthash.get_history` via `provider.performRequest()`
- Deduplicate TXs by txid, limit to 200 most recent
- For each TX, fetch raw hex via `provider.getRawTransaction(txid)`
- Decode with `decodeTransaction(hexToBin(rawHex))` from libauth
- For each output, detect P2SH32: `length === 35 && [0] === 0xaa && [1] === 0x20 && [34] === 0x87`
- Extract 32-byte hash from bytes 2-34, look up in our precomputed map

**Step C — Verify & filter:**
- For each matched (txid, vout, candidate):
  - Check UTXO still exists: `provider.getUtxos(candidate.tokenAddress)` → find matching txid:vout
  - If spent → skip (already filled/cancelled)
  - Cross-reference with orderbook: `getFillableOrders(candidate.marketId)` → if tracked → skip
  - Remaining = orphaned covenants

**Key byte-order details** (verified from codebase):
- `StoredMarket.yesCategoryTxid` → BE (display format) → must `reverseHex()` to LE for contracts
- `MUSD_CATEGORY` in `src/config/musd.ts` → already LE → use `getMusdCategoryBytes()` directly
- `covenantParams.tokenCategory` stored in existing `PendingCovenant` → already LE hex

### 2. Portfolio.tsx changes

**New state:**
```typescript
const [scanResults, setScanResults] = useState<ScannedCovenant[]>([]);
const [isScanning, setIsScanning] = useState(false);
const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
```

**"Scan Wallet" button** in the Locked Funds tab:
- Always visible (both when localStorage has entries and in empty state)
- In empty state: prominent CTA — "Lost funds? Scan your wallet to find locked covenants"
- Shows progress during scan (phase + current/total)

**Merged display:**
- Combine `pendingCovenants` (localStorage) with `scanResults` (on-chain)
- Deduplicate by `txid:vout` — localStorage takes priority (has richer metadata)
- On-chain results get a small "Recovered from chain" badge

**Cancel flow:**
- Convert `ScannedCovenant` → `PendingCovenant` format (trivial mapping)
- Pass to existing `cancelOrphanedCovenant()` — no changes needed

### 3. pendingCovenantStore.ts — minor addition

Add optional `source?: 'localStorage' | 'on-chain'` to `PendingCovenant` interface for UI differentiation. No functional changes.

## Reusable code

| What | Where |
|------|-------|
| `createBuyOrderContract()` | `src/services/covenantService.ts:111` |
| `createSellOrderContract()` | `src/services/covenantService.ts:144` |
| `extractPublicKeyFromHistory()` pattern | `src/wallet/useCovenantLocking.ts:244` (Electrum scripthash + history) |
| `getMusdCategoryBytes()` | `src/config/musd.ts:118` |
| `getFeeWalletPkhBytes()` | `src/config/feeWallet.ts` |
| `getElectrumProvider()` | `src/wallet/electrum.ts` |
| `cancelOrphanedCovenant()` | `src/wallet/useCovenantLocking.ts` (already implemented) |
| `listMarkets()` | `src/services/coordinatorApi.ts` |
| `getFillableOrders()` | `src/services/orderBookApi.ts` |
| `reverseHex()` | `src/services/frontendActiveOrderService.ts:226` (copy to scanner) |
| `TRADING_FEES` | `src/config/fees.ts` |

## Verification

1. Place a buy order normally → verify no orphan detected by scanner
2. Lock MUSD in covenant → kill tab before submit → clear localStorage
3. Reload → Portfolio → "Locked Funds" → click "Scan Wallet"
4. Scanner finds the orphaned covenant with correct market/price/amount
5. "Cancel & Reclaim" → WalletConnect sign → MUSD returned
6. Re-scan shows no orphans
7. Verify already-spent covenants (filled by coordinator) don't appear in results
