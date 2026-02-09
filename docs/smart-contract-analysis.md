# BCH Prediction Market: Smart Contract Analysis

## Table of Contents

1. [Introduction](#introduction)
2. [Individual Contract Analyses](#individual-contract-analyses)
   - [ConditionalTokensMVP](#independent-analysis-conditionaltokensmvpcash)
   - [BuyOrder](#independent-analysis-buyordercash)
   - [SellOrder](#independent-analysis-sellordercash)
   - [MintingOrder (Deprecated)](#independent-analysis-mintingordercash-deprecated)
   - [ConditionalTokens (Legacy)](#independent-analysis-conditionaltokenscash-legacy)
   - [MultiOutcomeMarket (Unused)](#independent-analysis-multioutcomemarketcash-unused)
   - [TradeSettlement (Exploratory)](#independent-analysis-tradesettlementcash-exploratory)
   - [OracleDemo (Educational)](#independent-analysis-oracledemocash-educational)
   - [SimpleToken (Educational)](#independent-analysis-simpletokencash-educational)
3. [Aggregated System Overview](#aggregated-system-overview-all-contracts)

---

## Introduction

This document provides a comprehensive analysis of all smart contracts in the BCH Prediction Market system. The analysis focuses on:

- **Purpose and mechanics** of each contract
- **Spending paths and covenant patterns**
- **Fee payer identification** - who pays transaction fees for each operation
- **Scalability assessment** - identifying bottlenecks and provider cost exposure

**Key Finding**: The current architecture places significant fee burden on the service provider (coordinator) for cross-book matching operations, which scales linearly with trading volume.

---

## Individual Contract Analyses

---

### Independent Analysis: ConditionalTokensMVP.cash

**Status**: Production | **File**: `contracts/ConditionalTokensMVP.cash`

#### Purpose Overview

The core binary prediction market contract that manages YES/NO outcome tokens backed by MUSD stablecoin collateral. This contract:

- Holds the market's **state NFT** tracking resolution status
- Distributes YES/NO tokens to buyers during cross-book matching
- Accepts winning tokens for **MUSD redemption** after resolution
- Transitions market state via **oracle datasig** verification

#### Detailed Functioning

**Contract Parameters:**
```cashscript
contract ConditionalTokensMVP(
    bytes32 yesCategory,        // YES token category (little-endian)
    bytes32 noCategory,         // NO token category (little-endian)
    pubkey oraclePk,            // Oracle public key
    int minResolutionBlock,     // Minimum block for resolution
    bytes32 musdCategory        // MUSD stablecoin token category
)
```

**State Management (NFT Commitment - 6 bytes):**
| Byte | Field | Values |
|------|-------|--------|
| 0 | resolved | `0x00` = active, `0x01` = resolved |
| 1 | outcome | `0x00` = NO won, `0x01` = YES won |
| 2-5 | resolutionBlock | Block height when resolved (4 bytes LE) |

**Spending Paths:**

| Function | Purpose | Broadcaster | Fee Payer |
|----------|---------|-------------|-----------|
| `buy(int amount)` | Distribute YES/NO pairs during cross-book match | Coordinator | **Provider** |
| `redeem(int redeemAmount)` | Exchange winning tokens for MUSD | Winner | User |
| `resolve(datasig, bytes)` | Transition market to resolved state | Oracle | External |

#### Key Code Examples

**State parsing and validation (redeem function):**
```cashscript
// Parse state
bytes commitment = tx.inputs[0].nftCommitment;
bytes1 resolvedByte, bytes rest = commitment.split(1);
bytes1 outcomeByte = rest.split(1)[0];

// Must be resolved
require(resolvedByte == 0x01, "Not resolved");

// Check winning tokens provided
if (outcomeByte == 0x01) {
    require(tx.inputs[1].tokenCategory == yesCategory, "Need YES");
} else {
    require(tx.inputs[1].tokenCategory == noCategory, "Need NO");
}
```

**Covenant continuation pattern:**
```cashscript
require(
    tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,
    "Contract must continue"
);
require(
    tx.outputs[0].nftCommitment == commitment,
    "State unchanged"
);
require(
    tx.outputs[0].tokenCategory == tx.inputs[0].tokenCategory,
    "State NFT must continue"
);
```

#### Visual Representation

```mermaid
stateDiagram-v2
    [*] --> Active: Market Created
    Active --> Active: buy() - Token Distribution<br/>[Provider pays fees]
    Active --> Resolved: resolve() - Oracle Signs<br/>[Oracle pays fees]
    Resolved --> Resolved: redeem() - Winner Claims<br/>[User pays fees]
```

```mermaid
sequenceDiagram
    participant User as User Wallet
    participant OB as OrderBook
    participant Coord as Coordinator
    participant MVP as ConditionalTokensMVP

    Note over User,MVP: Cross-Book Matching (Provider pays fees)
    User->>OB: Submit BUY YES @ $0.60
    User->>OB: Submit BUY NO @ $0.40
    OB->>Coord: Match detected (sum >= $1.00)
    Coord->>MVP: buy(amount) - distributes tokens
    Note right of Coord: Coordinator broadcasts TX<br/>Provider pays ~2000 sats
    MVP-->>User: YES tokens
    MVP-->>User: NO tokens

    Note over User,MVP: Redemption (User pays fees)
    User->>MVP: redeem(amount) with winning tokens
    Note right of User: User broadcasts TX<br/>User pays ~1500 sats
    MVP-->>User: MUSD payout
```

#### Scalability and Fee Analysis

| Operation | Fee Payer | Est. TX Size | Est. Fee | Frequency |
|-----------|-----------|--------------|----------|-----------|
| `buy()` | Provider | ~400 bytes | ~2000 sats | Per cross-book match |
| `redeem()` | User | ~350 bytes | ~1500 sats | Per winner redemption |
| `resolve()` | Oracle | ~250 bytes | ~1000 sats | Once per market |

**Dust Requirements:**
- Contract output: 1000 sats minimum
- User outputs: 800 sats minimum each

**Provider Fee Exposure**: **HIGH**
- Every cross-book match requires coordinator to call `buy()`
- At 1000 matches/day: ~2M sats/day in provider fees
- This is the primary scalability bottleneck

**Overall Scalability Risk**: **MEDIUM-HIGH**
- Provider pays for primary trading activity
- Mitigated by MarketManager architecture (isolates UTXO contention)

---

### Independent Analysis: BuyOrder.cash

**Status**: Production | **File**: `contracts/BuyOrder.cash`

#### Purpose Overview

A trustless limit buy order covenant that locks MUSD stablecoin in a contract-enforced escrow. The covenant can be:
1. **Filled** by anyone providing the correct outcome tokens
2. **Atomically swapped** with a SellOrder covenant via coordinator
3. **Cancelled** by the maker to reclaim MUSD
4. **Coordinator-cancelled** for server-side order management

The contract supports **partial fills** (covenant recreates with remaining MUSD) and **price improvement** (refunds difference if effective price < limit price).

#### Detailed Functioning

**Contract Parameters:**
```cashscript
contract BuyOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Outcome token category to buy
    int pricePerShare,       // Price per share (100,000,000 = $1.00)
    bytes20 makerTokenPkh,   // Maker's token address
    bytes32 musdCategory,    // MUSD stablecoin token category
    bytes20 coordinatorPkh   // Coordinator's pubkey hash (for coordinatorCancel)
)
```

**Price Calculation:**
```
musdToFiller = (fillAmount * effectivePrice) / 10,000,000
musdAtLimitPrice = (fillAmount * pricePerShare) / 10,000,000
musdRefund = musdAtLimitPrice - musdToFiller  // Price improvement
```

**Spending Paths:**

| Function | Purpose | Broadcaster | Fee Payer |
|----------|---------|-------------|-----------|
| `fill(fillAmount, effectivePrice)` | Anyone provides tokens for MUSD | Filler/Taker | User |
| `atomicFill(fillAmount, effectivePrice, sellerLockingBytecode)` | Covenant-to-covenant swap | Coordinator | **Provider** |
| `cancel(pubkey, sig)` | Maker reclaims MUSD | Maker | User |
| `coordinatorCancel(pubkey, sig)` | Server-side cancellation | Coordinator | **Provider** |

#### Key Code Examples

**Price improvement refund logic:**
```cashscript
// Calculate MUSD distribution
int musdToFiller = (fillAmount * effectivePrice) / 10000000;
int musdAtLimitPrice = (fillAmount * pricePerShare) / 10000000;
int musdRefund = musdAtLimitPrice - musdToFiller;

// Output 3: Refund to maker (if any price improvement)
if (musdRefund > 0) {
    require(
        tx.outputs[3].lockingBytecode == makerMusdLockingBytecode,
        "Refund to maker"
    );
    require(
        tx.outputs[3].tokenAmount >= musdRefund,
        "Refund amount incorrect"
    );
}
```

**Covenant continuation for partial fills:**
```cashscript
if (remainingMusd > 0) {
    // PARTIAL FILL: Covenant continues with remaining MUSD
    require(
        tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode,
        "Covenant must continue"
    );
    require(
        tx.outputs[0].tokenCategory == musdCategory,
        "Covenant MUSD category"
    );
    require(
        tx.outputs[0].tokenAmount >= remainingMusd,
        "Covenant MUSD incorrect"
    );
}
```

**CoordinatorCancel enforced fund routing:**
```cashscript
function coordinatorCancel(pubkey coordinatorPk, sig coordinatorSig) {
    require(hash160(coordinatorPk) == coordinatorPkh, "Not coordinator");
    require(checkSig(coordinatorSig, coordinatorPk), "Invalid signature");

    // CRITICAL: Funds MUST go to maker, not coordinator
    bytes25 makerLockingBytecode = 0x76a914 + makerPkh + 0x88ac;
    require(
        tx.outputs[0].lockingBytecode == makerLockingBytecode,
        "MUSD to maker"
    );
    require(tx.outputs.length == 1, "Single output only");
}
```

#### Visual Representation

```mermaid
flowchart TD
    A[BuyOrder Covenant<br/>MUSD Locked] --> B{Spending Path?}

    B -->|fill| C[Anyone provides tokens]
    C --> D{Full or Partial?}
    D -->|Full| E[Maker gets tokens<br/>Filler gets MUSD]
    D -->|Partial| F[Covenant recreates<br/>+ Maker gets tokens<br/>+ Filler gets MUSD]

    B -->|atomicFill| G[Coordinator matches<br/>with SellOrder]
    G --> H[Seller gets MUSD<br/>Buyer gets tokens]

    B -->|cancel| I[Maker signs]
    I --> J[MUSD returns to Maker]

    B -->|coordinatorCancel| K[Coordinator signs]
    K --> L[MUSD returns to Maker<br/>enforced by contract]

    style A fill:#f9f,stroke:#333
    style C fill:#9f9,stroke:#333
    style G fill:#ff9,stroke:#333
    style I fill:#9ff,stroke:#333
    style K fill:#f99,stroke:#333
```

```mermaid
sequenceDiagram
    participant Maker as Maker Wallet
    participant Buy as BuyOrder Covenant
    participant Sell as SellOrder Covenant
    participant Coord as Coordinator

    Note over Maker,Coord: Atomic Swap (Provider pays fees)

    Coord->>Buy: atomicFill(amount, price, sellerPkh)
    Coord->>Sell: atomicFill(amount, buyerPkh)
    Note right of Coord: Single TX with both covenants<br/>Coordinator broadcasts<br/>Provider pays ~1600 sats

    Buy-->>Sell: MUSD to seller
    Sell-->>Buy: Tokens to buyer
```

#### Scalability and Fee Analysis

| Operation | Fee Payer | Est. TX Size | Outputs | Est. Fee | Frequency |
|-----------|-----------|--------------|---------|----------|-----------|
| `fill()` partial | User | ~450 bytes | 3-4 | ~2400 sats | Common |
| `fill()` full | User | ~350 bytes | 2-3 | ~1600 sats | Common |
| `atomicFill()` | **Provider** | ~400 bytes | 2-3 | ~1600 sats | Per atomic swap |
| `cancel()` | User | ~250 bytes | 1 | ~800 sats | Occasional |
| `coordinatorCancel()` | **Provider** | ~250 bytes | 1 | ~800 sats | Occasional |

**Dust Requirements:**
- Covenant continuation: 800 sats
- Each output: 800 sats minimum

**Provider Fee Exposure**: **MEDIUM-HIGH**
- `atomicFill()` is used for covenant-to-covenant swaps orchestrated by coordinator
- `coordinatorCancel()` allows server-side order management but provider pays

**Overall Scalability Risk**: **MEDIUM**
- Standard `fill()` operations shift fees to takers (good)
- Atomic swaps require coordinator involvement (risk)
- Partial fills create UTXO proliferation (dust accumulation)

---

### Independent Analysis: SellOrder.cash

**Status**: Production | **File**: `contracts/SellOrder.cash`

#### Purpose Overview

A trustless limit sell order covenant that locks outcome tokens (YES or NO) in a contract-enforced escrow. The covenant can be:
1. **Filled** by anyone providing MUSD stablecoin
2. **Atomically swapped** with a BuyOrder covenant via coordinator
3. **Cancelled** by the maker to reclaim tokens
4. **Coordinator-cancelled** for server-side order management

Unlike BuyOrder, SellOrder has **no price improvement mechanism** - the price is fixed.

#### Detailed Functioning

**Contract Parameters:**
```cashscript
contract SellOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Outcome token category being sold
    int pricePerShare,       // Price per share (100,000,000 = $1.00)
    bytes20 makerMusdPkh,    // Maker's MUSD address
    bytes32 musdCategory,    // MUSD stablecoin token category
    bytes20 coordinatorPkh   // Coordinator's pubkey hash (for coordinatorCancel)
)
```

**Price Calculation:**
```
musdAmount = (fillAmount * pricePerShare) / 10,000,000
```

**Spending Paths:**

| Function | Purpose | Broadcaster | Fee Payer |
|----------|---------|-------------|-----------|
| `fill(fillAmount)` | Anyone provides MUSD for tokens | Filler/Taker | User |
| `atomicFill(fillAmount, buyerLockingBytecode)` | Covenant-to-covenant swap | Coordinator | **Provider** |
| `cancel(pubkey, sig)` | Maker reclaims tokens | Maker | User |
| `coordinatorCancel(pubkey, sig)` | Server-side cancellation | Coordinator | **Provider** |

#### Key Code Examples

**Simpler fill without price improvement:**
```cashscript
function fill(int fillAmount) {
    require(this.activeInputIndex == 0, "Must be input 0");
    require(fillAmount > 0, "Fill must be positive");

    // Calculate MUSD amount for this fill (no price improvement)
    int musdAmount = (fillAmount * pricePerShare) / 10000000;

    // Verify covenant has the outcome tokens
    require(tx.inputs[0].tokenCategory == tokenCategory, "Covenant token mismatch");
    int covenantTokens = tx.inputs[0].tokenAmount;
    require(covenantTokens >= fillAmount, "Insufficient tokens in order");

    // Input 1 must provide sufficient MUSD
    require(tx.inputs[1].tokenCategory == musdCategory, "Filler must provide MUSD");
    require(tx.inputs[1].tokenAmount >= musdAmount, "Insufficient MUSD provided");
}
```

**Atomic fill constraint (full fills only):**
```cashscript
function atomicFill(int fillAmount, bytes25 buyerLockingBytecode) {
    require(this.activeInputIndex == 0, "Must be input 0");

    int covenantTokens = tx.inputs[0].tokenAmount;
    // Atomic swaps only support full fills
    require(covenantTokens == fillAmount, "Atomic swap requires full fill");
}
```

#### Visual Representation

```mermaid
flowchart TD
    A[SellOrder Covenant<br/>Tokens Locked] --> B{Spending Path?}

    B -->|fill| C[Anyone provides MUSD]
    C --> D{Full or Partial?}
    D -->|Full| E[Filler gets tokens<br/>Maker gets MUSD]
    D -->|Partial| F[Covenant recreates<br/>+ Filler gets tokens<br/>+ Maker gets MUSD]

    B -->|atomicFill| G[Coordinator matches<br/>with BuyOrder]
    G --> H[Full fill only<br/>Buyer gets tokens<br/>Seller gets MUSD]

    B -->|cancel| I[Maker signs]
    I --> J[Tokens return to Maker]

    B -->|coordinatorCancel| K[Coordinator signs]
    K --> L[Tokens return to Maker<br/>enforced by contract]

    style A fill:#9f9,stroke:#333
    style C fill:#f9f,stroke:#333
    style G fill:#ff9,stroke:#333
```

#### Scalability and Fee Analysis

| Operation | Fee Payer | Est. TX Size | Outputs | Est. Fee | Frequency |
|-----------|-----------|--------------|---------|----------|-----------|
| `fill()` partial | User | ~400 bytes | 3 | ~2400 sats | Common |
| `fill()` full | User | ~300 bytes | 2 | ~1600 sats | Common |
| `atomicFill()` | **Provider** | ~350 bytes | 2 | ~1600 sats | Per atomic swap |
| `cancel()` | User | ~250 bytes | 1 | ~800 sats | Occasional |
| `coordinatorCancel()` | **Provider** | ~250 bytes | 1 | ~800 sats | Occasional |

**Provider Fee Exposure**: **MEDIUM-HIGH**
- Same pattern as BuyOrder
- `atomicFill()` and `coordinatorCancel()` expose provider to fees

**Overall Scalability Risk**: **MEDIUM**
- Simpler than BuyOrder (no price improvement logic)
- Same atomic swap and cancellation exposure

---

### Independent Analysis: MintingOrder.cash (Deprecated)

**Status**: Deprecated | **File**: `contracts/MintingOrder.cash`

#### Purpose Overview

A coordinator-gated covenant for orders that result in new token minting. **Superseded by instant market creation** with pre-minted tokens.

Key difference from BuyOrder: Can **only be filled by the coordinator**, preventing griefing attacks where anyone could fill orders incorrectly.

#### Detailed Functioning

**Spending Paths:**

| Function | Purpose | Broadcaster | Fee Payer |
|----------|---------|-------------|-----------|
| `coordinatorFill(...)` | Coordinator fills during activation | Coordinator | **Provider** |
| `cancel(pubkey, sig)` | Maker reclaims MUSD | Maker | User |

#### Key Code Examples

**Coordinator-only fill:**
```cashscript
function coordinatorFill(
    pubkey coordPk,
    sig coordSig,
    bytes32 tokenCategory,
    int tokenAmount,
    int tokenOutputIndex,
    int musdOutputIndex
) {
    // Verify coordinator identity
    require(hash160(coordPk) == coordinatorPkh, "Not coordinator");
    require(checkSig(coordSig, coordPk), "Invalid coordinator signature");

    // Flexible output index validation
    require(
        tx.outputs[tokenOutputIndex].lockingBytecode == makerTokenLockingBytecode,
        "Tokens must go to maker"
    );
}
```

#### Scalability and Fee Analysis

**Provider Fee Exposure**: **HIGH** (but deprecated)
- All fills require coordinator - 100% provider fee exposure
- This is why it was deprecated in favor of pre-minted tokens

**Overall Scalability Risk**: **N/A** (not in production)

---

### Independent Analysis: ConditionalTokens.cash (Legacy)

**Status**: Legacy | **File**: `contracts/ConditionalTokens.cash`

#### Purpose Overview

The original binary prediction market contract using **BCH as collateral** instead of MUSD. Users can:
- `mint()` - Deposit BCH, receive equal YES + NO tokens
- `merge()` - Return equal YES + NO tokens, receive BCH (exit before resolution)
- `redeem()` - Exchange winning tokens for BCH after resolution
- `resolve()` - Oracle resolves market

#### Detailed Functioning

**Key Difference**: Uses BCH (1:1 sat ratio) instead of MUSD stablecoin.

**Spending Paths:**

| Function | Purpose | Broadcaster | Fee Payer |
|----------|---------|-------------|-----------|
| `mint(depositAmount)` | Deposit BCH, get token pairs | Depositor | User |
| `merge(mergeAmount)` | Return pairs, get BCH | Token holder | User |
| `redeem(redeemAmount)` | Exchange winners for BCH | Winner | User |
| `resolve(oracleSig, oracleMessage)` | Set outcome | Oracle | External |

#### Scalability and Fee Analysis

**Provider Fee Exposure**: **LOW**
- All operations are user-initiated
- No coordinator involvement in normal flow

**Overall Scalability Risk**: **LOW**
- Better fee model but lacks stablecoin benefits
- Replaced by ConditionalTokensMVP for price stability

---

### Independent Analysis: MultiOutcomeMarket.cash (Unused)

**Status**: Unused | **File**: `contracts/MultiOutcomeMarket.cash`

#### Purpose Overview

Prediction market supporting **2-256 mutually exclusive outcomes** (e.g., sports events with 3+ outcomes). Uses MUSD collateral.

**Not currently used** - multi-outcome events are implemented via **linked binary markets** instead for simplicity.

#### Detailed Functioning

**State Management (NFT Commitment - 38 bytes):**
| Bytes | Field |
|-------|-------|
| 0 | resolved (`0x00` or `0x01`) |
| 1 | winningOutcome (index 0-255) |
| 2-5 | resolutionBlock |
| 6-37 | winningCategory (32 bytes) |

**Oracle Message (37 bytes):**
- eventId (32) + blockHeight (4) + winningOutcome (1)

**Spending Paths:**

| Function | Broadcaster | Fee Payer |
|----------|-------------|-----------|
| `deposit(amount)` | Coordinator | Provider |
| `resolve(oracleSig, oracleMessage, winningCategory)` | Oracle | External |
| `redeem(redeemAmount)` | Winner | User |

#### Scalability and Fee Analysis

**Provider Fee Exposure**: **MEDIUM**
- `deposit()` requires coordinator
- Redemption is user-paid

**Overall Scalability Risk**: **N/A** (not in production)

---

### Independent Analysis: TradeSettlement.cash (Exploratory)

**Status**: Exploratory | **File**: `contracts/TradeSettlement.cash`

#### Purpose Overview

Enables atomic peer-to-peer trades using **off-chain order signatures**. Orders are signed off-chain and settled on-chain atomically.

**Not actively used** - current architecture uses BuyOrder/SellOrder covenants instead.

#### Detailed Functioning

**Order Message (57 bytes):**
- side (1) + tokenCategory (32) + amount (8) + price (8) + nonce (8)

**Spending Paths:**

| Function | Broadcaster | Fee Payer |
|----------|-------------|-----------|
| `settle(...)` | Taker | User |
| `swap(tokenAmount, bchAmount)` | Either party | User |

#### Scalability and Fee Analysis

**Provider Fee Exposure**: **LOW**
- Both operations are user-initiated
- Good fee model for secondary trading

**Overall Scalability Risk**: **LOW** (if implemented)

---

### Independent Analysis: OracleDemo.cash (Educational)

**Status**: Educational | **File**: `contracts/OracleDemo.cash`

#### Purpose Overview

Demonstrates **oracle datasig verification patterns** used in prediction market resolution. Based on HodlVault pattern.

**Oracle Message (9 bytes):**
- blockHeight (4) + price (4) + outcome (1)

**Spending Paths:**

| Function | Purpose |
|----------|---------|
| `spend(ownerSig, oracleSig, oracleMessage)` | Spend when oracle confirms target outcome |
| `refund(ownerSig)` | Emergency refund after 1000 blocks |

#### Key Code Pattern

```cashscript
// Validate timing constraints
require(blockHeight >= minBlock, "Oracle data too old");
require(tx.time >= blockHeight, "Block height in future");

// Validate outcome matches target
require(outcome == targetOutcome, "Outcome does not match target");

// Verify oracle signature over the message
require(checkDataSig(oracleSig, oracleMessage, oraclePk), "Invalid oracle signature");

// Verify owner's transaction signature
require(checkSig(ownerSig, ownerPk), "Invalid owner signature");
```

---

### Independent Analysis: SimpleToken.cash (Educational)

**Status**: Educational | **File**: `contracts/SimpleToken.cash`

#### Purpose Overview

Demonstrates **CashTokens minting NFT patterns** - how to create and manage fungible tokens with a minting authority NFT.

**Key Concept**: Contract holds a **minting NFT** (`tokenCategory + 0x02`) that grants authority to create new tokens.

**Spending Paths:**

| Function | Purpose |
|----------|---------|
| `mint(depositAmount)` | Deposit BCH, receive 1:1 tokens |
| `redeem(redeemAmount)` | Return tokens, receive BCH (tokens burned) |
| `adminWithdraw(sig, amount)` | Admin withdraws excess BCH |

#### Key Code Pattern

```cashscript
// Check that input has the minting NFT
bytes inputCategory = tx.inputs[0].tokenCategory;
require(inputCategory == tokenCategory + 0x02, "Missing minting NFT");

// Output 0: Contract continues with minting NFT
require(tx.outputs[0].tokenCategory == inputCategory, "Must preserve minting NFT");
```

---

## Aggregated System Overview: All Contracts

### System Purpose

The BCH Prediction Market is a **decentralized prediction market platform** on Bitcoin Cash that:

1. Creates binary YES/NO markets for event outcomes
2. Uses **MUSD stablecoin** for collateral (price stability)
3. Implements a **Central Limit Order Book (CLOB)** for price discovery
4. Enables **trustless trading** via covenant-locked orders
5. Resolves markets via **oracle signature** verification

### Contract Interconnections

```mermaid
flowchart TB
    subgraph Users["User Layer"]
        Maker[Maker Wallet]
        Taker[Taker Wallet]
        Winner[Winner Wallet]
    end

    subgraph Covenants["Order Covenants"]
        Buy[BuyOrder.cash<br/>Locks MUSD]
        Sell[SellOrder.cash<br/>Locks Tokens]
    end

    subgraph Market["Market Contract"]
        MVP[ConditionalTokensMVP.cash<br/>State NFT + Tokens]
    end

    subgraph Provider["Provider Services"]
        Coord[Coordinator]
        OB[OrderBook]
    end

    subgraph External["External"]
        Oracle[Oracle]
    end

    Maker -->|Lock MUSD| Buy
    Maker -->|Lock Tokens| Sell

    Taker -->|fill with tokens| Buy
    Taker -->|fill with MUSD| Sell

    Coord -->|atomicFill| Buy
    Coord -->|atomicFill| Sell
    Coord -->|buy| MVP

    Oracle -->|resolve| MVP

    MVP -->|redeem| Winner

    OB -->|detect match| Coord

    style Coord fill:#f99
    style Buy fill:#9f9
    style Sell fill:#9f9
    style MVP fill:#99f
```

### Overall Architecture Diagram

```mermaid
sequenceDiagram
    participant User as User Wallet
    participant OB as OrderBook Service
    participant Coord as Coordinator
    participant Buy as BuyOrder Covenant
    participant Sell as SellOrder Covenant
    participant MVP as ConditionalTokensMVP
    participant Oracle as Oracle Service

    Note over User,Oracle: === MARKET CREATION (Provider pays) ===
    User->>Coord: Create market request
    Coord->>MVP: Deploy contract + pre-mint tokens
    Note right of Coord: ~3000 sats

    Note over User,Oracle: === PRIMARY TRADING (Provider pays) ===
    User->>Buy: Lock MUSD (create BuyOrder)
    Note right of User: User pays ~800 sats
    User->>OB: Submit order

    User->>Buy: Lock MUSD for complementary order
    OB->>Coord: Cross-book match detected!

    Coord->>MVP: buy(amount) - distribute tokens
    Note right of Coord: Provider pays ~2000 sats
    MVP-->>User: YES tokens
    MVP-->>User: NO tokens

    Note over User,Oracle: === SECONDARY TRADING (Mixed) ===
    User->>Sell: Lock tokens (create SellOrder)
    User->>OB: Submit sell order

    alt P2P Fill (User pays)
        User->>Sell: fill() with MUSD
        Note right of User: Taker pays ~1600 sats
    else Atomic Swap (Provider pays)
        Coord->>Buy: atomicFill()
        Coord->>Sell: atomicFill()
        Note right of Coord: Provider pays ~1600 sats
    end

    Note over User,Oracle: === RESOLUTION (Oracle pays) ===
    Oracle->>MVP: resolve(sig, message)
    Note right of Oracle: ~1000 sats

    Note over User,Oracle: === REDEMPTION (User pays) ===
    User->>MVP: redeem(amount) with winning tokens
    Note right of User: User pays ~1500 sats
    MVP-->>User: MUSD payout
```

### System-Wide Scalability Assessment

#### Fee Distribution Summary

| Category | Operations | Fee Payer | Est. Daily Cost (10k users) |
|----------|------------|-----------|----------------------------|
| **Market Creation** | Genesis, deploy | Provider | ~30k sats (10 markets) |
| **Cross-Book Matching** | MVP.buy() ×2 | **Provider** | ~4M sats (1000 matches) |
| **Atomic Swaps** | atomicFill() | **Provider** | ~1.6M sats (1000 swaps) |
| **Coordinator Cancels** | coordinatorCancel() | **Provider** | ~80k sats (100 cancels) |
| **P2P Fills** | fill() | User | N/A (user-paid) |
| **User Cancels** | cancel() | User | N/A (user-paid) |
| **Redemptions** | redeem() | User | N/A (user-paid) |
| **Resolution** | resolve() | Oracle | N/A (external) |

#### Provider Cost Projection

**Daily Volume Assumptions (Moderate):**
- 10 new markets created
- 1,000 cross-book matches (YES+NO buy orders)
- 500 atomic swaps (covenant-to-covenant)
- 100 coordinator cancellations

**Estimated Daily Provider Costs:**
```
Market Creation:     10 × 3,000 sats    =     30,000 sats
Cross-Book Matching: 1,000 × 4,000 sats = 4,000,000 sats
Atomic Swaps:        500 × 1,600 sats   =   800,000 sats
Coord Cancels:       100 × 800 sats     =    80,000 sats
─────────────────────────────────────────────────────────
TOTAL DAILY:                              4,910,000 sats
                                          ≈ $20 USD (at $40k BCH)
```

**Monthly Provider Cost:** ~150M sats ≈ **$600 USD**

**At High Volume (10x):**
- 10,000 matches/day → ~$200 USD/day → **$6,000 USD/month**

#### Critical Bottlenecks

1. **Cross-Book Matching** - Highest provider fee exposure
   - Every complementary order pair requires 2 coordinator transactions
   - Scales linearly with trading volume

2. **UTXO Contention** - Mitigated by MarketManager architecture
   - Each market now has isolated wallet
   - No concurrent UTXO selection conflicts

3. **Covenant Proliferation** - Dust accumulation
   - Partial fills create new covenant UTXOs
   - Each requires 800 sats dust

### Recommendations for Mitigation

1. **Shift Cross-Book to User-Paid Settlement**
   - Modify architecture so users broadcast matching transactions
   - Coordinator provides coordination but users pay fees

2. **Batch Multiple Matches**
   - Combine multiple cross-book matches in single transaction
   - Reduces per-match overhead

3. **Implement Trading Fees**
   - Charge small percentage fee on trades
   - Offset provider operational costs
   - Common in prediction markets (0.1-2%)

4. **Encourage P2P Fills Over Atomic Swaps**
   - P2P fills are user-paid
   - Atomic swaps are provider-paid
   - UI/UX should favor P2P when possible

5. **Fee UTXO Management**
   - Pre-fragment coordinator BCH into small UTXOs
   - Maintain inventory of ~7000 sat UTXOs for fees
   - Automate consolidation during low-activity periods

---

*Analysis generated: February 2026*
*Contract versions: CashScript ^0.12.0*
