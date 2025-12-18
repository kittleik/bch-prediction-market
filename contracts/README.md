# BCH Prediction Market - Smart Contracts

This directory contains CashScript smart contracts for the Bitcoin Cash prediction market platform.

**Status:** ✅ Working on Chipnet (December 2025)  
**Architecture:** On-the-fly minting (tokens created at first trade)  
**Payment:** MUSD stablecoin (CashToken) instead of BCH

## Overview

| Contract | Bytes | Purpose | Status |
|----------|-------|---------|--------|
| `ConditionalTokensMVP.cash` | 1166 | Core binary prediction market (MUSD) | ✅ In Use |
| `MultiOutcomeMarket.cash` | 1039 | Multi-outcome events (2-256 outcomes) | ✅ In Use |
| `MintingOrder.cash` | ~850 | Pre-activation orders (MUSD locked for minting) | ✅ Ready |
| `BuyOrder.cash` | 1617 | Covenant buy orders (MUSD locked) | ✅ Tested |
| `SellOrder.cash` | 1583 | Covenant sell orders (tokens locked) | ✅ Tested |
| `TradeSettlement.cash` | 986 | Atomic trade settlement | ✅ Reference |
| `OracleDemo.cash` | 254 | Oracle signature pattern | ✅ Reference |
| `SimpleToken.cash` | 1022 | CashTokens demo | ✅ Reference |

**Demo:** Run `npm run test:musd-orders` to test MUSD-based covenant orders on chipnet.

---

## MUSD Stablecoin Integration

All contracts now use **MUSD stablecoin** (a CashToken) instead of BCH for:
- Order payments (BuyOrder/SellOrder)
- Collateral deposits (ConditionalTokensMVP/MultiOutcomeMarket)
- Winner redemptions

BCH is still required for:
- Transaction fees (paid to miners)
- Dust outputs (~800 sats per token output)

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
- MUSD collateral locking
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

## Multi-Outcome Markets: MultiOutcomeMarket

### Purpose

Supports events with 2-256 mutually exclusive outcomes (e.g., "World Cup Winner"). Each outcome is represented by a unique token category.

### Constructor Parameters

```solidity
contract MultiOutcomeMarket(
    bytes32 eventId,           // Unique event identifier
    int numOutcomes,           // Number of outcomes (2-256)
    pubkey oraclePk,           // Oracle public key
    int minResolutionBlock,    // Minimum block for resolution
    bytes32 musdCategory       // MUSD stablecoin token category
)
```

### Functions

#### `deposit(int amount)`
Deposit MUSD collateral during market activation.

#### `resolve(datasig oracleSig, bytes oracleMessage, bytes32 winningCategory)`
Oracle resolves with the winning outcome.

**Oracle Message Format (37 bytes):**
```
┌──────────────────┬─────────────────┬─────────────────┐
│     Event ID     │  Block Height   │ Winning Outcome │
│    (32 bytes)    │   (4 bytes)     │    (1 byte)     │
└──────────────────┴─────────────────┴─────────────────┘
```

#### `redeem(int redeemAmount)`
Exchange winning outcome tokens for MUSD.

### Contract State (NFT Commitment - 38 bytes)

```
┌──────────┬─────────────────┬──────────────────┬───────────────────┐
│ Resolved │ Winning Outcome │ Resolution Block │ Winning Category  │
│ (1 byte) │    (1 byte)     │    (4 bytes)     │    (32 bytes)     │
└──────────┴─────────────────┴──────────────────┴───────────────────┘
```

---

## Minting Order Covenant (Pre-Activation)

### MintingOrder.cash

Locks **MUSD** in a covenant for orders on pending markets (before token categories exist). Prevents "ghost orders" by requiring real funds to be locked on-chain before an order is accepted by the orderbook.

```solidity
contract MintingOrder(
    bytes20 makerPkh,           // Maker's pubkey hash (for cancel)
    bytes20 coordinatorPkh,     // Coordinator's pubkey hash (for fill)
    int pricePerToken,          // Price per token in MUSD base units
    bytes20 makerTokenPkh,      // Where to send outcome tokens
    bytes32 musdCategory        // MUSD stablecoin token category
)
```

**Key Differences from BuyOrder:**
- Only the coordinator can fill (prevents griefing)
- Token category passed at fill time (allows pre-activation orders)
- MUSD goes to coordinator escrow (not to a seller)

**Functions:**

#### `coordinatorFill(pubkey coordPk, sig coordSig, bytes32 tokenCategory, int tokenAmount, int tokenOutputIndex, int musdOutputIndex)`
Called by coordinator when market activates with a complementary match.

**Inputs:**
- Input N: This MintingOrder covenant (locked MUSD)
- Other inputs: Pre-genesis UTXOs, complementary MintingOrder, etc.

**Outputs:**
- At `tokenOutputIndex`: Outcome tokens to maker
- At `musdOutputIndex`: MUSD to coordinator (escrow)

#### `cancel(pubkey makerPk, sig makerSig)`
Only the maker can cancel and reclaim MUSD.

