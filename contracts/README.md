# BCH Prediction Market - Smart Contracts

This directory contains CashScript smart contracts for the Bitcoin Cash prediction market platform.

**Status:** ✅ Working on Chipnet (December 2025)  
**Architecture:** On-the-fly minting (tokens created at first trade)

## Overview

| Contract | Opcodes | Bytes | Purpose | Status |
|----------|---------|-------|---------|--------|
| `ConditionalTokensMVP.cash` | 141 | 217 | Core prediction market | ✅ In Use |
| `BuyOrder.cash` | 120 | 175 | Covenant-locked buy orders | ✅ Tested |
| `SellOrder.cash` | 120 | 175 | Covenant-locked sell orders | ✅ Tested |
| `TradeSettlement.cash` | ~180 | ~280 | Atomic trade settlement | ✅ Reference |
| `OracleDemo.cash` | 42 | 60 | Oracle signature pattern | ✅ Reference |
| `SimpleToken.cash` | 130 | 194 | CashTokens demo | ✅ Reference |
| `ConditionalTokens.cash` | 207 | 319 | Full version (over limit) | ⚠️ Reference |

**Demo:** Run `npm run demo:covenant` to test covenant-locked orders on chipnet.

---

## Production Contract: ConditionalTokensMVP

### Purpose

The main smart contract for prediction markets. Manages:
- Market state via mutable NFT commitment
- BCH collateral locking
- Token redemption after resolution

### On-the-Fly Minting Architecture

Unlike traditional pre-minting, our architecture creates tokens at the time of first trade:

```
┌─────────────────────────────────────────────────────────────────┐
│  1. MARKET REGISTRATION (Off-chain)                              │
│     - Market registered with coordinator (pending status)        │
│     - Order book collects YES/NO buy orders                      │
│     - NO tokens exist yet                                        │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ First complementary match
┌─────────────────────────────────────────────────────────────────┐
│  2. MARKET ACTIVATION (Single atomic transaction)                │
│     a) Create YES token category (genesis)                       │
│     b) Create NO token category (genesis)                        │
│     c) Deploy contract with state NFT                            │
│     d) Mint exact amount of YES/NO tokens needed                 │
│     e) Distribute tokens to matched buyers                       │
│     f) Lock combined BCH collateral in contract                  │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│  3. TRADING & RESOLUTION                                         │
│     - Additional trades via order book                           │
│     - Oracle resolves market with signed outcome                 │
│     - Winners redeem tokens for BCH                              │
└─────────────────────────────────────────────────────────────────┘
```

### Constructor Parameters

```solidity
contract ConditionalTokensMVP(
    bytes32 yesCategory,       // YES token category (little-endian)
    bytes32 noCategory,        // NO token category (little-endian)
    pubkey oraclePk,           // Oracle's public key for resolution
    int minResolutionBlock     // Earliest block for resolution (0 = any)
)
```

### Functions

#### `buy(int amount)`
Deposit BCH to receive YES/NO token pairs.

**Inputs:**
- Input 0: Contract state UTXO
- Inputs 1+: Supply UTXOs + BCH deposit

**Outputs:**
- Output 0: Contract state (BCH increased)
- Output 3: YES tokens to buyer
- Output 4: NO tokens to buyer

#### `redeem(int redeemAmount)`
Exchange winning tokens for BCH after resolution.

**Inputs:**
- Input 0: Contract state UTXO
- Input 1: Winning tokens

**Outputs:**
- Output 0: Contract state (BCH reduced)
- Output 1: BCH payout to winner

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

- `resolved`: 0x00 = active, 0x01 = resolved
- `outcome`: 0x00 = NO won, 0x01 = YES won
- `resolutionBlock`: Block height when resolved

---

## Covenant-Locked Orders

### BuyOrder.cash

Locks BCH in a covenant that accepts tokens at a specified price. Enables trustless limit buy orders.

```solidity
contract BuyOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Required token category (YES or NO)
    int pricePerToken,       // Price per token in satoshis
    bytes20 makerTokenPkh    // Where to send tokens when filled
)
```

**Functions:**

#### `fill(int fillAmount)`
Anyone can fill by providing tokens.

**Inputs:**
- Input 0: Covenant UTXO (locked BCH)
- Input 1: Filler's tokens

**Outputs (partial fill):**
- Output 0: Covenant continues with remaining BCH
- Output 1: Tokens to maker
- Output 2: BCH to filler

