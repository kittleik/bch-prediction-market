# Fixes: Matching Priority, BCH Exhaustion, Dust Partial Fill

## Context

Multi-fill Chipnet testing revealed three issues:
1. Cross-book matching uses **liquidity-priority** (largest fill first) instead of industry-standard **price-time priority** (best price first) — causing suboptimal execution order for the taker
2. Market wallet BCH exhaustion silently stops multi-fill loops
3. Dust MUSD accumulates in covenants after price-improved fills

All 3 distributions completed on a fresh market, fees and amounts verified correct on-chain. The matching order is the primary improvement.

---

## Fix 1: Price-Time Priority Matching (IMPROVEMENT)

### Problem

**File:** `src/db/index.ts` line 1328-1329

```typescript
// Current: Sort by matchAmount descending (prioritize larger fills)
matches.sort((a, b) => Number(b.matchAmount - a.matchAmount));
```

With YES orders at $0.55, $0.60, $0.65 and a NO taker at $0.45, matching went $0.60 → $0.55 → $0.65 (largest amount first, then insertion order). The standard is **price-time priority**: the taker should sweep from best available price → worst. That means $0.65 → $0.60 → $0.55, giving the taker maximum price improvement on early fills.

### Fix

**File:** `src/db/index.ts` ~line 1328-1329

Replace the amount-based sort with price surplus descending + FIFO tiebreaker:

```typescript
// Price-time priority: best execution first (highest surplus = most price improvement)
// Tiebreaker: earlier maker order gets matched first (FIFO)
matches.sort((a, b) => {
  const surplusA = Number(a.yesPrice + a.noPrice - PRICE_SCALE);
  const surplusB = Number(b.yesPrice + b.noPrice - PRICE_SCALE);
  if (surplusA !== surplusB) return surplusB - surplusA;
  // FIFO: earlier maker (resting order) gets priority
  const makerTimeA = Math.min(a.yesOrder.created_at, a.noOrder.created_at);
  const makerTimeB = Math.min(b.yesOrder.created_at, b.noOrder.created_at);
  return makerTimeA - makerTimeB;
});
```

**Why this is correct:**
- Higher surplus = maker posted a more aggressive price = taker gets better effective price
- Among equal surplus (e.g. two pairs both summing to $1.05), the pair with the earlier maker matches first (rewards early liquidity provision)
- After each match executes, the loop re-queries `findCrossBookMatches()` with updated fill amounts, so subsequent matches are re-evaluated

---

## Fix 2: BCH UTXO Exhaustion (CRITICAL)

### Problem

Market wallet starts with ~50,000 sats, ~15,000 remain after market creation. Each fill TX consumes ~5,000-6,000 sats (dust outputs + miner fee). After 6 TXs (3 distributions), only 12,000 sats remained. On markets with less initial BCH or more fills, the wallet hits the 10,000 sat minimum and **fails silently** — `return c.json({ error: ... }, 500)` at `marketActions.ts:1066` has no `console.error`.

### 2a. Add BCH auto-refill before fills

**File:** `src/coordinator/routes/marketActions.ts` (~line 1062 for YES, ~line 1527 for NO)

Replace hard failure with auto-refill:

```typescript
let feeUtxo = bchUtxos.find(u => u.satoshis >= 10000n && !u.token);

if (!feeUtxo) {
  console.log(`[Coordinator] ⚠️ Market wallet low on BCH, auto-refilling...`);
  try {
    await fundMarketWallet(wallet, 50000n);
    const refreshedUtxos = await provider.getUtxos(wallet.address);
    feeUtxo = refreshedUtxos.find(u => u.satoshis >= 10000n && !u.token);
  } catch (err) {
    console.error('[Coordinator] BCH auto-refill failed:', err);
  }
}

if (!feeUtxo) {
  console.error(`[Coordinator] ❌ Market wallet needs BCH for fees`);
  return c.json({ error: 'Market wallet needs BCH for fees' }, 500);
}
```

### 2b. Create refill helper

Exported `fundMarketWallet()` from `src/coordinator/routes/markets.ts` and imported in `marketActions.ts`.

### 2c. Fix pre-flight check to use market wallet

**File:** `src/coordinator/routes/marketActions.ts` — `GET /markets/fee-utxos` endpoint

Accept optional `marketId` query param to check market-specific wallet instead of global coordinator.

**File:** `src/orderbook/routes/orders.ts` — pass marketId to pre-flight check.

---

## Fix 3: Dust Partial Fill — Sweep to Buyer (MODERATE)

### Problem

