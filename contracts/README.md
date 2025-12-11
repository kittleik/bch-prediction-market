# BCH Prediction Market - Smart Contracts

This directory contains CashScript smart contracts for the Bitcoin Cash prediction market platform.

**Status:** ✅ Production-ready on Chipnet (December 10, 2025)

## Overview

| Contract | Opcodes | Bytes | Purpose |
|----------|---------|-------|---------|
| `OracleDemo.cash` | 42 | 60 | Oracle signature verification pattern |
| `SimpleToken.cash` | 130 | 194 | CashTokens minting/redemption |
| `ConditionalTokens.cash` | 207 | 319 | Core prediction market (full version) |
| `ConditionalTokensMVP.cash` | 141 | 217 | Core prediction market (MVP, optimized) |
| `TradeSettlement.cash` | ~180 | ~280 | Secondary trading (CLOB order settlement) |

## Contracts

### 1. OracleDemo

**Purpose:** Demonstrates the oracle signature verification pattern using `datasig` and `checkDataSig()`. This is the foundation for trustless market resolution.

**Constructor Parameters:**
```solidity
contract OracleDemo(
    pubkey ownerPk,      // Owner who can spend with oracle approval
    pubkey oraclePk,     // Oracle's public key for data signatures
    int minBlock,        // Minimum block height (anti-replay)
    int targetOutcome    // Required outcome (0 or 1) to unlock
)
```

**Functions:**
- `spend(sig ownerSig, datasig oracleSig, bytes oracleMessage)` - Spend funds when oracle confirms target outcome
- `refund(sig ownerSig)` - Emergency refund after 1000 blocks (~1 week)

**Oracle Message Format (9 bytes):**
```
┌─────────────────┬─────────────────┬─────────┐
│  Block Height   │     Price       │ Outcome │
│   (4 bytes)     │   (4 bytes)     │(1 byte) │
│  little-endian  │  little-endian  │  0 or 1 │
└─────────────────┴─────────────────┴─────────┘
```

**Security Features:**
- `blockHeight >= minBlock` - Prevents replay of stale oracle data
- `tx.time >= blockHeight` - Prevents using future-dated oracle data
- `checkDataSig()` - Cryptographically verifies oracle signed the message
- `checkSig()` - Verifies owner authorized the transaction

---

### 2. SimpleToken

**Purpose:** Demonstrates CashTokens patterns for minting and redeeming fungible tokens. Tokens are backed 1:1 by BCH collateral.

**Constructor Parameters:**
```solidity
contract SimpleToken(
    bytes32 tokenCategory,  // Token category ID (from genesis txid)
    pubkey adminPk          // Admin public key for management
)
```

**Functions:**
- `mint(int depositAmount)` - Deposit BCH, receive tokens (1:1 ratio)
- `redeem(int redeemAmount)` - Burn tokens, receive BCH back
- `adminWithdraw(sig adminSig, int amount)` - Admin can withdraw excess BCH

**Key Patterns:**
- Uses **minting NFT** (capability `0x02`) for token creation authority
- Checks `tx.inputs[0].tokenCategory == tokenCategory + 0x02` for minting NFT
- Enforces covenant continuity with `tx.outputs[0].lockingBytecode == tx.inputs[0].lockingBytecode`

---

### 3. ConditionalTokens (Full Version)

**Purpose:** Full prediction market primitive with all features. Users deposit BCH to receive YES/NO token pairs. After resolution, winning tokens can be redeemed for BCH.

**Constructor Parameters:**
```solidity
contract ConditionalTokens(
    bytes32 yesCategory,    // Token category for YES outcome
    bytes32 noCategory,     // Token category for NO outcome
    pubkey oraclePk,        // Oracle for market resolution
    int minResolutionBlock  // Earliest block for resolution
)
```

**Functions:**
- `mint(int depositAmount)` - Deposit BCH, receive equal YES + NO tokens
- `merge(int mergeAmount)` - Return equal YES + NO tokens, receive BCH back
- `redeem(int redeemAmount)` - After resolution, redeem winning tokens for BCH
- `resolve(datasig oracleSig, bytes oracleMessage)` - Oracle resolves the market

**Note:** Contract has 207 opcodes (slightly over 201 standard limit). Use MVP version for production.