**Outputs (full fill):**
- Output 0: Tokens to maker
- Output 1: BCH to filler

#### `cancel(pubkey makerPk, sig makerSig)`
Only the maker can cancel and reclaim BCH.

**Outputs:**
- Output 0: BCH returned to maker

---

### SellOrder.cash

Locks tokens in a covenant that accepts BCH at a specified price. Enables trustless limit sell orders.

```solidity
contract SellOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Token category being sold
    int pricePerToken,       // Price per token in satoshis
    bytes20 makerBchPkh      // Where to send BCH when filled
)
```

**Functions:**

#### `fill(int fillAmount)`
Anyone can fill by providing BCH.

**Inputs:**
- Input 0: Covenant UTXO (locked tokens)
- Input 1: Filler's BCH

**Outputs (partial fill):**
- Output 0: Covenant continues with remaining tokens
- Output 1: BCH to maker
- Output 2: Tokens to filler

**Outputs (full fill):**
- Output 0: BCH to maker
- Output 1: Tokens to filler

#### `cancel(pubkey makerPk, sig makerSig)`
Only the maker can cancel and reclaim tokens.

**Outputs:**
- Output 0: Tokens returned to maker

---

### Covenant Order Flow

```
┌─────────────────────────────────────────────────────────────────┐
│  1. CREATE ORDER                                                 │
│     - User locks BCH (buy) or tokens (sell) in covenant         │
│     - Lock transaction creates covenant UTXO                     │
│     - Order registered in orderbook with lockTxid               │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ Match found
┌─────────────────────────────────────────────────────────────────┐
│  2. FILL ORDER                                                   │
│     - Taker provides counterparty asset (tokens or BCH)         │
│     - Fill transaction executes atomic swap                      │
│     - Partial fills recreate covenant with remainder            │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ OR
┌─────────────────────────────────────────────────────────────────┐
│  3. CANCEL ORDER (optional)                                      │
│     - Maker signs cancel transaction                             │
│     - Funds returned to maker                                    │
│     - Order removed from orderbook                               │
└─────────────────────────────────────────────────────────────────┘
```

---

### Atomic Swaps (Covenant-to-Covenant)

Both `BuyOrder` and `SellOrder` contracts include an `atomicFill()` function for direct covenant-to-covenant swaps. This enables trustless peer-to-peer trading without any intermediary.

#### `atomicFill(int fillAmount, bytes25 recipientLockingBytecode)`