**Flow:**
1. User locks MUSD in MintingOrder covenant
2. Order submitted to orderbook with covenant proof
3. Orderbook validates UTXO exists on-chain
4. When complementary match found, coordinator builds activation TX
5. Coordinator spends both MintingOrder covenants
6. New tokens minted and distributed to users

---

## Covenant-Locked Orders (MUSD Version)

### BuyOrder.cash

Locks **MUSD** in a covenant that accepts outcome tokens at a specified price. Enables trustless limit buy orders.

```solidity
contract BuyOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Outcome token category to buy
    int pricePerToken,       // Price per token in MUSD base units
    bytes20 makerTokenPkh,   // Where to send outcome tokens when filled
    bytes32 musdCategory     // MUSD stablecoin token category
)
```

**Functions:**

#### `fill(int fillAmount)`
Anyone can fill by providing outcome tokens.

**Inputs:**
- Input 0: Covenant UTXO (locked MUSD)
- Input 1: Filler's outcome tokens
- Input 2+: BCH for fees/dust

**Outputs (partial fill):**
- Output 0: Covenant continues with remaining MUSD
- Output 1: Outcome tokens to maker
- Output 2: MUSD to filler

**Outputs (full fill):**
- Output 0: Outcome tokens to maker
- Output 1: MUSD to filler

#### `atomicFill(int fillAmount, bytes25 sellerLockingBytecode)`
For covenant-to-covenant atomic swaps (see below).

#### `cancel(pubkey makerPk, sig makerSig)`
Only the maker can cancel and reclaim MUSD.

---

### SellOrder.cash

Locks **outcome tokens** in a covenant that accepts MUSD at a specified price. Enables trustless limit sell orders.

```solidity
contract SellOrder(
    bytes20 makerPkh,        // Maker's pubkey hash (for cancel)
    bytes32 tokenCategory,   // Outcome token category being sold
    int pricePerToken,       // Price per token in MUSD base units
    bytes20 makerMusdPkh,    // Where to send MUSD when filled
    bytes32 musdCategory     // MUSD stablecoin token category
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

const swapTx = new TransactionBuilder({ provider });

// Input 0: SellOrder releases tokens
swapTx.addInput(sellUtxo, sellContract.unlock.atomicFill(amount, buyerLocking));

// Input 1: BuyOrder releases MUSD
swapTx.addInput(buyUtxo, buyContract.unlock.atomicFill(amount, sellerLocking));

// Input 2: Fee UTXO
swapTx.addInput(feeUtxo, sigTemplate.unlockP2PKH());

// Output 0: MUSD to seller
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

await swapTx.send();
```

---

## Economic Model (MUSD)

With MUSD stablecoin, the economic model is simplified:

**Constants:**
- 1 MUSD = $1.00 USD (stablecoin)
- MUSD has 6 decimals (1,000,000 base units = 1 MUSD)
- TOKEN_SCALE = 1 token = 1 MUSD at redemption

**Example:**
- Buy 1000 YES @ 0.50 MUSD = 500 MUSD
- Buy 1000 NO @ 0.50 MUSD = 500 MUSD
- Total collateral: 1000 MUSD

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
cashc contracts/MultiOutcomeMarket.cash -o artifacts/MultiOutcomeMarket.json
```

### Run Tests

```bash
# Test MUSD-based covenant orders (requires tMUSD)
npm run mint:tmusd      # First time only
npm run test:musd-orders

# All contract tests
npm run test:contracts

# Multi-outcome market tests
npm run test:multi-outcome
```

---

## File Structure

```
contracts/
├── README.md                  # This file
├── ConditionalTokensMVP.cash  # ✅ Binary markets (MUSD collateral)
├── MultiOutcomeMarket.cash    # ✅ Multi-outcome events (MUSD collateral)
├── MintingOrder.cash          # ✅ Pre-activation orders (prevents ghost orders)
├── BuyOrder.cash              # ✅ Covenant buy orders (MUSD locked)
├── SellOrder.cash             # ✅ Covenant sell orders (tokens locked)
├── OracleDemo.cash            # Reference: oracle pattern
├── SimpleToken.cash           # Reference: CashTokens pattern
├── ConditionalTokens.cash     # Reference: legacy BCH version
└── TradeSettlement.cash       # Reference: atomic settlement

artifacts/
├── MintingOrder.json          # Compiled MintingOrder
├── BuyOrder.json              # Compiled BuyOrder (MUSD version)
├── SellOrder.json             # Compiled SellOrder (MUSD version)
├── ConditionalTokensMVP.json  # Compiled binary market
├── MultiOutcomeMarket.json    # Compiled multi-outcome market
└── ...

scripts/
├── mint-tmusd.ts              # Mint test MUSD on chipnet
├── test-musd-orders.ts        # Test MUSD-based orders
├── tmusd-config.json          # tMUSD configuration (auto-generated)
└── ...
```

---

## Chipnet Resources

- **Faucet:** https://tbch.googol.cash/
- **Explorer:** https://chipnet.imaginary.cash/
- **Network:** `ElectrumNetworkProvider('chipnet')`

---

*Last Updated: December 18, 2025*
