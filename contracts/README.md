# BCH Prediction Market - Smart Contracts

This directory contains CashScript smart contracts for the Bitcoin Cash prediction market platform.

**Status:** ✅ Working on Chipnet (December 2025)  
**Architecture:** Instant market creation with pre-minted tokens  
**Payment:** MUSD stablecoin (CashToken) instead of BCH

## Overview

| Contract | Bytes | Purpose | Status |
|----------|-------|---------|--------|
| `ConditionalTokensMVP.cash` | 1166 | Core binary prediction market (MUSD) | ✅ In Use |
| `BuyOrder.cash` | 1617 | Covenant buy orders (MUSD locked) | ✅ In Use |
| `SellOrder.cash` | 1583 | Covenant sell orders (tokens locked) | ✅ In Use |
| `MultiOutcomeMarket.cash` | 1039 | Multi-outcome events (2-256 outcomes) | ✅ Reference |
| `MintingOrder.cash` | ~850 | Pre-activation orders | ⚠️ Deprecated |
| `TradeSettlement.cash` | 986 | Atomic trade settlement | ✅ Reference |
| `OracleDemo.cash` | 254 | Oracle signature pattern | ✅ Reference |

**Demo:** Run `npm run test:musd-orders` to test MUSD-based covenant orders on chipnet.

---

## Architecture: Instant Pre-mint Model

Markets are created instantly with the full token supply pre-minted at genesis:

```
MARKET CREATION (Instant)
┌────────────────────────────────────────────────────────────┐
│  1. Pre-genesis TX (YES) → creates YES token category      │
│  2. Pre-genesis TX (NO) → creates NO token category        │
│  3. Genesis TX:                                            │
│     - Mints 1 billion YES tokens                          │
│     - Mints 1 billion NO tokens                           │
│     - Creates state NFT for contract                      │
│     - All tokens held by coordinator                      │
│  → Market IMMEDIATELY ACTIVE                               │
└────────────────────────────────────────────────────────────┘

CROSS-BOOK MATCHING
┌────────────────────────────────────────────────────────────┐
│  When YES BUY + NO BUY orders sum to >= $1.00:            │
│  • Orderbook detects complementary match                   │
│  • Coordinator distributes tokens from supply             │
│  • Both buyers receive their outcome tokens               │
└────────────────────────────────────────────────────────────┘

SECONDARY TRADING
┌────────────────────────────────────────────────────────────┐
│  • BuyOrder covenant: Lock MUSD, receive tokens           │
│  • SellOrder covenant: Lock tokens, receive MUSD          │
│  • Atomic swaps between covenants                         │
└────────────────────────────────────────────────────────────┘
```

**Why Pre-mint?** CashToken's "minting" NFT capability only creates new NFTs, not fungible tokens. Fungible tokens must be created at genesis time. The pre-mint architecture mints the full supply upfront and distributes on demand.

---

## MUSD Stablecoin Integration

All contracts now use **MUSD stablecoin** (a CashToken) instead of BCH for:
- Order payments (BuyOrder/SellOrder)
- Collateral tracking
- Winner redemptions

BCH is still required for:
- Transaction fees (paid to miners)
- Dust outputs (~800-1000 sats per token output)

### tMUSD for Testing

On chipnet, we use **tMUSD** (test MUSD) for development:

```bash
# Mint tMUSD and distribute to test wallets
npm run mint:tmusd

# Test MUSD-based orders
npm run test:musd-orders
```

### MUSD Category

| Network | Category ID (txid format) |
|---------|---------------------------|
| Mainnet | `b38a33f750f84c5c169a6f23cb873e6e79605021585d4f3408789689ed87f366` |
| Chipnet | See `scripts/tmusd-config.json` after running `mint:tmusd` |

---

## Production Contract: ConditionalTokensMVP

### Purpose

The main smart contract for binary prediction markets. Manages:
- Market state via mutable NFT commitment
- MUSD collateral tracking
- Token redemption after resolution

### Constructor Parameters

```solidity
contract ConditionalTokensMVP(
    bytes32 yesCategory,       // YES token category (little-endian)
    bytes32 noCategory,        // NO token category (little-endian)
    pubkey oraclePk,           // Oracle's public key for resolution
    int minResolutionBlock,    // Earliest block for resolution (0 = any)
    bytes32 musdCategory       // MUSD stablecoin token category
)
```

### Functions

#### `buy(int amount)`
Deposit MUSD to receive YES/NO token pairs.

**Inputs:**
- Input 0: Contract state UTXO
- Inputs 1+: Supply UTXOs + MUSD deposit