---

### 4. ConditionalTokensMVP (Optimized) ✅ PRODUCTION READY

**Purpose:** Simplified, production-ready prediction market contract using the **pre-mint architecture**. All YES/NO tokens are created at genesis time with a fixed supply.

**Status:** ✅ Complete and working on Chipnet

**Constructor Parameters:**
```solidity
contract ConditionalTokensMVP(
    bytes32 yesCategory,    // Token category for YES outcome (little-endian)
    bytes32 noCategory,     // Token category for NO outcome (little-endian)
    pubkey oraclePk,        // Oracle for market resolution
    int minResolutionBlock  // Earliest block for resolution
)
```

**Functions:**
- `buy(int buyAmount)` - Deposit BCH, receive equal YES + NO tokens from pre-minted supply
- `redeem(int redeemAmount)` - After resolution, redeem winning tokens for BCH
- `resolve(datasig oracleSig, bytes oracleMessage)` - Oracle resolves the market

**Contract State (NFT Commitment - 6 bytes):**
```
┌──────────┬─────────┬──────────────────┐
│ Resolved │ Outcome │  Resolution Block │
│ (1 byte) │(1 byte) │    (4 bytes)      │
│ 0x00/01  │ 0x00/01 │   little-endian   │
└──────────┴─────────┴──────────────────┘
```

**Pre-mint Architecture:**
Unlike typical "minting" approaches, this contract uses pre-minted tokens:
1. All YES/NO tokens are created at genesis time (fixed supply, e.g., 1 billion each)
2. Contract holds the entire supply at creation
3. Users "buy" tokens from the supply, not "mint" new ones
4. This is simpler and more secure (no minting NFT needed during trading)

**Key Insight:** CashToken's "minting" NFT capability only creates new NFTs, not fungible tokens. Fungible tokens must be created at genesis time.

**Lifecycle:**
1. **Market Creation:** Create YES/NO token categories with full supply, deploy contract
2. **Trading Period:** Users call `buy()` to deposit BCH and receive tokens
3. **Resolution:** Oracle calls `resolve()` with signed outcome
4. **Redemption:** Winners call `redeem()` to exchange tokens for BCH

**Oracle Message Format (5 bytes):**
```
┌─────────────────┬─────────┐
│  Block Height   │ Outcome │
│   (4 bytes)     │(1 byte) │
│  little-endian  │  0 or 1 │
└─────────────────┴─────────┘
```

**Optimizations:**
- Pre-mint eliminates minting NFT complexity during trading
- Removed `merge()` function (reduces complexity)
- Simplified require messages
- 141 opcodes (well under 201 limit)

---

### 5. TradeSettlement (CLOB Secondary Trading) 🆕

**Purpose:** Enables peer-to-peer trading of YES/NO tokens using a Central Limit Order Book (CLOB) architecture. Orders are signed off-chain and settled atomically on-chain.

**Status:** ✅ New - December 2025

**Constructor Parameters:**
```solidity
contract TradeSettlement(
    bytes32 yesCategory,    // YES token category (little-endian)
    bytes32 noCategory      // NO token category (little-endian)
)
```

**Functions:**
- `settle(...)` - Execute a matched order with maker/taker signatures
- `swap(int tokenAmount, int bchAmount)` - Direct P2P atomic swap

**Order Message Format (57 bytes):**
```
┌──────┬────────────────┬─────────┬─────────┬─────────┐
│ Side │ Token Category │ Amount  │  Price  │  Nonce  │
│(1 B) │   (32 bytes)   │(8 bytes)│(8 bytes)│(8 bytes)│
│0=SELL│  little-endian │   LE    │   LE    │   LE    │
│1=BUY │                │  int64  │  int64  │  int64  │
└──────┴────────────────┴─────────┴─────────┴─────────┘
```

**Price Model:**
- Price is in satoshis per token (1-99)
- Directly represents implied probability (60 sats = 60% chance)
- YES price + NO price should approximately equal 100

**Settlement Flow:**
```
1. Alice creates SELL order: "Sell 1000 YES @ 60 sats"
2. Bob creates BUY order: "Buy 1000 YES @ 60 sats"
3. Orders are matched (same token, opposite sides, price overlap)
4. Atomic swap executed:
   - Alice's 1000 YES tokens → Bob
   - Bob's 60,000 sats → Alice
```

