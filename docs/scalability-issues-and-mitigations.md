# Scalability Issues and Mitigation Strategies

## Overview

This document details the scalability challenges identified in the BCH Prediction Market smart contract architecture, with a focus on **provider fee exposure** - operations where the service provider pays transaction fees rather than the end user. Each issue includes impact analysis, cost projections, and recommended mitigations.

---

## Table of Contents

1. [Issue Summary Matrix](#issue-summary-matrix)
2. [Critical Issues](#critical-issues)
   - [ISSUE-001: Cross-Book Matching Fee Exposure](#issue-001-cross-book-matching-fee-exposure)
   - [ISSUE-002: Atomic Swap Coordinator Dependency](#issue-002-atomic-swap-coordinator-dependency)
3. [Medium Priority Issues](#medium-priority-issues)
   - [ISSUE-003: Coordinator Cancel Fee Burden](#issue-003-coordinator-cancel-fee-burden)
   - [ISSUE-004: Covenant UTXO Proliferation](#issue-004-covenant-utxo-proliferation)
4. [Low Priority Issues](#low-priority-issues)
   - [ISSUE-005: Market Creation Costs](#issue-005-market-creation-costs)
   - [ISSUE-006: Fee UTXO Inventory Management](#issue-006-fee-utxo-inventory-management)
5. [Mitigation Strategies with Implementation Details](#mitigation-strategies-with-implementation-details)
   - [Strategy 1: Implement Trading Fees](#strategy-1-implement-trading-fees-quick-win)
   - [Strategy 2: User-Initiated Distribution](#strategy-2-user-initiated-distribution-medium-term)
   - [Strategy 3: Encourage P2P Secondary Trading](#strategy-3-encourage-p2p-secondary-trading-quick-win)
   - [Strategy 4: Batch Distribution Transactions](#strategy-4-batch-distribution-transactions-medium-term)
6. [Implementation Roadmap](#implementation-roadmap)
7. [Monitoring and Metrics](#monitoring-and-metrics)
8. [Code Reference](#code-reference)

---

## Issue Summary Matrix

| ID | Issue | Severity | Provider Cost/Day | Scalability Impact |
|----|-------|----------|-------------------|-------------------|
| ISSUE-001 | Cross-Book Matching | **CRITICAL** | ~4M sats ($16) | Linear with volume |
| ISSUE-002 | Atomic Swap Dependency | **HIGH** | ~1.6M sats ($6.4) | Linear with volume |
| ISSUE-003 | Coordinator Cancel | **MEDIUM** | ~80k sats ($0.32) | Occasional |
| ISSUE-004 | UTXO Proliferation | **MEDIUM** | Indirect (dust lock) | Cumulative |
| ISSUE-005 | Market Creation | **LOW** | ~30k sats ($0.12) | Per market |
| ISSUE-006 | Fee UTXO Management | **LOW** | Operational overhead | Constant |

*Cost estimates at 1000 matches/day, BCH @ $40k*

---

## Critical Issues

### ISSUE-001: Cross-Book Matching Fee Exposure

#### Description

When complementary YES and NO buy orders are detected (prices sum to >= $1.00), the **coordinator must broadcast 2 transactions** to distribute tokens from the pre-minted supply. The coordinator pays all transaction fees for this operation.

#### Affected Code Paths

```
OrderBook detects match → POST /markets/:id/distribute
    → Coordinator broadcasts YES distribution TX (~2000 sats)
    → Coordinator broadcasts NO distribution TX (~2000 sats)
```

**Files involved:**
- `src/orderbook/helpers/distribution.ts` - Match detection and distribution trigger
- `src/coordinator/routes/marketActions.ts` - Distribution transaction building
- `contracts/ConditionalTokensMVP.cash` - `buy()` function

#### Impact Analysis

| Volume | Matches/Day | Daily Cost | Monthly Cost |
|--------|-------------|------------|--------------|
| Low | 100 | 400k sats (~$1.60) | ~$48 |
| Moderate | 1,000 | 4M sats (~$16) | ~$480 |
| High | 10,000 | 40M sats (~$160) | ~$4,800 |
| Very High | 100,000 | 400M sats (~$1,600) | ~$48,000 |

**Key Concern**: Cost scales **linearly** with trading volume. Success = higher costs.

#### Root Cause

The current architecture uses **pre-minted tokens** held by the coordinator. When users place matching orders, the coordinator must:
1. Verify the match
2. Build a transaction spending from coordinator's token UTXOs
3. Sign and broadcast the transaction
4. Pay the transaction fee

Users cannot directly trigger token distribution because:
- Tokens are held by coordinator wallet
- `ConditionalTokensMVP.buy()` requires coordinator to provide token inputs

#### Recommended Mitigations

**Option A: User-Initiated Distribution (Recommended)**

Redesign the distribution flow so users broadcast the matching transaction:

```
Current:  User submits order → Orderbook → Coordinator broadcasts
Proposed: User submits order → Orderbook returns unsigned TX → User signs & broadcasts
```

**Implementation sketch:**
1. When match detected, build distribution TX with user inputs
2. Return partially-signed TX to user via API
3. User's wallet completes signing and broadcasts
4. User pays the ~2000 sat fee

**Pros:**
- Eliminates provider fee exposure for matching
- Scales infinitely without provider cost increase

**Cons:**
- More complex UX (user must approve TX)
- Requires wallet support for multi-input signing
- Coordination challenge for 2-party matches

**Option B: Trading Fees to Offset Costs**

Charge a small trading fee that covers operational costs:

```
Fee = 0.1% of trade value
Example: $100 trade → $0.10 fee → 10,000 sats (at $10k/BCH)

Break-even analysis:
- Cost per match: ~4000 sats
- Required fee income: 4000 sats per match
- At 0.1% fee: Need $40 trade value minimum
```

**Pros:**
- Simple to implement
- Industry standard (Polymarket charges 2%)
- Predictable revenue

**Cons:**
- Reduces competitiveness
- Still requires provider to front fees

**Option C: Batch Distribution Transactions**

Combine multiple matches into a single transaction:

```
Current:  Match 1 → TX1, Match 2 → TX2, Match 3 → TX3 (3 TXs)
Proposed: Match 1,2,3 → Single TX with multiple outputs (1 TX)
```

**Potential savings:**
- Base TX overhead: ~200 bytes
- Per-match marginal: ~100 bytes
- 10 matches: 1200 bytes vs 4000 bytes (70% reduction)

**Pros:**
- Significant fee reduction
- No UX changes required

**Cons:**
- Increased latency (must wait for batch window)
- More complex error handling
- Single TX failure affects multiple users

---

### ISSUE-002: Atomic Swap Coordinator Dependency

#### Description

When matching a BuyOrder covenant with a SellOrder covenant (secondary market trading), the coordinator orchestrates the `atomicFill()` operation and pays the transaction fees.

#### Affected Code Paths

```
BuyOrder covenant + SellOrder covenant detected
    → Coordinator calls BuyOrder.atomicFill()
    → Coordinator calls SellOrder.atomicFill()
    → Single TX, coordinator pays ~1600 sats
```

**Files involved:**
- `contracts/BuyOrder.cash` - `atomicFill()` function
- `contracts/SellOrder.cash` - `atomicFill()` function
- `src/coordinator/routes/marketActions.ts` - Atomic swap building

#### Impact Analysis

| Volume | Swaps/Day | Daily Cost | Monthly Cost |
|--------|-----------|------------|--------------|
| Low | 100 | 160k sats (~$0.64) | ~$19 |
| Moderate | 500 | 800k sats (~$3.20) | ~$96 |
| High | 5,000 | 8M sats (~$32) | ~$960 |

#### Root Cause

The `atomicFill()` functions require:
- Input 0: SellOrder covenant (tokens)
- Input 1: BuyOrder covenant (MUSD)

Neither covenant holder can unilaterally spend the other's covenant, so a trusted third party (coordinator) must:
1. Identify matching covenants
2. Build the combined transaction
3. Provide signatures for both covenants (if coordinator-signed)
4. Broadcast and pay fees

#### Recommended Mitigations

**Option A: Encourage P2P Fills Instead of Atomic Swaps**

The regular `fill()` functions on BuyOrder and SellOrder are **user-paid**:
- `BuyOrder.fill()`: Taker provides tokens, pays fee
- `SellOrder.fill()`: Taker provides MUSD, pays fee

**Strategy:**
1. UI prominently displays fillable orders
2. One-click "Fill Order" button for users
3. Atomic swaps only as fallback when P2P not possible

**Pros:**
- Uses existing contracts
- No code changes required
- Fees shift to takers

**Cons:**
- Requires active takers
- May reduce liquidity matching speed

**Option B: Modify atomicFill to Accept User Signatures**

Allow either party (buyer or seller) to initiate and pay for the atomic swap:

```cashscript
// Modified atomicFill - accepts initiator signature
function atomicFill(
    int fillAmount,
    bytes25 counterpartyLockingBytecode,
    pubkey initiatorPk,
    sig initiatorSig
) {
    // Verify initiator is either buyer or seller
    require(
        hash160(initiatorPk) == makerPkh ||
        hash160(initiatorPk) == counterpartyPkh,
        "Not a party to this swap"
    );
    require(checkSig(initiatorSig, initiatorPk), "Invalid initiator sig");
    // ... rest of atomicFill logic
}
```

**Pros:**
- Eliminates coordinator fee exposure
- Maintains atomic swap capability

**Cons:**
- Requires contract redeployment
- Complex signature coordination between parties

---

## Medium Priority Issues

### ISSUE-003: Coordinator Cancel Fee Burden

#### Description

The `coordinatorCancel()` function allows server-side order cancellation but requires the coordinator to pay the transaction fee (~800 sats per cancel).

#### Affected Code Paths

```
User requests cancel via API
    → Coordinator signs coordinatorCancel()
    → Coordinator broadcasts, pays ~800 sats
    → MUSD/tokens return to maker (enforced by contract)
```

**Files involved:**
- `contracts/BuyOrder.cash` - `coordinatorCancel()` function
- `contracts/SellOrder.cash` - `coordinatorCancel()` function

#### Impact Analysis

| Scenario | Cancels/Day | Daily Cost |
|----------|-------------|------------|
| Normal | 50 | 40k sats (~$0.16) |
| High Volatility | 500 | 400k sats (~$1.60) |
| Market Panic | 5,000 | 4M sats (~$16) |

**Risk**: During market volatility, mass cancellations could spike costs.

#### Root Cause

`coordinatorCancel()` exists because some wallets (e.g., Cashonize via WalletConnect) cannot sign covenant spending transactions. The coordinator provides a fallback.

#### Recommended Mitigations

**Option A: Charge Cancellation Fee**

Deduct a small fee from the returned funds:

```
Current:  Cancel 100 MUSD → Return 100 MUSD to maker
Proposed: Cancel 100 MUSD → Return 99.9 MUSD to maker (0.1% fee)
```

**Implementation:** Modify the cancel logic in coordinator to retain a portion.

**Note:** This would require contract changes since current contracts enforce `tokenAmount >= tx.inputs[0].tokenAmount`.

**Option B: Prioritize User-Side Cancellation**

Educate users and improve UX for `cancel()` (maker-signed):
1. Add prominent "Cancel Order" button in UI
2. Guide users through wallet signing
3. Only use `coordinatorCancel()` when wallet signing unavailable

**Option C: Rate Limiting**

Implement rate limits on `coordinatorCancel()`:
- Max 10 coordinator cancels per user per hour
- Beyond limit, users must use `cancel()` themselves

---

### ISSUE-004: Covenant UTXO Proliferation

#### Description

Partial fills of BuyOrder/SellOrder covenants create new covenant UTXOs, each requiring 800 sats dust. Over time, this locks up significant BCH in dust.

#### Example Scenario

```
Order: Buy 1000 tokens @ $0.50
    Fill 1: 200 tokens → New covenant with 800 tokens (800 sats dust)
    Fill 2: 300 tokens → New covenant with 500 tokens (800 sats dust)
    Fill 3: 500 tokens → Covenant consumed

Total dust locked: 1600 sats (fills 1 & 2)
```

#### Impact Analysis

| Fills/Day | Partial % | New UTXOs | Daily Dust Lock |
|-----------|-----------|-----------|-----------------|
| 1,000 | 30% | 300 | 240k sats |
| 10,000 | 30% | 3,000 | 2.4M sats |
| 100,000 | 30% | 30,000 | 24M sats |

**Cumulative effect:** Over months, millions of sats locked in dust.

#### Root Cause

Bitcoin Cash UTXO model requires minimum dust output. Covenant continuation creates new UTXO each partial fill.

#### Recommended Mitigations

**Option A: Encourage Full Fills**

UI/UX changes to favor complete order fills:
- Display "Fill Entire Order" prominently
- Show dust cost for partial fills
- Minimum fill amount enforcement (e.g., 10% of order)

**Option B: Covenant Consolidation**

Periodic script to consolidate partially-filled covenants:
1. Identify small covenant UTXOs from same maker
2. Cancel and recreate as single larger covenant
3. Run during low-activity periods

**Option C: Increase Minimum Order Size**

Set minimum order size high enough that partial fills are less impactful:
- Minimum 10 MUSD order value
- Reduces frequency of small covenant UTXOs

---

## Low Priority Issues

### ISSUE-005: Market Creation Costs

#### Description

Creating a new market requires the coordinator to pay for:
- 3 pre-genesis transactions (~1500 sats each)
- 1 genesis transaction (~500 sats)
- Total: ~5000 sats per market

#### Impact Analysis

At 10 markets/day: ~50k sats/day (~$0.20)

**Assessment:** Low impact, acceptable operational cost.

#### Recommended Mitigation

**Market Creation Fee:**
Charge market creators a small fee (e.g., 0.001 BCH = 100k sats) to cover creation costs and provide margin.

---

### ISSUE-006: Fee UTXO Inventory Management

#### Description

The coordinator needs a supply of small BCH UTXOs (7000+ sats each) for transaction fees. Without proper management:
- Large UTXOs waste sats as excess fees
- Running out of UTXOs blocks operations

#### Current State

The `check-coordinator-utxos.ts` script monitors inventory. Manual splitting via `split-coordinator-utxo.ts` is required.

#### Recommended Mitigation

**Automated UTXO Management:**

```typescript
// Pseudo-code for automatic UTXO management
async function manageFeeutxos() {
    const utxos = await getCoordinatorUtxos();
    const feeUtxos = utxos.filter(u => u.value >= 7000 && u.value <= 20000 && !u.token);

    if (feeUtxos.length < MIN_FEE_UTXOS) {
        // Split large UTXO into fee-sized chunks
        const largeUtxo = utxos.find(u => u.value > 100000 && !u.token);
        await splitUtxo(largeUtxo, 7000, 20); // Create 20 UTXOs of 7000 sats
    }

    if (feeUtxos.length > MAX_FEE_UTXOS) {
        // Consolidate during low activity
        await consolidateUtxos(feeUtxos.slice(MAX_FEE_UTXOS));
    }
}

// Run every hour
setInterval(manageFeeutxos, 3600000);
```

---

## Mitigation Strategies with Implementation Details

This section provides concrete implementation guidance based on the current smart contract logic.

---

### Strategy 1: Implement Trading Fees (Quick Win)

**Effort:** Low | **Impact:** Medium | **Timeline:** 1-2 weeks

#### Current Architecture Analysis

The distribution flow currently works as follows:

1. Orderbook detects cross-book match in `src/orderbook/OrderBook.ts`
2. Calls `executeDistributionFromDb()` in `src/orderbook/helpers/distribution.ts`
3. Coordinator endpoint `POST /markets/:id/distribute` handles the actual token transfer
4. Coordinator uses coordinator wallet to pay all fees

#### Implementation Approach

**Step 1: Modify Distribution to Deduct Fees**

The `ConditionalTokensMVP.buy()` function validates token amounts sent to buyers:

```cashscript
// Current: contracts/ConditionalTokensMVP.cash lines 87-92
require(tx.outputs[3].tokenCategory == yesCategory, "YES to buyer");
require(tx.outputs[3].tokenAmount == amount, "YES amount");
require(tx.outputs[4].tokenCategory == noCategory, "NO to buyer");
require(tx.outputs[4].tokenAmount == amount, "NO amount");
```

**Option A: Off-Chain Fee Deduction (No Contract Changes)**

Keep contracts unchanged. Deduct fees before distribution:

```typescript
// Modify: src/coordinator/routes/marketActions.ts - distribute endpoint

const TRADING_FEE_BPS = 10; // 0.1% = 10 basis points

// Calculate fee before distribution
const matchAmount = BigInt(body.amount);
const feeAmount = (matchAmount * BigInt(TRADING_FEE_BPS)) / 10000n;
const netToUser = matchAmount - feeAmount;

// Distribute netToUser to buyer, retain feeAmount in coordinator's token inventory
// The fee is retained as YES/NO tokens which can be redeemed later
```

**Pros:** No contract redeployment needed
**Cons:** Fee collected as tokens, not MUSD (requires redemption step)

**Option B: MUSD Fee Deduction (Preferred)**

Deduct fee from MUSD collected from buyers before token distribution:

```typescript
// Modify: src/orderbook/helpers/distribution.ts

export async function executeDistributionFromDb(
  marketId: string,
  match: DbMintingMatch,
): Promise<DistributionResult> {
  const TRADING_FEE_BPS = 10; // 0.1%

  // Calculate MUSD fees to retain
  const yesFee = (match.yesMusdAmount * BigInt(TRADING_FEE_BPS)) / 10000n;
  const noFee = (match.noMusdAmount * BigInt(TRADING_FEE_BPS)) / 10000n;

  // Send reduced MUSD to contract, retain fee
  const body = {
    amount: match.matchAmount.toString(),
    yesMusdAmount: (match.yesMusdAmount - yesFee).toString(),
    noMusdAmount: (match.noMusdAmount - noFee).toString(),
    // ... rest of params
  };

  // Fee (yesFee + noFee) remains in coordinator's MUSD balance
}
```

**Step 2: Fee Collection Tracking**

Add database table for fee tracking:

```sql
CREATE TABLE trading_fees (
  id SERIAL PRIMARY KEY,
  market_id TEXT NOT NULL,
  match_id TEXT,
  fee_amount BIGINT NOT NULL,
  fee_currency TEXT DEFAULT 'MUSD',
  collected_at TIMESTAMP DEFAULT NOW()
);
```

**Step 3: Fee Configuration**

```typescript
// src/config/fees.ts
export const TRADING_FEES = {
  crossBookMatchBps: 10,    // 0.1% on cross-book matches
  atomicSwapBps: 5,         // 0.05% on atomic swaps (optional)
  minimumFeeMusd: 100n,     // Minimum 0.0001 MUSD
};
```

---

### Strategy 2: User-Initiated Distribution (Medium Term)

**Effort:** High | **Impact:** High | **Timeline:** 4-8 weeks

#### Current Flow Analysis

```
Current Flow:
1. User places BuyOrder → Covenant locked on-chain
2. Orderbook detects cross-book match (YES + NO buy prices sum >= $1)
3. Orderbook calls Coordinator: POST /markets/:id/distribute
4. Coordinator builds TX with:
   - Input: Coordinator's token supply UTXOs
   - Outputs: YES tokens to buyer, NO tokens to buyer
5. Coordinator signs and broadcasts (PAYS FEE)
```

#### Target Architecture

```
Proposed Flow:
1. User places BuyOrder → Covenant locked on-chain
2. Orderbook detects match, returns unsigned TX to frontend
3. Frontend prompts user to sign and broadcast
4. User pays fee (~2000 sats)
```

#### Implementation Steps

**Step 1: Create New Orderbook Endpoint**

```typescript
// Add to: src/orderbook/routes/orders.ts

router.get('/markets/:id/pending-distributions', async (c) => {
  const marketId = c.req.param('id');
  const userAddress = c.req.query('address');

  // Find matches where this user is a participant
  const pendingMatches = await db.query(`
    SELECT m.* FROM minting_matches m
    JOIN orders yo ON m.yes_order_id = yo.id
    JOIN orders no ON m.no_order_id = no.id
    WHERE m.market_id = $1
    AND m.status = 'pending'
    AND (yo.maker = $2 OR no.maker = $2)
  `, [marketId, userAddress]);

  // For each match, build unsigned distribution TX
  const unsignedTxs = await Promise.all(
    pendingMatches.map(m => buildUnsignedDistributionTx(m))
  );

  return c.json({ pendingDistributions: unsignedTxs });
});
```

**Step 2: Build Unsigned Transaction**

The challenge is that the current contract requires coordinator's token UTXOs. Two approaches:

**Approach A: Pre-Authorized Token Claim (New Contract Function)**

Add a new function to `ConditionalTokensMVP.cash`:

```cashscript
/**
 * User-initiated token claim for matched cross-book orders
 *
 * Requires both YES and NO buyer signatures to claim their tokens.
 * This enables users to broadcast instead of coordinator.
 *
 * Input 0: State UTXO
 * Input 1: YES buyer's covenant (BuyOrder with MUSD)
 * Input 2: NO buyer's covenant (BuyOrder with MUSD)
 *
 * Output 0: State UTXO (MUSD increased)
 * Output 1-2: Token supply UTXOs (coordinator keeps remainder)
 * Output 3: YES tokens to YES buyer
 * Output 4: NO tokens to NO buyer
 */
function claimMatchedTokens(
  int amount,
  pubkey yesBuyerPk,
  sig yesBuyerSig,
  pubkey noBuyerPk,
  sig noBuyerSig
) {
  require(this.activeInputIndex == 0, "State first");

  // Verify both buyers sign
  require(checkSig(yesBuyerSig, yesBuyerPk), "YES buyer sig");
  require(checkSig(noBuyerSig, noBuyerPk), "NO buyer sig");

  // Verify BuyOrder covenants provide MUSD (inputs 1 and 2)
  require(tx.inputs[1].tokenCategory == musdCategory, "YES MUSD");
  require(tx.inputs[2].tokenCategory == musdCategory, "NO MUSD");

  // ... token distribution logic (same as buy())
}
```

**Pros:** Trustless, users pay all fees
**Cons:** Requires contract redeployment, complex multi-party signing

**Approach B: Coordinator Pre-Signs, User Broadcasts (Simpler)**

Coordinator pre-signs distribution TX, user adds their signature and broadcasts:

```typescript
// src/coordinator/routes/marketActions.ts

router.post('/:id/prepare-distribution', async (c) => {
  const match = await validateMatch(c);

  // Build transaction
  const tx = new TransactionBuilder({ provider })
    .addInput(coordinatorTokenUtxo, placeholderP2PKHUnlocker())
    .addInput(yesBuyerCovenantUtxo, placeholderCovenantUnlocker())
    // ... outputs

  // Coordinator signs their input only
  const partiallySignedTx = await tx.buildWithPlaceholders();
  const coordinatorSig = signInput(partiallySignedTx, 0, coordinatorWallet);

  return c.json({
    unsignedTx: partiallySignedTx.toHex(),
    coordinatorSignature: binToHex(coordinatorSig),
    signingInstructions: {
      yesBuyerInputIndex: 1,
      noBuyerInputIndex: 2,
    }
  });
});
```

**Pros:** No contract changes, simpler implementation
**Cons:** Requires both buyers to be online, coordination complexity

**Step 3: Frontend Integration**

```typescript
// Frontend: lib/distribution.ts

export async function claimMatchedTokens(
  marketId: string,
  matchId: string,
  wallet: WalletConnectWallet
): Promise<string> {
  // 1. Get unsigned TX from orderbook
  const { unsignedTx, signingInstructions } = await fetch(
    `/api/markets/${marketId}/prepare-distribution/${matchId}`
  ).then(r => r.json());

  // 2. User signs their input
  const signedTx = await wallet.signTransaction(unsignedTx, {
    inputIndex: signingInstructions.userInputIndex,
  });

  // 3. User broadcasts (pays fee)
  const txid = await wallet.broadcastTransaction(signedTx);

  return txid;
}
```

---

### Strategy 3: Encourage P2P Secondary Trading (Quick Win)

**Effort:** Low | **Impact:** Medium | **Timeline:** 1 week

#### Current Contract Support

The existing contracts already support user-paid fills:

**BuyOrder.fill() - User Pays**
```cashscript
// contracts/BuyOrder.cash lines 74-258
function fill(int fillAmount, int effectivePrice) {
  // Input 0: Covenant (MUSD locked)
  // Input 1: Filler's tokens ← USER PROVIDES THIS
  // User signs input 1, user broadcasts, USER PAYS FEE
}
```

**SellOrder.fill() - User Pays**
```cashscript
// contracts/SellOrder.cash lines 58-195
function fill(int fillAmount) {
  // Input 0: Covenant (tokens locked)
  // Input 1: Filler's MUSD ← USER PROVIDES THIS
  // User signs input 1, user broadcasts, USER PAYS FEE
}
```

**vs atomicFill() - Coordinator Pays**
```cashscript
// contracts/BuyOrder.cash lines 280-382
function atomicFill(int fillAmount, int effectivePrice, bytes25 sellerLockingBytecode) {
  // Input 0: SellOrder covenant
  // Input 1: BuyOrder covenant
  // Neither party can sign both covenants → coordinator orchestrates
}
```

#### Implementation: Promote P2P Fills in UI

**Step 1: Display Fillable Orders**

```typescript
// pages/market/[id].tsx - Add fillable orders panel

export function FillableOrdersPanel({ market }: { market: Market }) {
  const [fillableOrders, setFillableOrders] = useState<Order[]>([]);

  useEffect(() => {
    // Fetch orders that can be filled by current user
    fetch(`/api/markets/${market.id}/fillable-orders?address=${userAddress}`)
      .then(r => r.json())
      .then(data => setFillableOrders(data.orders));
  }, [market.id, userAddress]);

  return (
    <div className="fillable-orders">
      <h3>📥 Orders You Can Fill</h3>
      <p className="hint">Fill orders directly and pay only the transaction fee (~800 sats)</p>

      {fillableOrders.map(order => (
        <FillableOrderCard
          key={order.id}
          order={order}
          onFill={(amount) => handleFill(order, amount)}
        />
      ))}
    </div>
  );
}
```

**Step 2: One-Click Fill Action**

```typescript
// lib/fills.ts

export async function fillOrder(
  order: Order,
  fillAmount: bigint,
  wallet: WalletConnectWallet
): Promise<string> {
  if (order.side === 'buy') {
    // User sells tokens to BuyOrder
    // User needs: tokens to sell
    return await fillBuyOrder(order, fillAmount, wallet);
  } else {
    // User buys tokens from SellOrder
    // User needs: MUSD to pay
    return await fillSellOrder(order, fillAmount, wallet);
  }
}

async function fillBuyOrder(
  order: Order,
  fillAmount: bigint,
  wallet: WalletConnectWallet
): Promise<string> {
  // Reconstruct contract from order parameters
  const contract = new Contract(BuyOrderArtifact, [
    hexToBin(order.makerPkh),
    hexToBin(order.tokenCategory),
    BigInt(order.price),
    hexToBin(order.makerTokenPkh),
    getMusdCategoryBytes(),
    getCoordinatorPkhBytes(),
  ], { provider });

  // Get covenant UTXO
  const covenantUtxo = await getUtxo(order.lockTxid, order.lockVout);

  // Get user's token UTXO
  const userTokens = await getUserTokens(wallet.tokenAddress, order.tokenCategory);

  // Build fill transaction
  const tx = await buildFillBuyOrderTx({
    contract,
    covenantUtxo,
    fillAmount,
    effectivePrice: BigInt(order.price),
    userTokenUtxo: userTokens[0],
    userWallet: wallet,
  });

  // User signs and broadcasts (PAYS FEE)
  return await wallet.signAndBroadcast(tx);
}
```

**Step 3: SDK Helper for Fill Transactions**

The existing `OrderCovenant.fillBuyOrder()` in `src/sdk/OrderCovenant.ts` already supports this pattern. Expose it through the API:

```typescript
// src/orderbook/routes/orders.ts

router.post('/orders/:id/prepare-fill', async (c) => {
  const orderId = c.req.param('id');
  const { fillAmount, fillerAddress } = await c.req.json();

  const order = await getOrder(orderId);
  const unsignedTx = await buildUnsignedFillTx(order, fillAmount, fillerAddress);

  return c.json({
    unsignedTx: unsignedTx.toHex(),
    estimatedFee: 800, // sats
    fillerPays: true,
  });
});
```

---

### Strategy 4: Batch Distribution Transactions (Medium Term)

**Effort:** Medium | **Impact:** Medium | **Timeline:** 2-4 weeks

#### Current Transaction Structure

Each distribution currently creates a separate transaction:
- YES distribution: ~400 bytes → ~400 sats fee
- NO distribution: ~400 bytes → ~400 sats fee
- Per match: ~800 sats total

#### Batched Transaction Design

Combine multiple matches into single transaction with multiple outputs:

```
Current (3 matches):
  TX1: Match1 YES → 400 sats
  TX2: Match1 NO  → 400 sats
  TX3: Match2 YES → 400 sats
  TX4: Match2 NO  → 400 sats
  TX5: Match3 YES → 400 sats
  TX6: Match3 NO  → 400 sats
  Total: 2400 sats (6 transactions)

Batched (3 matches):
  TX1: Match1+2+3 YES → 600 sats (3 recipients)
  TX2: Match1+2+3 NO  → 600 sats (3 recipients)
  Total: 1200 sats (2 transactions)
  Savings: 50%
```

#### Implementation

**Step 1: Match Queue**

```typescript
// src/coordinator/BatchDistributor.ts

export class BatchDistributor {
  private pendingMatches: Map<string, PendingMatch[]> = new Map();
  private batchWindow = 30_000; // 30 seconds

  addMatch(marketId: string, match: MintingMatch) {
    if (!this.pendingMatches.has(marketId)) {
      this.pendingMatches.set(marketId, []);

      // Schedule batch execution
      setTimeout(() => this.executeBatch(marketId), this.batchWindow);
    }

    this.pendingMatches.get(marketId)!.push(match);
  }

  async executeBatch(marketId: string) {
    const matches = this.pendingMatches.get(marketId) || [];
    this.pendingMatches.delete(marketId);

    if (matches.length === 0) return;

    console.log(`[Batch] Executing ${matches.length} matches for ${marketId}`);

    // Build batched YES distribution
    const yesTx = await this.buildBatchedDistribution(
      marketId,
      matches,
      'YES'
    );
    const yesTxid = await yesTx.send();

    // Build batched NO distribution
    const noTx = await this.buildBatchedDistribution(
      marketId,
      matches,
      'NO'
    );
    const noTxid = await noTx.send();

    // Notify orderbook of all completions
    for (const match of matches) {
      await notifyMatchComplete(match.id, yesTxid, noTxid);
    }
  }

  private async buildBatchedDistribution(
    marketId: string,
    matches: MintingMatch[],
    tokenType: 'YES' | 'NO'
  ): Promise<TransactionBuilder> {
    const market = await getMarket(marketId);
    const wallet = getMarketWallet(marketId);

    // Get minting NFT
    const mintingNft = await getMintingNft(wallet, tokenType, market);

    // Get fee UTXO
    const feeUtxo = await getFeeUtxo(wallet);

    const tx = new TransactionBuilder({ provider })
      .addInput(mintingNft, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Return minting NFT
      .addOutput({
        to: wallet.tokenAddress,
        amount: 1000n,
        token: {
          category: mintingNft.token!.category,
          amount: 0n,
          nft: { capability: 'minting', commitment: '' },
        },
      });

    // Add output for each recipient
    for (const match of matches) {
      const recipient = tokenType === 'YES'
        ? match.yesOrder.maker
        : match.noOrder.maker;

      tx.addOutput({
        to: toTokenAddress(recipient),
        amount: 800n,
        token: {
          category: mintingNft.token!.category,
          amount: BigInt(match.matchAmount),
        },
      });
    }

    return tx;
  }
}
```

**Step 2: Update Distribution Helper**

```typescript
// Modify: src/orderbook/helpers/distribution.ts

import { getBatchDistributor } from '../state.js';

export async function executeDistributionFromDb(
  marketId: string,
  match: DbMintingMatch,
): Promise<DistributionResult> {
  const batcher = getBatchDistributor();

  // If batching is enabled, queue instead of immediate execution
  if (BATCH_DISTRIBUTIONS_ENABLED) {
    batcher.addMatch(marketId, match);
    return {
      status: 'queued',
      estimatedBatchTime: batcher.getNextBatchTime(marketId),
    };
  }

  // Fallback to immediate execution
  return await executeImmediateDistribution(marketId, match);
}
```

**Step 3: Contract Compatibility Check**

The current `ConditionalTokensMVP.buy()` function validates specific output indices:

```cashscript
// contracts/ConditionalTokensMVP.cash lines 87-92
require(tx.outputs[3].tokenCategory == yesCategory, "YES to buyer");
require(tx.outputs[3].tokenAmount == amount, "YES amount");
require(tx.outputs[4].tokenCategory == noCategory, "NO to buyer");
require(tx.outputs[4].tokenAmount == amount, "NO amount");
```

**Important:** The current contract does NOT support batching because it hardcodes output indices. For batching to work, we need either:

1. **Use minting NFT directly** (current approach works): The minting NFT can create tokens to arbitrary recipients without going through the MVP contract. The coordinator already uses this for distribution.

2. **Modify contract for flexible outputs** (future): Would require contract redeployment.

---

## Implementation Roadmap

### Phase 1: Quick Wins (Weeks 1-2)

| Task | Priority | Effort | Files to Modify |
|------|----------|--------|-----------------|
| Implement trading fee (0.1%) | High | 3 days | `src/orderbook/helpers/distribution.ts`, `src/config/fees.ts` (new) |
| Add P2P fill UI improvements | High | 2 days | `components/FillableOrders.tsx` (new), `pages/market/[id].tsx` |
| Add `/orders/:id/prepare-fill` endpoint | High | 1 day | `src/orderbook/routes/orders.ts` |
| Automate fee UTXO management | Medium | 2 days | `src/coordinator/FeeUtxoManager.ts` (new) |
| Add cancellation rate limiting | Low | 1 day | `src/coordinator/routes/marketActions.ts` |

### Phase 2: Medium Term (Weeks 3-8)

| Task | Priority | Effort | Files to Modify |
|------|----------|--------|-----------------|
| Design user-initiated distribution | High | 1 week | Architecture doc |
| Implement BatchDistributor class | Medium | 3 days | `src/coordinator/BatchDistributor.ts` (new) |
| Add batch queue with configurable window | Medium | 2 days | `src/coordinator/state.ts` |
| Update distribution helper for batching | Medium | 2 days | `src/orderbook/helpers/distribution.ts` |
| Frontend WalletConnect fill flow | High | 2 weeks | `lib/fills.ts`, `hooks/useFillOrder.ts` |
| Testing and deployment | High | 1 week | `tests/integration/` |

### Phase 3: Long Term (Months 2-3)

| Task | Priority | Effort | Files to Modify |
|------|----------|--------|-----------------|
| Add `claimMatchedTokens()` to contract | Medium | 1 week | `contracts/ConditionalTokensMVP.cash` |
| Contract redeployment and migration | Medium | 1 week | Migration scripts |
| Covenant consolidation automation | Low | 1 week | `scripts/consolidate-covenants.ts` (new) |
| Advanced batching strategies | Low | 2 weeks | `src/coordinator/BatchDistributor.ts` |

---

## Monitoring and Metrics

### Key Performance Indicators

| Metric | Target | Alert Threshold |
|--------|--------|-----------------|
| Daily provider fee spend | < 5M sats | > 10M sats |
| Fee UTXO inventory | > 50 UTXOs | < 20 UTXOs |
| P2P fill ratio | > 60% | < 40% |
| Average match latency | < 10 sec | > 60 sec |
| Dust locked in covenants | < 50M sats | > 100M sats |

### Recommended Dashboards

1. **Provider Cost Dashboard**
   - Daily/weekly/monthly fee spend
   - Breakdown by operation type
   - Cost per trade metric

2. **UTXO Health Dashboard**
   - Fee UTXO count and total value
   - Covenant UTXO count
   - Dust accumulation rate

3. **Trading Pattern Dashboard**
   - P2P vs atomic swap ratio
   - Partial vs full fill ratio
   - Cancel rate by method

---

## Conclusion

The primary scalability challenge is **provider fee exposure for cross-book matching**, which costs ~$16-20/day at moderate volume and scales linearly. The recommended approach combines:

1. **Short-term:** Trading fees to offset costs (0.1%)
2. **Medium-term:** User-initiated distribution to eliminate fee exposure
3. **Ongoing:** UI/UX to encourage user-paid operations

With these mitigations, the system can scale to high volume without unsustainable provider costs.

---

## Code Reference

### Smart Contracts

| File | Role | Key Functions |
|------|------|---------------|
| `contracts/ConditionalTokensMVP.cash` | Market state management | `buy()` - token distribution, `redeem()` - winner payout, `resolve()` - oracle resolution |
| `contracts/BuyOrder.cash` | MUSD-locked buy orders | `fill()` (user-paid), `atomicFill()` (coordinator-paid), `cancel()`, `coordinatorCancel()` |
| `contracts/SellOrder.cash` | Token-locked sell orders | `fill()` (user-paid), `atomicFill()` (coordinator-paid), `cancel()`, `coordinatorCancel()` |

### Backend Services

| File | Role | Key Exports |
|------|------|-------------|
| `src/orderbook/helpers/distribution.ts` | Cross-book distribution | `executeDistributionFromDb()` |
| `src/coordinator/routes/marketActions.ts` | Coordinator endpoints | `/distribute`, `/mint`, `/activate` |
| `src/orderbook/OrderBook.ts` | Order matching engine | `matchCrossBook()`, `addOrder()` |
| `src/sdk/OrderCovenant.ts` | Covenant SDK | `createBuyOrder()`, `fillBuyOrder()`, `atomicSwap()` |

### Fee-Related Code Locations

| Location | Current Behavior | Mitigation Target |
|----------|-----------------|-------------------|
| `marketActions.ts:474` | `/distribute` endpoint | Add trading fee deduction |
| `distribution.ts:57` | Coordinator POST | Add batch queuing |
| `OrderCovenant.ts:280` | `atomicFill()` called | Promote `fill()` instead |
| `BuyOrder.cash:447` | `coordinatorCancel()` | Add rate limiting |

### Frontend Integration Points

| File | Role | Mitigation Target |
|------|------|-------------------|
| `pages/market/[id].tsx` | Market detail page | Add fillable orders panel |
| `components/OrderBook.tsx` | Order display | Highlight P2P fillable orders |
| `lib/wallet.ts` | WalletConnect integration | Add fill transaction signing |

---

*Document version: 1.1*
*Last updated: February 2026*
*Related: [Smart Contract Analysis](smart-contract-analysis.md)*