**Outputs:**
- Output 0: Contract state (MUSD collateral increased)
- Output 3: YES tokens to buyer
- Output 4: NO tokens to buyer

#### `redeem(int redeemAmount)`
Exchange winning tokens for MUSD after resolution.

**Inputs:**
- Input 0: Contract state UTXO
- Input 1: Winning tokens

**Outputs:**
- Output 0: Contract state (continues)
- Output 1: MUSD payout to winner

#### `resolve(datasig oracleSig, bytes oracleMessage)`
Oracle resolves the market with signed outcome.

**Oracle Message Format (5 bytes):**
```
┌─────────────────┬─────────┐
│  Block Height   │ Outcome │
│   (4 bytes)     │(1 byte) │
│  little-endian  │ 0 or 1  │
└─────────────────┴─────────┘
```

- `blockHeight` ≥ `minResolutionBlock`
- `outcome`: 0 = NO wins, 1 = YES wins
- **Important:** Transaction must set `locktime` to `blockHeight` (contract requires `tx.time >= blockHeight`)

### Contract State (NFT Commitment - 6 bytes)

```
┌──────────┬─────────┬──────────────────┐
│ Resolved │ Outcome │ Resolution Block │
│ (1 byte) │ (1 byte)│    (4 bytes)     │
│ 0x00/01  │ 0x00/01 │  little-endian   │
└──────────┴─────────┴──────────────────┘
```

---

## Trading Fees

All trades enforce maker/taker fees directly in the smart contracts. Fees are collected as MUSD to a global fee wallet.

| Fee Type | Rate | Basis |
|----------|------|-------|
| **Maker fee** | 0.5% (50 bps) | Order placed first (provides liquidity) |
| **Taker fee** | 1.5% (150 bps) | Order that matched (removes liquidity) |
| **Redemption** | FREE | Winners receive full $1.00 per share |

**Fee Flow:**
```
Order Creation (BuyOrder):
├── User locks: Trade Value + 0.5% Maker Fee
└── Example: $6.00 trade → locks $6.03 MUSD

Fill Transaction:
├── Input: Covenant with $6.03 MUSD
├── Output 1: Tokens to buyer
├── Output 2: MUSD to market wallet (minus taker fee)
├── Output 3: Fees to fee wallet ($0.03 maker + $0.09 taker)
└── Total fees: 2% combined
```

**Fee Type Determination (Intent-Based):**

The fee type (maker vs taker) is determined atomically at order intent creation, before the covenant is locked on-chain. This ensures the covenant always locks the exact correct MUSD amount:

```
Maker order: locks tradeValue + 0.5% fee buffer
Taker order: locks tradeValue + 1.5% fee buffer
```

The `isMaker` flag is passed to the `fill()` function, selecting which fee rate applies. Both maker and taker fees are collected in a single fee output to the fee wallet address.

**Configuration:**
- Fee rates: `src/config/fees.ts`
- Fee wallet: `src/config/feeWallet.ts`

---

## Covenant-Locked Orders (MUSD Version)

### BuyOrder.cash

Locks **MUSD** in a covenant that accepts outcome tokens at a specified price. Enables trustless limit buy orders with **price improvement** support and on-chain fee enforcement.

```solidity
contract BuyOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Outcome token category to buy
    int pricePerShare,       // Price in PRICE_SCALE format (100,000,000 = $1.00)
    bytes20 makerTokenPkh,   // Where to send outcome tokens when filled
    bytes32 musdCategory,    // MUSD stablecoin token category
    bytes20 coordinatorPkh,  // Coordinator's pubkey hash (for coordinatorCancel)
    bytes20 feeRecipientPkh, // Fee wallet pubkey hash
    int makerFeeBps,         // Maker fee in basis points (50 = 0.5%)
    int takerFeeBps          // Taker fee in basis points (150 = 1.5%)
)
```

**Price Improvement:**
When cross-book orders match with prices summing to > $1.00, the later order (FIFO) receives price improvement. The `fill()` function accepts an `effectivePrice` parameter that must be ≤ `pricePerShare`. If `effectivePrice` is lower, the difference is refunded to the maker atomically.

**Functions:**

#### `fill(int fillAmount, int effectivePrice)`
Anyone can fill by providing outcome tokens. If `effectivePrice < pricePerShare`, the difference is refunded to the maker (price improvement).

**Inputs:**
- Input 0: Covenant UTXO (locked MUSD)
- Input 1: Filler's outcome tokens
- Input 2+: BCH for fees/dust