**Security Features:**
- Schnorr signatures (datasig) for order authentication
- Nonce-based replay protection
- Atomic execution (all-or-nothing)
- On-chain validation of token amounts and BCH

---

## Development

### Compile Contracts

```bash
# Compile all contracts to JSON artifacts
npm run compile

# Compile to TypeScript artifacts
npm run compile:ts

# Check specific contract stats
cashc contracts/OracleDemo.cash -c -s
```

### Run Tests

```bash
# Run all contract tests
npm run test:contracts

# Run specific test file
npm test -- --testPathPatterns=OracleDemo
```

### Deploy to Chipnet

```bash
# Check wallet balances
npx tsx scripts/check-balance.ts

# Deploy and test OracleDemo
npx tsx scripts/deploy-oracle-demo.ts
```

---

## Key Concepts

### `datasig` vs `sig`

| Type | Purpose | Signed Data |
|------|---------|-------------|
| `sig` | Transaction authorization | The transaction itself |
| `datasig` | Data attestation | Arbitrary message bytes |

`checkDataSig(datasig, message, pubkey)` enables **trustless oracles** - the oracle signs data without seeing the transaction.

### CashTokens Capabilities

| Capability | Byte | Meaning |
|------------|------|---------|
| none | (nothing) | Immutable NFT |
| mutable | `0x01` | NFT commitment can change |
| minting | `0x02` | Can create new tokens |

### Introspection Variables

```solidity
tx.inputs[i].tokenCategory    // Category + capability byte
tx.inputs[i].nftCommitment    // NFT data (up to 40 bytes)
tx.inputs[i].tokenAmount      // Fungible token amount
tx.inputs[i].value            // BCH satoshis
tx.inputs[i].lockingBytecode  // Script hash
tx.time                       // Transaction locktime (block height)
this.age                      // Blocks since UTXO creation
this.activeInputIndex         // Which input is being evaluated
```

---

## SDK Documentation

For creating and managing markets programmatically, see the [SDK README](../src/sdk/README.md).

```typescript
import { createMarketFactory } from './sdk/MarketFactory.js';

const factory = createMarketFactory('chipnet', wallet);
const { market } = await factory.createMarket({
  question: 'Will BCH reach $1000?',
  oraclePk: oracle.publicKey,
  minResolutionBlock: 0,
});
```

---

## Chipnet Resources

- **Faucet:** https://tbch.googol.cash/
- **Explorer:** https://chipnet.imaginary.cash/
- **Network:** `ElectrumNetworkProvider('chipnet')`

---

## File Structure

```
contracts/
├── README.md                  # This file
├── OracleDemo.cash            # Oracle pattern demo
├── SimpleToken.cash           # CashTokens demo
├── ConditionalTokens.cash     # Prediction market (full version)
├── ConditionalTokensMVP.cash  # Prediction market (MVP, optimized)
└── TradeSettlement.cash       # Secondary trading (CLOB) 🆕

artifacts/
├── OracleDemo.json            # Compiled artifact
├── SimpleToken.json
├── ConditionalTokens.json
├── ConditionalTokensMVP.json  # MVP version (141 opcodes)
└── TradeSettlement.json       # CLOB settlement artifact 🆕

src/sdk/
├── README.md                  # SDK documentation
├── types.ts                   # Market types + Order types 🆕
├── MarketFactory.ts           # SDK for market creation + trading 🆕
└── OracleDemo.ts              # OracleDemo SDK wrapper

tests/contracts/
├── OracleDemo.test.ts         # 9 tests
├── SimpleToken.test.ts        # 7 tests
└── ConditionalTokens.test.ts  # 13 tests

scripts/
├── common.ts                  # Key generation, oracle utilities
├── deploy.ts                  # Deployment helpers
├── deploy-oracle-demo.ts      # OracleDemo deployment script
├── check-balance.ts           # Balance checking utility
├── demo-market-lifecycle.ts   # Market lifecycle demo (old)
├── demo-premint-lifecycle.ts  # Full lifecycle demo (pre-mint) ✅
└── demo-secondary-trade.ts    # Secondary trading demo (CLOB) 🆕
```