After price-improved fills, taker fees are computed on the effective (lower) price, not the limit price. This leaves small MUSD "dust" in the covenant (e.g., 15,000 raw MUSD = $0.015 in our test). The contract enters the partial fill branch, creating a continuation covenant that can never be filled (not enough MUSD for even 1 share). Without intervention, this MUSD is stranded on-chain forever.

### Fix: Detect dust + sweep via coordinatorCancel

**Step 1:** After calculating `remainingMusd`, check if it's unfillable dust (< cost of 1 share + min fee).

**Step 2:** If dust, use `sweepDustCovenant()` helper — calls `coordinatorCancel()` on the continuation covenant to return dust MUSD to buyer. Uses unconfirmed TX chaining (safe on BCH).

**Key details:**
- Uses existing `coordinatorCancel()` contract function — no contract changes needed
- Contract enforces funds go to `makerPkh` (buyer) — coordinator can't redirect
- Uses global coordinator BCH (not market wallet) for sweep fee
- Picks smallest sufficient UTXO (≥2,000 sats) since all input BCH becomes miner fee (contract requires `tx.outputs.length == 1`)
- Falls back to partial fill notification if sweep fails

---

## Critical Files

| File | Changes |
|------|---------|
| `src/db/index.ts` | Change match sort from amount-based to price-surplus-based |
| `src/coordinator/routes/marketActions.ts` | Auto-refill BCH, logging, dust sweep after fills, fee-utxos endpoint |
| `src/coordinator/routes/markets.ts` | Export `fundMarketWallet()` for reuse |
| `src/orderbook/routes/orders.ts` | Pass marketId to pre-flight BCH check |

## Verification

1. Restart coordinator and orderbook
2. Create a new test market
3. Place YES orders: 5@$0.55, 5@$0.65, 10@$0.60
4. Place NO order: 25@$0.45
5. Verify matching order is $0.65 → $0.60 → $0.55 (price-time priority)
6. Verify all 3 distributions complete (check for auto-refill log if BCH runs low)
7. Verify on-chain fee amounts are correct
8. After final NO partial fill, verify dust sweep TX on-chain (MUSD returned to buyer)
9. Verify order marked as complete (not stuck as partial) in orderbook

## Chipnet Test Results (February 6, 2026)

**Market:** `market_mlb5rf7v_flyv8x` — All 3 fixes verified on-chain.

### Distributions 1-3 (Initial multi-fill test)

| # | YES Fill TX | NO Fill TX | YES Price | NO Effective | Shares |
|---|-------------|-----------|-----------|-------------|--------|
| 1 | `053772fb...` | `d00d9b80...` | $0.65 (maker) | $0.35 (taker) | 5 |
| 2 | `08952524...` | `a0b9d8d7...` | $0.60 (maker) | $0.40 (taker) | 10 |
| 3 | `60ec98ba...` | `cf529cee...` | $0.55 (maker) | $0.45 (taker) | 5 |

- Price-time priority confirmed: $0.65 → $0.60 → $0.55
- Price improvement returned to taker: $0.50 (Dist 1) + $0.50 (Dist 2) = $1.00 total
- All 18 on-chain values across 6 TXs matched coordinator logs — zero discrepancies
- NO covenant remaining: 2,298,750 MUSD for 5 unfilled shares

### Distribution 4 (Dust sweep + auto-refill test)

Placed YES 5@$0.55 to match remaining 5 NO shares at $0.45.

| TX | TXID | Purpose |
|----|------|---------|
| YES fill | `45bb3eaa...` | Full fill, YES is TAKER (1.5% fee) |
| BCH refill | `f28f86ef...` | Auto-refill 50,000 sats (market wallet at 8,000 sats) |
| NO fill | `7c43ce34...` | Partial fill, NO is MAKER (0.5% fee), 37,500 MUSD dust |
| Dust sweep | `faa5ce8b...` | `coordinatorCancel()` returned 37,500 MUSD to buyer |

**All 3 fixes triggered in a single distribution:**
1. **Price-time priority** — correct matching order across all 4 distributions
2. **BCH auto-refill** — triggered when market wallet dropped to 8,000 sats
3. **Dust sweep** — 37,500 MUSD ($0.0375) swept back to buyer via unconfirmed TX chaining

### Aggregate Totals

| Metric | Value |
|--------|-------|
| Total shares minted | 25 (5+10+5+5) |
| Total MUSD collateral | $25.00 |
| Total maker fees | $0.0725 (71,250 raw) |
| Total taker fees | $0.16125 (161,250 raw) |
| Total fees | $0.2325 (232,500 raw) |
| Price improvement returned | $1.00 (1,000,000 raw) |
| Dust swept to buyer | $0.0375 (37,500 raw) |
| BCH auto-refills | 1 (50,000 sats) |