**Outputs (partial fill):**
- Output 0: Covenant continues with remaining MUSD (minus maker fee)
- Output 1: Outcome tokens to maker
- Output 2: MUSD to filler (minus taker fee)
- Output 3: **Fees to fee wallet (maker + taker)**
- Output 4: (optional) Refund MUSD to maker (price improvement)

**Outputs (full fill):**
- Output 0: Outcome tokens to maker
- Output 1: MUSD to filler (minus taker fee)
- Output 2: **Fees to fee wallet (maker + taker)**
- Output 3: (optional) Refund MUSD to maker (price improvement)

#### `atomicFill(int fillAmount, int effectivePrice, bytes25 sellerLockingBytecode)`
For covenant-to-covenant atomic swaps. Supports price improvement refunds.

**Outputs (no refund):**
- Output 0: MUSD to seller
- Output 1: Outcome tokens to buyer

**Outputs (with price improvement refund):**
- Output 0: MUSD to seller (at effective price)
- Output 1: Outcome tokens to buyer
- Output 2: Refund MUSD to buyer (price improvement)

#### `cancel(pubkey makerPk, sig makerSig)`
Only the maker can cancel and reclaim MUSD.

#### `coordinatorCancel(pubkey coordinatorPk, sig coordinatorSig)`
Coordinator can cancel on behalf of maker. Funds always return to maker (enforced by contract).

---

### SellOrder.cash

Locks **outcome tokens** in a covenant that accepts MUSD at a specified price. Enables trustless limit sell orders with on-chain fee enforcement.

```solidity
contract SellOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Outcome token category being sold
    int pricePerShare,       // Price in PRICE_SCALE format (100,000,000 = $1.00)
    bytes20 makerMusdPkh,    // Where to send MUSD when filled
    bytes32 musdCategory,    // MUSD stablecoin token category
    bytes20 coordinatorPkh,  // Coordinator's pubkey hash (for coordinatorCancel)
    bytes20 feeRecipientPkh, // Fee wallet pubkey hash
    int makerFeeBps,         // Maker fee in basis points (50 = 0.5%)
    int takerFeeBps          // Taker fee in basis points (150 = 1.5%)
)
```

**Functions:**

#### `fill(int fillAmount)`
Anyone can fill by providing MUSD.

**Inputs:**
- Input 0: Covenant UTXO (locked outcome tokens)
- Input 1: Filler's MUSD tokens
- Input 2+: BCH for fees/dust

**Outputs (partial fill):**
- Output 0: Covenant continues with remaining tokens
- Output 1: MUSD to maker
- Output 2: Outcome tokens to filler

**Outputs (full fill):**
- Output 0: MUSD to maker
- Output 1: Outcome tokens to filler

#### `atomicFill(int fillAmount, bytes25 buyerLockingBytecode)`
For covenant-to-covenant atomic swaps.

#### `cancel(pubkey makerPk, sig makerSig)`
Only the maker can cancel and reclaim tokens.

---

### Atomic Swaps (Covenant-to-Covenant)

Both `BuyOrder` and `SellOrder` contracts include an `atomicFill()` function for direct covenant-to-covenant swaps. This enables trustless peer-to-peer trading without any intermediary.

#### Transaction Structure

```
Inputs:
  [0] SellOrder covenant (has outcome tokens)
  [1] BuyOrder covenant (has MUSD)
  [2] Fee UTXO (BCH for dust/fees)

Outputs:
  [0] MUSD to seller (SellOrder maker)
  [1] Outcome tokens to buyer (BuyOrder maker)
  [2] BCH change (optional)
```

#### Key Points

- **SellOrder.atomicFill()** must be input 0, validates MUSD → seller
- **BuyOrder.atomicFill()** must be input 1, validates tokens → buyer
- Both require full fills (no partial atomic swaps)
- Dust outputs (800 sats) required for all token outputs

#### Example (from test script)