Unlike the regular `fill()` function (which derives the counterparty from input 1's locking bytecode), `atomicFill()` takes the recipient address as a parameter. This allows two covenants to trade directly.

**Transaction Structure:**

```
Inputs:
  [0] SellOrder covenant (has tokens)
  [1] BuyOrder covenant (has BCH)

Outputs:
  [0] BCH to seller (SellOrder maker)
  [1] Tokens to buyer (BuyOrder maker)
```

**SellOrder.atomicFill():**
- Must be input 0
- Takes `buyerLockingBytecode` (where tokens go)
- Validates output 0 = BCH to seller, output 1 = tokens to buyer
- Full fills only (covenant balance must equal fillAmount)

**BuyOrder.atomicFill():**
- Must be input 1
- Takes `sellerLockingBytecode` (where BCH goes)
- Validates same output ordering as SellOrder
- Full fills only (remaining BCH <= dust)

**Why Two Functions?**

The regular `fill()` expects input 1 to be a P2PKH wallet, deriving the recipient from `tx.inputs[1].lockingBytecode`. In atomic swaps, both inputs are covenants, so we pass addresses explicitly.

**SDK Usage:**

```typescript
import { OrderCovenant } from './src/sdk/OrderCovenant.js';

const sdk = new OrderCovenant(provider);

await sdk.executeAtomicSwap({
  sellCovenantUtxo,
  sellContract,
  buyCovenantUtxo,
  buyContract,
  fillAmount: 10000n,
  sellerBchAddress: 'bchtest:qz...',
  buyerTokenAddress: 'bchtest:zq...',
  pricePerToken: 1n,
  tokenCategory: 'abc123...',
});
```

---

## Reference Contracts

### OracleDemo.cash

Demonstrates the oracle signature pattern using `datasig` and `checkDataSig()`.

```solidity
contract OracleDemo(
    pubkey ownerPk,       // Owner who can spend
    pubkey oraclePk,      // Oracle's public key
    int minBlock,         // Anti-replay protection
    int targetOutcome     // Required outcome (0 or 1)
)
```

**Functions:**
- `spend(sig, datasig, bytes)` - Spend when oracle confirms outcome
- `refund(sig)` - Emergency refund after timeout

### SimpleToken.cash

Demonstrates CashTokens minting/redemption patterns.

```solidity
contract SimpleToken(
    bytes32 tokenCategory,  // Token category ID
    pubkey adminPk          // Admin public key
)
```

**Functions:**
- `mint(int)` - Deposit BCH, receive tokens
- `redeem(int)` - Burn tokens, receive BCH
- `adminWithdraw(sig, int)` - Admin withdrawal

### TradeSettlement.cash (Planned)

For secondary market trading (peer-to-peer token swaps). Not yet integrated.

---

## Key Concepts

### `datasig` vs `sig`

| Type | Purpose | Use Case |
|------|---------|----------|
| `sig` | Transaction authorization | User signing a spend |
| `datasig` | Data attestation | Oracle signing outcomes |

```solidity
// Transaction signature
require(checkSig(userSig, userPk));

// Data signature (oracle)
require(checkDataSig(oracleSig, oracleMessage, oraclePk));
```

### CashTokens

| Capability | Meaning |
|------------|---------|
| (none) | Immutable NFT |
| mutable (`0x01`) | NFT commitment can change |
| minting (`0x02`) | Can create new fungible tokens |

**Important:** Fungible token amounts are set at genesis. The "minting" capability creates new NFTs of the same category, not more fungible tokens.

### Introspection

```solidity
tx.inputs[i].tokenCategory     // Token category + capability
tx.inputs[i].nftCommitment     // NFT data (up to 40 bytes)
tx.inputs[i].tokenAmount       // Fungible token amount
tx.inputs[i].value             // BCH satoshis
tx.inputs[i].lockingBytecode   // Script hash
tx.outputs[i].*                // Same for outputs
tx.time                        // Block height (locktime)
this.activeInputIndex          // Current input being evaluated
```

---

## Development

### Compile Contracts

```bash
# Compile all to JSON
npm run compile

# Compile specific contract with stats
cashc contracts/ConditionalTokensMVP.cash -c -s
```

### Run Tests

```bash
# All contract tests
npm run test:contracts

# Specific test
npm test -- --testPathPatterns=ConditionalTokens
```

---

## Economic Model

**Constants (Chipnet testing):**
- 1 BCH = $500 USD
- TOKEN_SCALE = 100,000 (raw units per share)
- PRICE_SCALE = 100,000,000 ($1.00)

**Example:**
- Buy 10 YES @ $0.65 = $6.50 = 1,300,000 sats
- Buy 10 NO @ $0.35 = $3.50 = 700,000 sats
- Total collateral: 2,000,000 sats

**Resolution:**
- YES wins → YES holders redeem $1.00/share
- NO wins → NO holders redeem $1.00/share

---

## File Structure

```
contracts/
├── README.md                  # This file
├── ConditionalTokensMVP.cash  # ✅ Production contract (141 opcodes)
├── BuyOrder.cash              # ✅ Covenant buy orders (120 opcodes)
├── SellOrder.cash             # ✅ Covenant sell orders (120 opcodes)
├── OracleDemo.cash            # Reference: oracle pattern
├── SimpleToken.cash           # Reference: CashTokens pattern
├── ConditionalTokens.cash     # Reference: full version (207 opcodes)
└── TradeSettlement.cash       # 📋 Planned: secondary trading

artifacts/
├── ConditionalTokensMVP.json  # Compiled artifact
├── BuyOrder.json              # Compiled BuyOrder
├── SellOrder.json             # Compiled SellOrder
└── ...

src/sdk/
├── MarketFactory.ts           # SDK for market operations
├── OrderCovenant.ts           # SDK for covenant order operations
└── types.ts                   # TypeScript interfaces

scripts/
└── demo-covenant-orders.ts    # Demo: test covenant orders on chipnet
```

---

## Chipnet Resources

- **Faucet:** https://tbch.googol.cash/
- **Explorer:** https://chipnet.imaginary.cash/
- **Network:** `ElectrumNetworkProvider('chipnet')`

---

*Last Updated: December 14, 2025*
