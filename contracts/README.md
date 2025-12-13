# BCH Prediction Market - Smart Contracts

This directory contains CashScript smart contracts for the Bitcoin Cash prediction market platform.

**Status:** ✅ Working on Chipnet (December 2025)  
**Architecture:** On-the-fly minting (tokens created at first trade)

## Overview

| Contract | Opcodes | Bytes | Purpose | Status |
|----------|---------|-------|---------|--------|
| `ConditionalTokensMVP.cash` | 141 | 217 | Core prediction market | ✅ In Use |
| `OracleDemo.cash` | 42 | 60 | Oracle signature pattern | ✅ Reference |
| `SimpleToken.cash` | 130 | 194 | CashTokens demo | ✅ Reference |
| `ConditionalTokens.cash` | 207 | 319 | Full version (over limit) | ⚠️ Reference |
| `TradeSettlement.cash` | ~180 | ~280 | Secondary trading | 📋 Planned |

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
├── OracleDemo.cash            # Reference: oracle pattern
├── SimpleToken.cash           # Reference: CashTokens pattern
├── ConditionalTokens.cash     # Reference: full version (207 opcodes)
└── TradeSettlement.cash       # 📋 Planned: secondary trading

artifacts/
├── ConditionalTokensMVP.json  # Compiled artifact
└── ...

src/sdk/
├── MarketFactory.ts           # SDK for market operations
└── types.ts                   # TypeScript interfaces
```

---

## Chipnet Resources

- **Faucet:** https://tbch.googol.cash/
- **Explorer:** https://chipnet.imaginary.cash/
- **Network:** `ElectrumNetworkProvider('chipnet')`

---

*Last Updated: December 13, 2025*
