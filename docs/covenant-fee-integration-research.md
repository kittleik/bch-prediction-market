# Covenant-Based Trading Fee Implementation

## Overview

This document specifies the implementation of trading fees directly in CashScript covenants for the BCH prediction market platform.

### Chosen Architecture

| Component | Implementation |
|-----------|----------------|
| Fee mechanism | Additional transaction output (on-chain, transparent) |
| Fee model | Maker/taker differentiation |
| Maker fee | 0.5% (50 bps) |
| Taker fee | 1.5% (150 bps) |
| Fee destination | Global fee wallet (MUSD) |
| Manager funding | Batch MUSD→BCH swaps, fund on-demand |

---

## 1. Current Covenant Architecture

### Existing Contracts

**BuyOrder.cash** (485 lines)
- Locks MUSD in covenant
- Parameters: `makerPkh`, `tokenCategory`, `pricePerShare`, `makerTokenPkh`, `musdCategory`, `coordinatorPkh`
- Functions: `fill()`, `atomicFill()`, `cancel()`, `coordinatorCancel()`

**SellOrder.cash** (379 lines)
- Locks outcome tokens in covenant
- Parameters: `makerPkh`, `tokenCategory`, `pricePerShare`, `makerMusdPkh`, `musdCategory`, `coordinatorPkh`
- Functions: `fill()`, `atomicFill()`, `cancel()`, `coordinatorCancel()`

### Current MUSD Flow (BuyOrder.fill)

```
Input 0: BuyOrder covenant (MUSD locked)
Input 1: Filler's outcome tokens

Output 0: Covenant continues OR Tokens to maker
Output 1: MUSD to filler (at effective price)
Output 2: Refund to maker (price improvement)
```

The contract already handles variable output structures based on partial/full fills and price improvement refunds.

---

## 2. CashScript Capabilities for Fee Enforcement

### Available Introspection

```cashscript
// Input inspection
tx.inputs[i].value              // BCH satoshis
tx.inputs[i].tokenAmount        // CashToken amount (MUSD/shares)
tx.inputs[i].tokenCategory      // Token category ID
tx.inputs[i].lockingBytecode    // Script locking the UTXO

// Output enforcement
tx.outputs[i].value             // BCH satoshis
tx.outputs[i].tokenAmount       // Token amount
tx.outputs[i].tokenCategory     // Token category
tx.outputs[i].lockingBytecode   // Recipient address/script

// Context
this.activeInputIndex           // Which input is the covenant
tx.outputs.length               // Number of outputs
```

### Fee Calculation Pattern

```cashscript
int feeAmount = (musdAmount * feeBasisPoints) / 10000;
// 50 bps = 0.5% (maker), 150 bps = 1.5% (taker)
```

### Enforcing Fee Destination

```cashscript
bytes25 feeRecipientLock = new LockingBytecodeP2PKH(feeRecipientPkh);
require(tx.outputs[feeIndex].lockingBytecode == feeRecipientLock);
require(tx.outputs[feeIndex].tokenCategory == musdCategory);
require(tx.outputs[feeIndex].tokenAmount >= feeAmount);
```

---

## 3. Maker/Taker Fee Model

### Definitions

| Role | Definition | Behavior |
|------|------------|----------|
| **Maker** | Order that adds liquidity | Rests on order book, waits for match |
| **Taker** | Order that removes liquidity | Matches immediately upon submission |

**Example:**
1. Alice places limit buy at $0.55 → No matching sell exists → Order rests → **MAKER**
2. Bob places limit sell at $0.50 → Matches Alice's buy immediately → **TAKER**

### Key Insight

Maker/taker status is known **at order submission time** by checking if a matching order exists:

```typescript
// When user submits order
const matchingOrder = orderbook.findMatch(newOrder);

if (matchingOrder) {
  // TAKER - immediate fill, calculate taker fee
  executeFill(matchingOrder, newOrder, TAKER_FEE);
} else {
  // MAKER - order rests on book with maker fee baked in
  createOrderCovenant(newOrder, MAKER_FEE);
}
```

### Fee Flow Example

**Scenario:** Maker fee 0.5%, Taker fee 1.5%

#### Step 1: Alice Creates BuyOrder (MAKER)

Alice wants to buy 100 shares at $0.55. No matching order exists, so she's a maker.

```
Trade value:  $55.00 (100 shares × $0.55)
Maker fee:    $0.275 (0.5% of $55)
Alice locks:  $55.275 MUSD (trade value + maker fee)
```

#### Step 2: Bob Fills the Order (TAKER)

Bob sells 100 shares into Alice's resting order. His order matches immediately, so he's a taker.

```
Bob provides:     100 tokens
Taker fee:        $0.825 (1.5% of $55)
Bob receives:     $55.00 - $0.825 = $54.175 MUSD

Fee wallet gets:  $0.275 (maker) + $0.825 (taker) = $1.10 MUSD

Verification: $54.175 + $1.10 = $55.275 ✓ (matches locked amount)
```