```typescript
// Build locking bytecodes (25 bytes P2PKH)
const sellerLocking = new Uint8Array([
  0x76, 0xa9, 0x14, // OP_DUP OP_HASH160 OP_PUSHBYTES_20
  ...seller.publicKeyHash,
  0x88, 0xac, // OP_EQUALVERIFY OP_CHECKSIG
]);

// Calculate effective price (may differ from limit price due to price improvement)
const effectivePrice = 60000000n; // $0.60 in PRICE_SCALE

const swapTx = new TransactionBuilder({ provider });

// Input 0: SellOrder releases tokens
swapTx.addInput(sellUtxo, sellContract.unlock.atomicFill(amount, effectivePrice, buyerLocking));

// Input 1: BuyOrder releases MUSD
swapTx.addInput(buyUtxo, buyContract.unlock.atomicFill(amount, effectivePrice, sellerLocking));

// Input 2: Fee UTXO
swapTx.addInput(feeUtxo, sigTemplate.unlockP2PKH());

// Output 0: MUSD to seller (at effective price)
swapTx.addOutput({
  to: seller.tokenAddress,
  amount: 800n,
  token: { category: musdCategory, amount: musdAmount },
});

// Output 1: Tokens to buyer
swapTx.addOutput({
  to: buyer.tokenAddress,
  amount: 800n,
  token: { category: outcomeCategory, amount: tokenAmount },
});

// Output 2: Refund to buyer (if price improvement exists)
if (refundAmount > 0n) {
  swapTx.addOutput({
    to: buyer.tokenAddress,
    amount: 800n,
    token: { category: musdCategory, amount: refundAmount },
  });
}

await swapTx.send();
```

---

## Deprecated: MintingOrder.cash

⚠️ **This contract is deprecated** with the instant market creation architecture. It was designed for "pending" markets that required activation, but markets are now created instantly with pre-minted tokens.

The contract is kept for reference and backwards compatibility but is no longer used in the main flow.

---

## Economic Model (MUSD)

With MUSD stablecoin, the economic model is simplified:

**Constants:**
- 1 MUSD = $1.00 USD (stablecoin)
- MUSD has 6 decimals (1,000,000 base units = 1 MUSD)
- TOKEN_SCALE = 100,000 raw units = 1 share
- PRICE_SCALE = 100,000,000 = $1.00

**MUSD Calculation Formula (in contracts):**
```
musdAmount = (fillAmount × pricePerShare) / 10,000,000
```

Where:
- `fillAmount` = token amount in TOKEN_SCALE units
- `pricePerShare` = price in PRICE_SCALE format
- Division happens AFTER multiplication to preserve precision for decimal prices

**Examples:**
- Buy 10 YES @ $0.60:
  - fillAmount = 1,000,000 (10 × TOKEN_SCALE)
  - pricePerShare = 60,000,000 (0.60 × PRICE_SCALE)
  - MUSD = (1,000,000 × 60,000,000) / 10,000,000 = 6,000,000 raw = 6 MUSD ✓

- Buy 10 YES @ $0.55:
  - fillAmount = 1,000,000 (10 × TOKEN_SCALE)
  - pricePerShare = 55,000,000 (0.55 × PRICE_SCALE)
  - MUSD = (1,000,000 × 55,000,000) / 10,000,000 = 5,500,000 raw = 5.5 MUSD ✓

**Resolution:**
- YES wins → YES holders redeem 1 MUSD/token
- NO wins → NO holders redeem 1 MUSD/token

**Advantages over BCH:**
- No BCH/USD conversion needed
- Prices stable in USD terms
- Users don't need to worry about BCH volatility

---

## Development

### Compile Contracts

```bash
# Compile all contracts individually
cashc contracts/BuyOrder.cash -o artifacts/BuyOrder.json
cashc contracts/SellOrder.cash -o artifacts/SellOrder.json
cashc contracts/ConditionalTokensMVP.cash -o artifacts/ConditionalTokensMVP.json
```

### Run Tests

```bash
# Test MUSD-based covenant orders (requires tMUSD)
npm run mint:tmusd      # First time only
npm run test:musd-orders

# Test instant market creation
npx tsx scripts/test-instant-market.ts

# All contract tests
npm run test:contracts
```

---

## File Structure

```
contracts/
├── README.md                  # This file
├── ConditionalTokensMVP.cash  # ✅ Binary markets (MUSD collateral)
├── BuyOrder.cash              # ✅ Covenant buy orders (MUSD locked)
├── SellOrder.cash             # ✅ Covenant sell orders (tokens locked)
├── MultiOutcomeMarket.cash    # Reference: multi-outcome events
├── MintingOrder.cash          # ⚠️ Deprecated (kept for reference)
├── OracleDemo.cash            # Reference: oracle pattern
├── SimpleToken.cash           # Reference: CashTokens pattern
└── TradeSettlement.cash       # Reference: atomic settlement

artifacts/
├── BuyOrder.json              # Compiled BuyOrder
├── SellOrder.json             # Compiled SellOrder
├── ConditionalTokensMVP.json  # Compiled binary market
└── ...
```

---

## Chipnet Resources

- **Faucet:** https://tbch.googol.cash/
- **Explorer:** https://chipnet.chaingraph.cash/
- **Network:** `ElectrumNetworkProvider('chipnet')`

---

*Last Updated: February 6, 2026*