#### Transaction Flow Diagram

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

### Fee Payment Model

| Order Type | Who Pays Maker Fee | Who Pays Taker Fee |
|------------|-------------------|-------------------|
| BuyOrder (maker buys) | Maker locks extra MUSD | Deducted from seller's MUSD proceeds |
| SellOrder (maker sells) | Deducted from MUSD maker receives | Taker provides extra MUSD |

### Why No Refund Mechanism Is Needed

The fee amount is known **before** the covenant is created:

1. User submits order to orderbook (off-chain)
2. Orderbook checks for matching orders
3. Match exists? → **Taker** (immediate fill, no covenant needed)
4. No match? → **Maker** (create covenant with maker fee baked in)

The covenant is only created for **maker orders** (orders that rest on the book). Taker orders are filled immediately without creating a new covenant.

---

## 4. Contract Implementation

### Updated BuyOrder Contract

```cashscript
contract BuyOrderWithFees(
    bytes20 makerPkh,
    bytes32 tokenCategory,
    int pricePerShare,
    bytes20 makerTokenPkh,
    bytes32 musdCategory,
    bytes20 coordinatorPkh,
    bytes20 feeRecipientPkh,
    int makerFeeBps,      // Maker pays this (locked in covenant) - e.g., 50 = 0.5%
    int takerFeeBps       // Taker pays this (deducted from proceeds) - e.g., 150 = 1.5%
) {
    function fill(int fillAmount, int effectivePrice) {
        int tradeMusd = (fillAmount * effectivePrice) / 10000000;

        // Calculate both fees
        int makerFee = (tradeMusd * makerFeeBps) / 10000;
        int takerFee = (tradeMusd * takerFeeBps) / 10000;
        int totalFees = makerFee + takerFee;

        // Maker locked: tradeMusd + makerFee
        // Seller (taker) receives: tradeMusd - takerFee
        int sellerReceives = tradeMusd - takerFee;

        // Output validation
        bytes25 feeLock = new LockingBytecodeP2PKH(feeRecipientPkh);

        // Output 0: Tokens to maker (Alice)
        require(tx.outputs[0].tokenAmount >= fillAmount);

        // Output 1: MUSD to seller (Bob) - minus taker fee
        require(tx.outputs[1].tokenAmount >= sellerReceives);

        // Output 2: Combined fees to fee wallet
        require(tx.outputs[2].lockingBytecode == feeLock);
        require(tx.outputs[2].tokenAmount >= totalFees);
    }
}
```

### SDK Transaction Building

```typescript
// Build fill transaction with fee output
const fillTx = new TransactionBuilder({ provider })
  .addInput(buyOrderUtxo, buyOrder.unlock.fill(fillAmount, effectivePrice))
  .addInput(fillerTokenUtxo, fillerUnlocker)
  .addOutput({ to: makerTokenAddress, amount: 800n, token: { category, amount: fillAmount } })
  .addOutput({ to: fillerMusdAddress, amount: 800n, token: { category: musdCategory, amount: musdAfterFee } })
  .addOutput({ to: feeWalletAddress, amount: 800n, token: { category: musdCategory, amount: feeAmount } });
```

---

## 5. Fee Destination Architecture

### Why Trading Fees

With redemption-only fees, the platform doesn't collect revenue until markets resolve - potentially months after creation:

```
Redemption-Only Model:
Day 0:    Create market, fund manager with BCH (expense)
Day 1-90: Trading happens, no revenue collected
Day 90:   Market resolves, finally collect 5% fee (revenue)

Problem: Cash-flow negative for months.
```

Trading fees generate ongoing revenue:

```
Trading Fee Model:
Day 0:  Create market, fund manager with minimal BCH
Day 1+: Each trade generates fee → Fee wallet grows
        Fee wallet funds managers as needed
Day 90: Market resolves, collect redemption fee (bonus)

Benefit: Platform becomes self-sustaining quickly.
```

### Global Fee Wallet (MUSD)

Since trading fees are collected in **MUSD** but market managers need **BCH** for transaction fees, a global fee wallet is more efficient than per-market collection:

```
┌─────────────────────────────────────────────────────────────────┐
│                    TRADING FEE COLLECTION                        │
│                                                                  │
│   Market A ─┐                                                    │
│   Market B ─┼──→ All MUSD fees ──→ Global Fee Wallet (MUSD)     │
│   Market C ─┘                                                    │
└─────────────────────────────────────────────────────────────────┘
                                │
                                │ Periodic batch swap (e.g., weekly)
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                      MUSD → BCH EXCHANGE                         │
│                                                                  │
│   Swap accumulated MUSD for BCH at favorable rates              │
│   (Larger amounts = better rates, fewer transactions)            │
└─────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                     PLATFORM BCH POOL                            │
│                                                                  │
│   Holds BCH for operational funding                              │
└─────────────────────────────────────────────────────────────────┘
                                │
            ┌───────────────────┼───────────────────┐
            ▼                   ▼                   ▼
┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐
│  Market Mgr A   │  │  Market Mgr B   │  │  Market Mgr C   │
│  (BCH for fees) │  │  (BCH for fees) │  │  (BCH for fees) │
└─────────────────┘  └─────────────────┘  └─────────────────┘

Funding trigger: When manager BCH balance < threshold
```

### Benefits of Global Fee Wallet

- **Swap efficiency:** Few large swaps instead of many small ones
- **Lower slippage:** Larger amounts get better rates
- **Fewer transactions:** One batch swap vs N individual swaps
- **Single dashboard:** All fees visible in one address
- **Easy auditing:** One address to track

### Implementation Notes

1. **Fee recipient in covenants:** Set `feeRecipientPkh` to global fee wallet address
2. **Per-market tracking:** Record fee amounts in database with market ID for analytics
3. **Manager funding:** Monitor manager BCH balances, fund when below threshold
4. **Swap timing:** Batch swaps weekly or when MUSD balance exceeds threshold

---

## 6. Impact Analysis

### Bytecode Size Impact

| Contract | Current Size | With Fee Output | Increase |
|----------|--------------|-----------------|----------|
| BuyOrder.cash | 1617 bytes | ~1750 bytes | +8% |
| SellOrder.cash | 1583 bytes | ~1700 bytes | +7% |

### Transaction Size Impact

| Scenario | Current Outputs | With Fee | Increase |
|----------|-----------------|----------|----------|
| Full fill | 2 outputs | 3 outputs | +34 bytes |
| Partial fill | 3 outputs | 4 outputs | +34 bytes |
| With price improvement | 3-4 outputs | 4-5 outputs | +34 bytes |

**Miner fee impact:** ~3-5 sats additional per transaction (negligible).

---

## 7. Security Considerations

### Fee Manipulation Risks

**Risk:** Coordinator passes incorrect fee parameter
**Mitigation:** Covenant validates fee is within bounds
```cashscript
require(feeAmount <= (musdAmount * maxFeeBps) / 10000, "Fee too high");
require(feeAmount >= (musdAmount * minFeeBps) / 10000, "Fee too low");
```

**Risk:** Fee recipient changed maliciously
**Mitigation:** Fee recipient is hardcoded in contract constructor

**Risk:** Fee output omitted
**Mitigation:** Contract requires fee output exists if fee > 0
```cashscript
if (feeAmount > 0) {
    require(tx.outputs[feeIndex].lockingBytecode == feeLock);
}
```

### Atomic Guarantees

All fee collection is atomic with the trade:
- Trade succeeds → fee collected
- Trade fails → no fee taken
- Cannot collect fee without completing trade

---

## 8. On-Chain Transparency

With this implementation, all fees are visible on-chain:

1. **Fee amount:** Visible in output 2 of each fill transaction
2. **Fee recipient:** Encoded in covenant parameters
3. **Fee rate:** Can be derived from trade value and fee output
4. **Total collected:** Sum of all fee outputs to global wallet

Anyone can verify that the platform is charging the stated fees by inspecting transactions.

---

## 9. Implementation Checklist

### Contract Changes

- [ ] Add `feeRecipientPkh` and fee basis point params to BuyOrder
- [ ] Add `feeRecipientPkh` and fee basis point params to SellOrder
- [ ] Update `fill()` to calculate and validate fee output
- [ ] Update `atomicFill()` for covenant-to-covenant swaps
- [ ] Update output index handling throughout contracts

### SDK Changes

- [ ] Update OrderCovenant to accept fee parameters
- [ ] Modify transaction builders to include fee output
- [ ] Add fee calculation utilities

### Coordinator Changes

- [ ] Determine maker/taker at order submission
- [ ] Apply correct fee rate when filling orders
- [ ] Track fees in database per market for analytics

### Infrastructure

- [ ] Create global fee wallet address
- [ ] Set up MUSD→BCH swap mechanism (manual or automated)
- [ ] Monitor market manager BCH balances
- [ ] Create on-demand funding process

---

## Files Referenced

- [contracts/BuyOrder.cash](../contracts/BuyOrder.cash) - Current buy order covenant
- [contracts/SellOrder.cash](../contracts/SellOrder.cash) - Current sell order covenant
- [src/config/fees.ts](../src/config/fees.ts) - Fee configuration
- [src/sdk/OrderCovenant.ts](../src/sdk/OrderCovenant.ts) - SDK for covenant operations

---

*Specification completed: February 2026*
*Status: Implementation planned*
